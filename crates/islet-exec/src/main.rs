//! 在受限区里代替 shell 接收命令，交给 isletd 在外面执行，再以同样的结果退出。
//!
//! Claude Code 通过官方设置 `CLAUDE_CODE_SHELL_PREFIX` 调用它，命令是第一个参数。

use std::env;
use std::ffi::OsString;
use std::io;
use std::os::unix::net::UnixStream;
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{self, Command};
use std::ptr;
use std::thread;

use islet_core::protocol::{
    ChatEvent, Env, HIDE_NAME, Outcome, Reply, Request, SESSION_HOOK, SESSION_VAR, SOCKET_VAR, Signal,
};
use islet_core::sandbox::Rules;
use islet_core::{group, signals, wire};

/// 需要转给命令的信号。其余的保持系统默认处理。
const FORWARDED: [i32; 6] =
    [libc::SIGINT, libc::SIGTERM, libc::SIGHUP, libc::SIGQUIT, libc::SIGUSR1, libc::SIGUSR2];
/// shell 约定的“无法执行”。
const CANNOT_EXECUTE: i32 = 126;

fn main() {
    signals::restore_defaults();
    if env::args_os().next().is_some_and(|name| name == HIDE_NAME) {
        hide(env::args_os().skip(1));
    }
    if env::args().nth(1).is_some_and(|command| command == SESSION_HOOK) {
        // 只用来登记会话，失败时不打扰对话。
        let _ = notify();
        return;
    }
    if let Some(url) = env::args().nth(1).filter(|text| is_web(text)) {
        if let Err(reason) = open_page(url) {
            fail(&reason);
        }
        return;
    }
    let signals = block_signals();
    let outcome = request().and_then(|(stream, request)| {
        wire::send_with_fds(&stream, &request, &[0, 1, 2]).map_err(|error| error.to_string())?;
        let sender = stream.try_clone().map_err(|error| error.to_string())?;
        thread::spawn(move || forward(&sender, signals));
        wait(&stream)
    });
    match outcome {
        Ok(Outcome::Exited(code)) => process::exit(code),
        Ok(Outcome::Killed(signal)) => die_by(signal),
        Ok(Outcome::Restarted) => {
            fail("后台服务意外退出后重启过，这个会话不能再执行命令。请重新打开会话，聊天记录都在。")
        }
        Ok(Outcome::NotStarted | Outcome::Started(_)) => fail("命令没有启动，请重新打开会话"),
        Err(reason) => fail(&reason),
    }
}

/// 后台打开“对命令也隐藏设备信息”时用。限制没有加上就不执行。
fn hide(mut args: impl Iterator<Item = OsString>) -> ! {
    let hidden = env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or_else(|| "找不到用户目录".to_owned())
        .and_then(|home| Rules::command().apply(&home));
    if let Err(reason) = hidden {
        fail(&format!("设备信息没有隐藏，命令没有执行：{reason}"));
    }
    let Some(program) = args.next() else { fail("缺少要执行的命令") };
    fail(&Command::new(program).args(args).exec().to_string())
}

/// 后台服务意外退出时，命令不会跟着停，所以由这里停掉，避免 Claude 以为它已经结束。
fn wait(stream: &UnixStream) -> Result<Outcome, String> {
    let mut group = None;
    loop {
        match wire::receive(stream) {
            Ok(Some(Outcome::Started(started))) => group = Some(started),
            Ok(Some(outcome)) => return Ok(outcome),
            Ok(None) | Err(_) => {
                if let Some(group) = group {
                    group::stop(group);
                }
                return Err("后台服务中断，命令已停止".into());
            }
        }
    }
}

fn connect() -> Result<(UnixStream, String), String> {
    let variable = |name| env::var(name).map_err(|_| "请通过 islet-claude 使用".to_owned());
    let session = variable(SESSION_VAR)?;
    let stream = UnixStream::connect(variable(SOCKET_VAR)?)
        .and_then(islet_core::peer::daemon)
        .map_err(|_| "连不上 Islet 的后台服务".to_owned())?;
    Ok((stream, session))
}

/// 把 Claude 开始或结束聊天的通知转给后台，等它处理完再返回。
fn notify() -> Result<(), String> {
    let event: ChatEvent = serde_json::from_reader(io::stdin()).map_err(|error| error.to_string())?;
    let (stream, session) = connect()?;
    wire::send(&stream, &Request::ChatEvent { session, event }).map_err(|error| error.to_string())?;
    wire::receive::<Reply>(&stream).map(drop).map_err(|error| error.to_string())
}

/// Claude 通过 `BROWSER` 变量调用时，参数只有一个网址。命令里不会这样写，因为网址不是程序。
fn is_web(text: &str) -> bool {
    (text.starts_with("https://") || text.starts_with("http://")) && !text.contains(char::is_whitespace)
}

fn open_page(url: String) -> Result<(), String> {
    let (stream, session) = connect()?;
    wire::send(&stream, &Request::OpenPage { session, url }).map_err(|error| error.to_string())?;
    match wire::receive(&stream) {
        Ok(Some(Reply::Done)) => Ok(()),
        _ => Err("没能在 Islet 里打开网页".into()),
    }
}

fn request() -> Result<(UnixStream, Request), String> {
    let command = env::args().nth(1).ok_or("缺少要执行的命令")?;
    let (stream, session) = connect()?;
    let cwd = env::current_dir().map_err(|_| "当前文件夹已经不存在".to_owned())?;
    let env: Env = env::vars_os()
        .filter_map(|(key, value)| Some((key.into_string().ok()?, value.into_string().ok()?)))
        .collect();
    Ok((stream, Request::Exec { session, command, cwd, env }))
}

/// 先屏蔽再由单独的线程逐个取出，这样启动期间收到的信号也不会丢。
fn block_signals() -> libc::sigset_t {
    let mut set = 0;
    // SAFETY: 只操作局部的信号集合。
    unsafe {
        libc::sigemptyset(&raw mut set);
        for signal in FORWARDED {
            libc::sigaddset(&raw mut set, signal);
        }
        libc::pthread_sigmask(libc::SIG_BLOCK, &raw const set, ptr::null_mut());
    }
    set
}

fn forward(stream: &UnixStream, signals: libc::sigset_t) {
    let mut signal = 0;
    // SAFETY: 集合里的信号已经屏蔽，符合 sigwait 的要求。
    while unsafe { libc::sigwait(&raw const signals, &raw mut signal) } == 0 {
        if wire::send(stream, &Signal { signal }).is_err() {
            return;
        }
    }
}

/// 用同一个信号结束自己，让 Claude 看到的结果与直接运行时一致。
fn die_by(signal: i32) -> ! {
    // SAFETY: 恢复默认处理并解除屏蔽后，再给自己发送信号。
    unsafe {
        let mut set = 0;
        libc::sigemptyset(&raw mut set);
        libc::sigaddset(&raw mut set, signal);
        libc::signal(signal, libc::SIG_DFL);
        libc::pthread_sigmask(libc::SIG_UNBLOCK, &raw const set, ptr::null_mut());
        libc::raise(signal);
    }
    process::exit(128 + signal)
}

fn fail(reason: &str) -> ! {
    eprintln!("islet-exec：{reason}");
    process::exit(CANNOT_EXECUTE)
}
