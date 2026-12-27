//! 真实启动 isletd 和 islet-exec，核对命令的表现与直接运行一致。

use std::fs;
use std::io::{Read, Write};
use std::os::unix::net::UnixStream;
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use islet_core::protocol::{Env, Limits, Opening, Reply, Request};
use islet_core::wire;

/// 像在脚本里用 `&` 启动那样，一开始就忽略 Ctrl+C。所有测试都在这种条件下运行。
fn in_background(command: &mut Command) -> &mut Command {
    // SAFETY: signal 可以在 fork 之后安全调用。
    unsafe {
        command.pre_exec(|| {
            for signal in [libc::SIGINT, libc::SIGQUIT] {
                libc::signal(signal, libc::SIG_IGN);
            }
            Ok(())
        })
    }
}

struct Setup {
    dir: PathBuf,
    daemon: Child,
    /// 代替 Claude 的进程，它退出就表示会话结束。
    claude: Child,
    session: String,
}

impl Setup {
    fn new(name: &str) -> Self {
        Self::configured(name, "{}")
    }

    fn configured(name: &str, config: &str) -> Self {
        // 套接字路径最长 104 字节，所以放在短的目录里。
        let dir = PathBuf::from(format!("/private/tmp/islet-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("config.json"), config).unwrap();
        let daemon = in_background(
            Command::new(env!("CARGO_BIN_EXE_isletd"))
                .env("HOME", &dir)
                .env("ISLET_TEST_DRIVER", std::process::id().to_string())
                .env("ISLET_HOME", &dir),
        )
        .spawn()
        .unwrap();
        let claude = Command::new("/bin/sleep").arg("60").spawn().unwrap();
        let stream = wait_for(|| UnixStream::connect(dir.join("run/isletd.sock")).ok());
        let env: Env = [
            ("PATH", "/usr/bin:/bin:/usr/sbin:/sbin"),
            ("HOME", dir.to_str().unwrap()),
            ("SHELL", "/bin/zsh"),
            ("FROM_TERMINAL", "venv"),
            ("TZ", "Asia/Tokyo"),
        ]
        .map(|(key, value)| (key.to_owned(), value.to_owned()))
        .into();
        let limits = Limits { files: 4321, processes: 1000, umask: 0o027 };
        let opening = Opening {
            pid: claude.id().cast_signed(),
            env,
            limits,
            cwd: dir.clone(),
            chat: None,
            tty: None,
            hidden: false,
        };
        wire::send(&stream, &Request::Open(Box::new(opening))).unwrap();
        let Some(Reply::Opened { session, .. }) = wire::receive(&stream).unwrap() else {
            panic!("没有登记会话")
        };
        let given: Env = [("TZ".to_owned(), "Europe/London".to_owned())].into();
        wire::send(&stream, &Request::Given { session: session.clone(), env: given }).unwrap();
        assert!(matches!(wire::receive(&stream).unwrap(), Some(Reply::Done)));
        Self { dir, daemon, claude, session }
    }

    fn command(&self, text: &str) -> Command {
        let program = PathBuf::from(env!("CARGO_BIN_EXE_isletd")).with_file_name("islet-exec");
        let mut command = Command::new(program);
        command.arg(text).env_clear().env("TZ", "Europe/London").env("CLAUDECODE", "1");
        command.env("ISLET_SESSION", &self.session).env("ISLET_SOCKET", self.dir.join("run/isletd.sock"));
        command.current_dir(&self.dir).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        in_background(&mut command);
        command
    }

    fn output(&self, text: &str) -> (String, String, Option<i32>) {
        let output = self.command(text).output().unwrap();
        let text = |bytes| String::from_utf8(bytes).unwrap();
        (text(output.stdout), text(output.stderr), output.status.code())
    }

    /// 启动一条命令，等它写出自己的进程编号。
    ///
    /// `before` 在写编号之前执行。`trap` 要放在这里：zsh 等子进程时会吞掉还没设置处理的 INT，
    /// 直接运行 zsh 也一样。
    fn background(&self, name: &str, before: &str, script: &str) -> (Child, i32) {
        let file = self.dir.join(name);
        let text = format!("{before}\necho $$ > {name}.tmp; mv {name}.tmp {name}; {script}");
        let child = self.command(&text).spawn().unwrap();
        let pid = wait_for(|| fs::read_to_string(&file).ok()?.trim().parse().ok());
        (child, pid)
    }
}

impl Drop for Setup {
    fn drop(&mut self) {
        for child in [&mut self.claude, &mut self.daemon] {
            let _ = child.kill();
            let _ = child.wait();
        }
        let _ = fs::remove_dir_all(&self.dir);
    }
}

fn wait_for<T>(mut check: impl FnMut() -> Option<T>) -> T {
    let began = Instant::now();
    loop {
        if let Some(value) = check() {
            return value;
        }
        assert!(began.elapsed() < Duration::from_secs(8), "等待超时");
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn alive(pid: i32) -> bool {
    // SAFETY: 信号 0 只检查进程是否存在。
    unsafe { libc::kill(pid, 0) == 0 }
}

fn signal(pid: i32, signal: i32) {
    // SAFETY: 只发给测试自己启动的进程。
    assert_eq!(unsafe { libc::kill(pid, signal) }, 0);
}

#[test]
fn behaves_like_running_it_directly() {
    let setup = Setup::new("basic");
    assert_eq!(setup.output("echo 中文; echo err >&2; exit 7"), ("中文\n".into(), "err\n".into(), Some(7)));
    let env = "echo $FROM_TERMINAL $TZ $CLAUDECODE; pwd; ulimit -n; umask";
    let expected = format!("venv Asia/Tokyo 1\n{}\n4321\n027\n", setup.dir.display());
    assert_eq!(setup.output(env).0, expected);
    assert_eq!(
        setup.output("/bin/hostname").0,
        String::from_utf8(Command::new("/bin/hostname").output().unwrap().stdout).unwrap()
    );
    assert_eq!(setup.output("no-such-command").2, Some(127));

    let mut child = setup.command("tr a b").stdin(Stdio::piped()).spawn().unwrap();
    child.stdin.take().unwrap().write_all(b"aaa").unwrap();
    assert_eq!(child.wait_with_output().unwrap().stdout, b"bbb");
}

#[test]
fn passes_large_output_unchanged() {
    let setup = Setup::new("large");
    let mut child = setup.command("yes 0123456789abcde | head -c 209715200").spawn().unwrap();
    let mut buffer = vec![0; 1 << 20];
    let (mut total, mut correct) = (0_usize, true);
    let mut output = child.stdout.take().unwrap();
    loop {
        let size = output.read(&mut buffer).unwrap();
        if size == 0 {
            break;
        }
        correct &= buffer[..size]
            .iter()
            .enumerate()
            .all(|(at, byte)| *byte == b"0123456789abcde\n"[(total + at) % 16]);
        total += size;
    }
    assert!(child.wait().unwrap().success());
    assert_eq!((total, correct), (209_715_200, true));
}

#[test]
fn forwards_signals_and_reports_how_it_ended() {
    let setup = Setup::new("signal");
    let (child, pid) =
        setup.background("trap", "trap 'echo stopped; exit 5' INT", "while :; do sleep 0.05; done");
    signal(child.id().cast_signed(), libc::SIGINT);
    let output = child.wait_with_output().unwrap();
    assert_eq!((output.status.code(), output.stdout.as_slice()), (Some(5), b"stopped\n".as_slice()));
    assert!(!alive(pid));

    let (mut child, _) = setup.background("term", "", "exec sleep 30");
    signal(child.id().cast_signed(), libc::SIGTERM);
    assert_eq!(child.wait().unwrap().signal(), Some(libc::SIGTERM), "与直接运行一样，显示被信号结束");
}

#[test]
fn killing_the_bridge_stops_the_whole_group() {
    let setup = Setup::new("kill");
    // 忽略普通的停止信号，确认最后会强制结束；同时检查它启动的子进程。
    let (mut child, pid) = setup.background(
        "stubborn",
        "trap '' TERM",
        "sleep 30 & echo $! > inner; while :; do sleep 0.05; done",
    );
    let inner: i32 = wait_for(|| fs::read_to_string(setup.dir.join("inner")).ok()?.trim().parse().ok());
    child.kill().unwrap();
    child.wait().unwrap();
    wait_for(|| (!alive(pid) && !alive(inner)).then_some(()));
}

#[test]
fn ending_the_session_stops_running_commands_but_not_detached_ones() {
    let mut setup = Setup::new("session");
    // 命令本身已经结束、用户有意留在后台的程序，和平时一样继续运行。
    let detached: i32 = setup.output("nohup sleep 30 >/dev/null 2>&1 & echo $!").0.trim().parse().unwrap();
    let (mut child, pid) = setup.background("running", "", "while :; do sleep 0.05; done");
    setup.claude.kill().unwrap();
    setup.claude.wait().unwrap();
    wait_for(|| (!alive(pid)).then_some(()));
    child.wait().unwrap();
    assert!(alive(detached));
    signal(detached, libc::SIGKILL);
    let (_, errors, code) = setup.output("echo no");
    assert_eq!(code, Some(126), "{errors}");
}

#[test]
fn losing_the_daemon_stops_the_command() {
    let mut setup = Setup::new("daemon");
    let (child, pid) = setup.background("running", "", "exec sleep 30");
    setup.daemon.kill().unwrap();
    let output = child.wait_with_output().unwrap();
    assert_eq!(output.status.code(), Some(126));
    assert!(String::from_utf8_lossy(&output.stderr).contains("命令已停止"));
    wait_for(|| (!alive(pid)).then_some(()));
}

#[test]
fn commands_follow_the_two_settings_about_them() {
    let read =
        "echo $TZ $LC_ALL $FROM_TERMINAL; date +%Z; hostname; sysctl -n hw.model; sw_vers -productVersion";
    let mac = |program: &str, args: &[&str]| {
        String::from_utf8(Command::new(program).args(args).output().unwrap().stdout).unwrap()
    };
    let real = [
        mac("/bin/hostname", &[]),
        mac("/usr/sbin/sysctl", &["-n", "hw.model"]),
        mac("/usr/bin/sw_vers", &["-productVersion"]),
    ]
    .concat();

    let locale =
        r#"{ "timezone": "Pacific/Kiritimati", "language": "ja-JP", "commands": { "useLocale": true } }"#;
    let setup = Setup::configured("locale", locale);
    let expected = format!("Pacific/Kiritimati ja_JP.UTF-8 venv\n+14\n{real}");
    assert_eq!(setup.output(read).0, expected, "只换时区和语言，设备信息不变");

    let setup = Setup::configured("hide", r#"{ "commands": { "hideDevice": true } }"#);
    let (output, _, _) = setup.output(read);
    let model = mac("/usr/sbin/sysctl", &["-n", "hw.model"]);
    assert!(!model.is_empty());
    assert_eq!(output, format!("Asia/Tokyo venv\nJST\n{model}"), "机型可见，主机名与系统版本仍隐藏");
    let cpu = mac("/usr/sbin/sysctl", &["-n", "machdep.cpu.brand_string"]);
    assert!(!cpu.is_empty());
    assert_eq!(setup.output("sysctl -n machdep.cpu.brand_string").0, cpu);
    let config = islet_core::config::Config::load(&setup.dir.join("config.json")).unwrap();
    assert!(config.has_host_alias());
    assert!(setup.output("printf %s \"$HOSTNAME\"").0 == config.host_alias);
    assert_eq!(setup.output("echo 中文; exit 7"), ("中文\n".into(), String::new(), Some(7)), "其余照常");
    let (mut child, pid) = setup.background("running", "", "exec sleep 30");
    signal(child.id().cast_signed(), libc::SIGTERM);
    assert_eq!(child.wait().unwrap().signal(), Some(libc::SIGTERM));
    assert!(!alive(pid));
}
