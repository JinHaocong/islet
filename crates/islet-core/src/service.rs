//! 用系统的 launchd 管理后台服务：需要时启动，意外退出后自动恢复。

use std::env;
use std::fs;
use std::io;
use std::os::unix::net::UnixStream;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use crate::paths::Paths;

pub const LABEL: &str = "app.islet.daemon";
/// Islet 应用自己的编号，打包时要用同一个。
pub const BUNDLE_ID: &str = "app.islet.browser";

const START_TIMEOUT: Duration = Duration::from_secs(5);

/// 连接后台服务，没有运行时先启动它。`program` 是 isletd 的位置。
pub fn connect(paths: &Paths, program: &Path) -> io::Result<UnixStream> {
    let socket = paths.socket();
    if let Ok(stream) = UnixStream::connect(&socket) {
        return Ok(stream);
    }
    match label() {
        Some(label) => Service { label: &label, paths, program }.start()?,
        None => start(paths, program)?,
    }
    wait_for(&socket)
}

/// 正式版由 launchd 管理。开发版默认直接启动，不在系统里留下登记；测试时可以指定名字。
fn label() -> Option<String> {
    if cfg!(debug_assertions) { env::var("ISLET_TEST_LABEL").ok() } else { Some(LABEL.into()) }
}

/// 仅在开发版传递本地测试端点和 CLI 路径。正式服务与启动终端的环境保持分离。
fn test_environment() -> impl Iterator<Item = (&'static str, String)> {
    ["ISLET_TEST_API", "ISLET_TEST_CLAUDE"].into_iter().filter_map(|key| {
        if !cfg!(debug_assertions) {
            return None;
        }
        env::var(key).ok().map(|value| (key, value))
    })
}

/// 与当前终端脱开，关掉终端后后台继续运行。日志只有错误说明，不含聊天内容。
fn start(paths: &Paths, program: &Path) -> io::Result<()> {
    fs::create_dir_all(paths.logs())?;
    let log = fs::OpenOptions::new().create(true).append(true).open(paths.logs().join("isletd.log"))?;
    let mut command = Command::new(program);
    command.current_dir("/").env_clear().env("HOME", &paths.home).env("ISLET_HOME", &paths.root);
    command.envs(test_environment()).stdin(Stdio::null()).stdout(Stdio::null()).stderr(log);
    // SAFETY: setsid 可以在 fork 之后安全调用。
    unsafe {
        command.pre_exec(|| if libc::setsid() < 0 { Err(io::Error::last_os_error()) } else { Ok(()) });
    }
    command.spawn().map(drop)
}

fn wait_for(socket: &Path) -> io::Result<UnixStream> {
    let began = Instant::now();
    loop {
        match UnixStream::connect(socket) {
            Ok(stream) => return Ok(stream),
            Err(error) if began.elapsed() > START_TIMEOUT => return Err(error),
            Err(_) => thread::sleep(Duration::from_millis(20)),
        }
    }
}

pub struct Service<'a> {
    pub label: &'a str,
    pub paths: &'a Paths,
    /// isletd 的位置。
    pub program: &'a Path,
}

impl Service<'_> {
    fn file(&self) -> PathBuf {
        self.paths.home.join("Library/LaunchAgents").join(format!("{}.plist", self.label))
    }

    fn target(&self) -> String {
        // SAFETY: 只读取当前用户编号。
        format!("gui/{}/{}", unsafe { libc::getuid() }, self.label)
    }

    /// `Interactive` 表示不限制处理器和磁盘，否则 Claude 执行的编译、测试会比在终端里慢。
    /// 正常退出不重启；崩溃或被强制结束后，1 秒内恢复。
    fn definition(&self) -> String {
        let text = |path: &Path| {
            path.to_string_lossy().replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
        };
        let extra: String = test_environment()
            .map(|(name, value)| format!("<key>{name}</key><string>{}</string>", text(Path::new(&value))))
            .collect();
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key><string>{}</string>
	<key>ProgramArguments</key><array><string>{}</string></array>
	<key>EnvironmentVariables</key><dict><key>HOME</key><string>{}</string><key>ISLET_HOME</key><string>{}</string>{extra}</dict>
	<key>RunAtLoad</key><true/>
	<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
	<key>ThrottleInterval</key><integer>1</integer>
	<key>ProcessType</key><string>Interactive</string>
	<key>StandardErrorPath</key><string>{}</string>
</dict>
</plist>
"#,
            self.label,
            text(self.program),
            text(&self.paths.home),
            text(&self.paths.root),
            text(&self.paths.logs().join("isletd.log")),
        )
    }

    /// 登记并启动。应用换了位置或更新后，会改用新的程序。
    pub fn start(&self) -> io::Result<()> {
        let (file, definition) = (self.file(), self.definition());
        fs::create_dir_all(self.paths.logs())?;
        if fs::read_to_string(&file).ok().as_deref() != Some(&definition) {
            fs::create_dir_all(file.parent().ok_or(io::ErrorKind::InvalidInput)?)?;
            self.unload();
            fs::write(&file, definition)?;
        }
        let domain = self.target();
        let domain = domain.rsplit_once('/').map_or("", |(domain, _)| domain);
        // 已经登记过时 bootstrap 会失败，改为直接启动。
        if launchctl(&["bootstrap", domain, &file.to_string_lossy()])
            || launchctl(&["kickstart", &self.target()])
        {
            Ok(())
        } else {
            Err(io::Error::other("launchd 没有启动后台服务"))
        }
    }

    /// 停止并取消登记，卸载 Islet 时用。
    pub fn remove(&self) -> io::Result<()> {
        self.unload();
        match fs::remove_file(self.file()) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
            _ => Ok(()),
        }
    }

    fn unload(&self) {
        launchctl(&["bootout", &self.target()]);
    }
}

fn launchctl(args: &[&str]) -> bool {
    let mut command = Command::new("/bin/launchctl");
    command.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    command.status().is_ok_and(|status| status.success())
}
