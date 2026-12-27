//! 启动器。用法与 `claude` 相同：确认端口、进入受限区、实测限制，然后变成 Claude Code。
//!
//! 任何一步不成功都不启动，也不会退回到没有限制的方式。

mod daemon;

use std::env;
use std::ffi::CStr;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::os::unix::net::UnixStream;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};

use islet_core::check;
use islet_core::claude::{self, Launch};
use islet_core::config::Config;
use islet_core::paths::Paths;
use islet_core::protocol::{
    CHECK_NAME, Env, Limits, ONE_PLACE, Opening, Place, Reply, Request, TRY_LAUNCH, TRY_VAR,
};
use islet_core::sandbox::Rules;
use islet_core::signature::{self, Depth};
use islet_core::versions;
use serde_json::Value;

/// 每行一条说明，第一行是结论。
type Refusal = Vec<String>;

fn refuse<const N: usize>(lines: [&str; N]) -> Refusal {
    lines.iter().map(|line| (*line).to_owned()).collect()
}

fn main() -> ExitCode {
    // 成功时进程已经变成 Claude，不会回到这里。
    let Err(lines) = launch();
    print_refusal(&lines);
    ExitCode::FAILURE
}

/// 在终端里把结论标成红色，写入文件或管道时只留文字。
fn print_refusal(lines: &[String]) {
    // SAFETY: 只查询标准错误是否是终端。
    let color = unsafe { libc::isatty(2) } == 1 && env::var_os("NO_COLOR").is_none();
    for (index, line) in lines.iter().enumerate() {
        if color && index == 0 {
            eprintln!("\x1b[31m{line}\x1b[0m");
        } else {
            eprintln!("{line}");
        }
    }
}

fn launch() -> Result<std::convert::Infallible, Refusal> {
    let check_only = env::args_os().next().is_some_and(|name| name == CHECK_NAME);
    let args: Vec<String> = env::args_os()
        .skip(1)
        .map(|arg| arg.into_string().map_err(|_| refuse(["参数里有无法识别的字符"])))
        .collect::<Result<_, _>>()?;
    if args.first().is_some_and(|arg| matches!(arg.as_str(), "update" | "upgrade" | "install")) {
        return Err(refuse(["Claude Code 的版本由 Islet 管理，请在 Islet 设置的“更新”里操作。"]));
    }
    let needs = Needs::of(&args);
    let can_wait = !check_only && claude::is_interactive(&args) && on_terminal();
    let (args, given) = claude::take_settings(args).map_err(|reason| vec![reason])?;

    let paths = Paths::from_env().ok_or_else(|| refuse(["找不到用户目录"]))?;
    let exec = sibling("islet-exec")?;
    // 只检查时可以不带程序；安装新版本时带上要试的程序；测试启动时与真实启动一样。
    let trying = env::var_os(TRY_VAR).filter(|_| check_only);
    let as_launch = !check_only || trying.as_ref().is_some_and(|value| value == TRY_LAUNCH);
    let program = if as_launch { program(&paths)? } else { trying.map(PathBuf::from).unwrap_or_default() };
    let terminal: Env = env::vars_os()
        .filter_map(|(name, value)| Some((name.into_string().ok()?, value.into_string().ok()?)))
        .collect();

    let daemon = daemon::connect(&paths, &sibling("isletd")?).map_err(|_| {
        refuse(["Islet 的后台服务没有启动，Claude 没有启动。", "请重新运行，仍然不行时重新打开 Islet。"])
    })?;
    let opening = Opening {
        pid: std::process::id().cast_signed(),
        env: terminal.clone(),
        limits: limits(),
        cwd: env::current_dir().map_err(|_| refuse(["当前文件夹已经不存在，Claude 没有启动。"]))?,
        chat: claude::chat(&args),
        tty: tty(),
        hidden: check_only || needs != Needs::ToChat,
    };
    let (session, egress, config, reachable) = match daemon::ask(&daemon, &Request::Open(Box::new(opening))) {
        Ok(Reply::Opened { session, egress, config, reachable }) => (session, egress, config, reachable),
        Ok(Reply::InUse { place }) => {
            return Err(vec![format!("{}，Claude 没有启动。", place.in_use()), ONE_PLACE.into()]);
        }
        _ => return Err(refuse(["Islet 的后台服务没有响应，Claude 没有启动。"])),
    };
    if as_launch {
        check_ready(&config, reachable, needs)?;
        if needs == Needs::ToChat
            && !for_tests::fake_account()
            && (!claude::signed_in(&paths)
                || !matches!(daemon::ask(&daemon, &Request::VerifyLogin), Ok(Reply::Done)))
        {
            sign_in(&paths, can_wait)?;
        }
    }

    let in_islet = Place::of(&terminal) == Place::Islet;
    let launch =
        Launch { paths: &paths, config: &config, egress: &egress, session: &session, exec: &exec, in_islet };
    let failed = |error: io::Error| vec![format!("准备 Claude 的配置目录时出错：{error}")];
    claude::prepare_directory(&paths).map_err(failed)?;
    let settings = paths.session_settings(&session);
    if !check_only {
        write_private(&settings, &claude::settings(&launch, given)).map_err(failed)?;
    }
    let mut env = claude::environment(&launch, &terminal);
    for_tests::adjust(&mut env);
    if !matches!(daemon::ask(&daemon, &Request::Given { session, env: env.clone() }), Ok(Reply::Done)) {
        return Err(refuse(["Islet 的后台服务没有响应，Claude 没有启动。"]));
    }

    isolate(&paths, &config, &exec, &env, &daemon, check_only && program.as_os_str().is_empty())?;
    if check_only && program.as_os_str().is_empty() {
        std::process::exit(0);
    }
    let program = for_tests::login().filter(|_| needs == Needs::ToSignIn).unwrap_or(program);
    let mut command = Command::new(program);
    command.arg0("claude").env_clear().envs(env);
    if check_only {
        command.arg("--version");
    } else {
        command.arg("--settings").arg(settings).args(args);
    }
    Err(vec![format!("Claude Code 没有启动：{}", command.exec())])
}

/// 启动前要满足的条件。
#[derive(Clone, Copy, Eq, PartialEq)]
enum Needs {
    /// 对话：首次设置、端口和登录都要有。
    ToChat,
    /// 登录：只要端口能用，首次设置里也会用到。
    ToSignIn,
    /// 看版本、看帮助和退出登录，不需要联网。
    Nothing,
}

impl Needs {
    fn of(args: &[String]) -> Self {
        let mut words = args.iter().map(String::as_str);
        match (words.next(), words.next()) {
            (Some("--version" | "-v" | "--help" | "-h"), _) => Self::Nothing,
            (Some("auth"), Some("login")) => Self::ToSignIn,
            (Some("auth"), _) => Self::Nothing,
            _ => Self::ToChat,
        }
    }
}

fn check_ready(config: &Config, reachable: bool, needs: Needs) -> Result<(), Refusal> {
    if needs == Needs::Nothing {
        return Ok(());
    }
    if needs == Needs::ToChat && !config.setup_done {
        return Err(refuse(["还没有完成首次设置，Claude 没有启动。", "请先打开 Islet，确认上网端口。"]));
    }
    if !reachable {
        return Err(vec![
            format!("端口 {} 连不上，Claude 没有启动。", config.proxy.port),
            "请确认代理软件正在运行，或在 Islet 的设置里修改端口。".into(),
        ]);
    }
    Ok(())
}

/// 请后台在 Islet 里打开登录页，登录完再继续。按 Ctrl+C 可以取消，回到命令行。
fn sign_in(paths: &Paths, can_wait: bool) -> Result<(), Refusal> {
    const NOT_SIGNED_IN: &str = "还没有登录 Claude，Claude 没有启动。";
    if !can_wait {
        return Err(refuse([NOT_SIGNED_IN, "请先在 Islet 里登录，再重新运行。"]));
    }
    let opened = || {
        eprintln!("还没有登录 Claude，已在 Islet 中打开登录页。");
        eprintln!("{}", dim("登录完成后，这里会自动继续。"));
    };
    match daemon::sign_in(paths, opened) {
        Ok(Reply::Done) => {
            eprintln!("登录完成。");
            Ok(())
        }
        Ok(Reply::Failed { reason }) if reason == "browser" => {
            Err(refuse([NOT_SIGNED_IN, "没能打开 Islet，请先打开它，再重新运行。"]))
        }
        _ => Err(refuse([NOT_SIGNED_IN])),
    }
}

/// 输入和输出都在终端里，才可能有人看到提示并等着。
fn on_terminal() -> bool {
    // SAFETY: 只查询是否是终端。
    [0, 1, 2].into_iter().all(|fd| unsafe { libc::isatty(fd) } == 1)
}

fn dim(text: &str) -> String {
    if env::var_os("NO_COLOR").is_some() { text.into() } else { format!("\x1b[2m{text}\x1b[0m") }
}

/// 从这里开始限制生效且无法撤销。实测有任何一项没拦住，就不启动。
fn isolate(
    paths: &Paths,
    config: &Config,
    exec: &Path,
    env: &Env,
    daemon: &UnixStream,
    direct_report: bool,
) -> Result<(), Refusal> {
    let rules = Rules::claude(config.hide, &config.timezone);
    for_tests::weaken(rules)
        .apply(&paths.home)
        .map_err(|reason| vec!["隔离没有生效，Claude 没有启动。".into(), format!("系统返回：{reason}")])?;
    let items = check::run(paths, rules, exec, env, config);
    let failed = check::failed(&items);
    // 只影响界面显示的最近一次结果，没送到也不改变结论。
    if direct_report {
        println!("{}", serde_json::to_string(&items).map_err(|_| refuse(["隔离报告不可用"]))?);
    } else {
        let _ = daemon::ask(daemon, &Request::Report { items });
    }
    if failed.is_empty() {
        return Ok(());
    }
    Err(vec![
        "隔离检查没有通过，Claude 没有启动。".into(),
        format!("没有生效的项目：{}。请先更新 Islet，再重新运行。", failed.join("、")),
    ])
}

/// 同一个应用里的其他程序。先解开软链接，因为终端命令是指向应用内部的链接。
fn sibling(name: &str) -> Result<PathBuf, Refusal> {
    env::current_exe()
        .and_then(fs::canonicalize)
        .map(|program| program.with_file_name(name))
        .ok()
        .filter(|program| program.is_file())
        .ok_or_else(|| vec![format!("Islet 不完整，缺少 {name}，请重新安装。")])
}

fn program(paths: &Paths) -> Result<PathBuf, Refusal> {
    let program = for_tests::program().unwrap_or_else(|| versions::program(paths));
    if !program.is_file() {
        return Err(refuse(["还没有安装 Claude Code。", "请在 Islet 设置的“更新”里安装。"]));
    }
    if !signature::is_official(&program, Depth::Quick) {
        return Err(refuse([
            "Claude Code 的签名不对，不是官方程序，没有启动。",
            "请在 Islet 设置的“更新”里重新安装。",
        ]));
    }
    Ok(program)
}

/// 当前所在的终端。会话被接走时，后台在这里写一句说明。
fn tty() -> Option<PathBuf> {
    let mut name = [0; 128];
    [0, 1, 2].into_iter().find_map(|fd| {
        // SAFETY: 传入的长度与缓冲区一致，成功时内容以 0 结尾。
        let found = unsafe { libc::ttyname_r(fd, name.as_mut_ptr(), name.len()) } == 0;
        // SAFETY: 同上。
        found.then(|| unsafe { CStr::from_ptr(name.as_ptr()) }.to_str().ok().map(PathBuf::from)).flatten()
    })
}

fn limits() -> Limits {
    let soft = |kind| {
        let mut limit = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
        // SAFETY: 指针指向有效的局部变量。
        unsafe { libc::getrlimit(kind, &raw mut limit) };
        limit.rlim_cur
    };
    // SAFETY: umask 只能通过设置来读取，随即恢复；此时只有一个线程。
    let umask = unsafe {
        let current = libc::umask(0o077);
        libc::umask(current);
        current
    };
    Limits { files: soft(libc::RLIMIT_NOFILE), processes: soft(libc::RLIMIT_NPROC), umask }
}

fn write_private(path: &Path, value: &Value) -> io::Result<()> {
    let mut file = OpenOptions::new().write(true).create_new(true).mode(0o600).open(path)?;
    file.write_all(value.to_string().as_bytes())
}

/// 自动测试用的开关，只在开发版里有效；正式版里全部是空操作。
mod for_tests {
    use std::env;
    use std::path::PathBuf;

    use islet_core::protocol::Env;
    use islet_core::sandbox::Rules;

    fn variable(name: &str) -> Option<String> {
        if cfg!(debug_assertions) { env::var(name).ok() } else { None }
    }

    pub fn program() -> Option<PathBuf> {
        variable("ISLET_TEST_CLAUDE").map(PathBuf::from)
    }

    /// 代替 Claude 的登录步骤，不碰真实账号。
    pub fn login() -> Option<PathBuf> {
        variable("ISLET_TEST_LOGIN").map(PathBuf::from)
    }

    pub fn fake_account() -> bool {
        variable("ISLET_TEST_API").is_some()
    }

    /// 改用假接口和假密钥，不会碰到真实账号。
    pub fn adjust(env: &mut Env) {
        if let Some(address) = variable("ISLET_TEST_API") {
            env.insert("ANTHROPIC_BASE_URL".into(), address);
            env.insert("ANTHROPIC_API_KEY".into(), "sk-test".into());
            env.insert("CLAUDE_CODE_MAX_RETRIES".into(), "0".into());
        }
    }

    /// 故意去掉一类限制，确认自检能发现。
    pub fn weaken(mut rules: Rules) -> Rules {
        match variable("ISLET_TEST_BREAK").as_deref() {
            Some("network") => rules.network = false,
            Some("device") => rules.device = false,
            Some("os") => rules.os_version = false,
            _ => {}
        }
        rules
    }
}
