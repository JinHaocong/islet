//! 在受限区外执行 Claude 的命令，和用户自己在终端里运行一样。

use std::env;
use std::io;
use std::mem;
use std::os::fd::OwnedFd;
use std::os::unix::net::UnixStream;
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;

use islet_core::protocol::{Env, HIDE_NAME, Limits, Outcome, Signal};
use islet_core::{group, wire};

use crate::sessions::{Context, NoEnv, Sessions};

pub struct Job {
    pub session: String,
    pub command: String,
    pub cwd: PathBuf,
    pub env: Env,
    pub fds: Vec<OwnedFd>,
}

/// 一条连接对应一条命令，直到命令结束或对方断开。
pub fn run(stream: UnixStream, mut job: Job, sessions: &Sessions) {
    let session = job.session.clone();
    let context = sessions.command_env(&session, mem::take(&mut job.env));
    let outcome = match context.map(|context| start(job, context)) {
        Err(NoEnv::Restarted) => Outcome::Restarted,
        Err(NoEnv::Closed) => Outcome::NotStarted,
        Ok(Ok(mut child)) => {
            let group = child.id().cast_signed();
            if sessions.command_started(&session, group) {
                let _ = wire::send(&stream, &Outcome::Started(group));
                let outcome = supervise(&stream, &mut child, group);
                sessions.command_ended(&session, group);
                outcome
            } else {
                group::stop(group);
                let _ = child.wait();
                Outcome::NotStarted
            }
        }
        Ok(Err(error)) => {
            eprintln!("命令没有启动：{:?}", error.kind());
            Outcome::NotStarted
        }
    };
    let _ = wire::send(&stream, &outcome);
}

fn start(job: Job, Context { env, limits, hide_device }: Context) -> io::Result<Child> {
    let [input, output, errors] =
        <[OwnedFd; 3]>::try_from(job.fds).map_err(|_| io::Error::other("缺少输入输出"))?;
    let mut command = if hide_device {
        // 限制要在新进程里加上，所以先运行 islet-exec，再由它变成 shell。
        let mut command = Command::new(env::current_exe()?.with_file_name("islet-exec"));
        command.arg0(HIDE_NAME).arg(shell(&env));
        command
    } else {
        Command::new(shell(&env))
    };
    command.arg("-c").arg(job.command).current_dir(job.cwd).env_clear().envs(env);
    command.stdin(input).stdout(output).stderr(errors);
    // SAFETY: 闭包里只有 setsid、setrlimit、umask 和 signal，都可以在 fork 之后安全调用。
    unsafe { command.pre_exec(move || prepare(limits)) };
    command.spawn()
}

/// 与 Claude Code 的选择一致：只认 zsh 和 bash，其他情况用系统自带的 zsh。
fn shell(env: &Env) -> &Path {
    env.get("SHELL")
        .map(Path::new)
        .filter(|path| path.is_absolute() && (path.ends_with("zsh") || path.ends_with("bash")))
        .unwrap_or(Path::new("/bin/zsh"))
}

/// 单独成组，方便连同子进程一起停止；上限和权限掩码沿用启动时的终端。
pub fn prepare(limits: Limits) -> io::Result<()> {
    // SAFETY: 都是简单的系统调用，参数为普通数值。
    unsafe {
        if libc::setsid() < 0 {
            return Err(io::Error::last_os_error());
        }
        for (kind, value) in [(libc::RLIMIT_NOFILE, limits.files), (libc::RLIMIT_NPROC, limits.processes)] {
            let mut current = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
            if libc::getrlimit(kind, &raw mut current) == 0 {
                current.rlim_cur = value.min(current.rlim_max);
                libc::setrlimit(kind, &raw const current);
            }
        }
        libc::umask(limits.umask);
        libc::signal(libc::SIGPIPE, libc::SIG_DFL);
    }
    Ok(())
}

/// 等命令结束，期间转发信号。对方断开说明 Claude 强制停止了它，整组一起结束。
fn supervise(stream: &UnixStream, child: &mut Child, group: i32) -> Outcome {
    let ended = Arc::new(AtomicBool::new(false));
    if let Ok(reader) = stream.try_clone() {
        let ended = Arc::clone(&ended);
        thread::spawn(move || {
            while let Ok(Some(Signal { signal })) = wire::receive(&reader) {
                if !ended.load(Ordering::Acquire) {
                    group::signal(group, signal);
                }
            }
            if !ended.load(Ordering::Acquire) {
                group::stop(group);
            }
        });
    }
    let status = child.wait();
    ended.store(true, Ordering::Release);
    status.map_or(Outcome::NotStarted, outcome)
}

fn outcome(status: ExitStatus) -> Outcome {
    status.signal().map_or_else(|| Outcome::Exited(status.code().unwrap_or(1)), Outcome::Killed)
}
