//! 读取用户新开一个终端时的环境，让 Islet 里的会话和终端里的一致。

use std::env;
use std::ffi::{CStr, OsStr};
use std::io::{self, Read};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use islet_core::group;
use islet_core::protocol::{Env, Limits};

const MARK: &str = "__islet_env__";
/// 有些人会在配置里改这几项，例如调高最多能打开的文件数。zsh、bash 和 fish 都认这种写法。
const LIMITS: &str = "ulimit -Sn; ulimit -Su; umask";
/// 有些人的终端配置会联网检查更新，不值得一直等。
const TIMEOUT: Duration = Duration::from_secs(8);
/// 描述的是读取用的那个 shell，不属于用户的设置。
const OF_THIS_SHELL: [&str; 4] = ["_", "SHLVL", "PWD", "OLDPWD"];
/// 登录 Mac 时系统给的，终端里也有。`SSH_AUTH_SOCK` 用于 git 的 SSH 密钥。
const FROM_SYSTEM: [&str; 4] = ["USER", "LOGNAME", "TMPDIR", "SSH_AUTH_SOCK"];
const LOCALES: &str = "/usr/share/locale";

/// 新开一个终端时的情况。
#[derive(Debug, PartialEq)]
pub struct Surroundings {
    pub env: Env,
    pub limits: Limits,
}

/// 用户账号设置的 shell，终端应用默认用它。
pub fn login_shell() -> PathBuf {
    // SAFETY: 返回的内容由系统保存，立即复制出来。
    let shell = unsafe {
        let user = libc::getpwuid(libc::getuid());
        if user.is_null() || (*user).pw_shell.is_null() {
            None
        } else {
            CStr::from_ptr((*user).pw_shell).to_str().ok().map(PathBuf::from)
        }
    };
    for_tests::shell().or(shell).filter(|shell| shell.is_file()).unwrap_or_else(|| "/bin/zsh".into())
}

/// 像新开一个终端那样读取用户的配置，取出它设置的环境。读不到时返回 `None`。
pub fn surroundings(shell: &Path, home: &Path) -> Option<Surroundings> {
    let mut command = Command::new(shell);
    command
        .args(["-l", "-i", "-c", &format!("echo {MARK}; {LIMITS}; exec /usr/bin/env -0")])
        .current_dir(home);
    command.env_clear().env("HOME", home).env("SHELL", shell);
    command.env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin").env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor").env("LANG", system_locale());
    for name in FROM_SYSTEM {
        command.envs(env::var_os(name).map(|value| (name, value)));
    }
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    // SAFETY: setsid 可以在 fork 之后安全调用。单独成组，超时后能连同子进程一起停掉。
    unsafe {
        command.pre_exec(|| if libc::setsid() < 0 { Err(io::Error::last_os_error()) } else { Ok(()) });
    }
    let mut child = command.spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    let (send, receive) = mpsc::channel();
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stdout.read_to_end(&mut bytes);
        let _ = send.send(bytes);
    });
    let output = receive.recv_timeout(TIMEOUT).ok();
    if output.is_none() {
        group::signal(child.id().cast_signed(), libc::SIGKILL);
    }
    let _ = child.wait();
    parse(&output?)
}

/// 配置文件自己也可能输出内容，所以只看标记之后的：三行上限，然后是环境。
fn parse(output: &[u8]) -> Option<Surroundings> {
    let mark = format!("{MARK}\n");
    let at = output.windows(mark.len()).rposition(|part| part == mark.as_bytes())?;
    let mut lines = output[at + mark.len()..].splitn(4, |byte| *byte == b'\n');
    let mut line = || std::str::from_utf8(lines.next()?).ok().map(str::trim);
    let limit = |text: &str| if text == "unlimited" { Some(libc::RLIM_INFINITY) } else { text.parse().ok() };
    let limits = Limits {
        files: limit(line()?)?,
        processes: limit(line()?)?,
        umask: u16::from_str_radix(line()?, 8).ok()?,
    };
    let env: Env = lines
        .next()?
        .split(|byte| *byte == 0)
        .filter_map(|pair| std::str::from_utf8(pair).ok()?.split_once('='))
        .filter(|(name, _)| !OF_THIS_SHELL.contains(name))
        .map(|(name, value)| (name.to_owned(), value.to_owned()))
        .collect();
    env.contains_key("PATH").then_some(Surroundings { env, limits })
}

/// Mac 自带的终端会按系统地区设置 `LANG`，没有它时命令显示不了中文。
fn system_locale() -> String {
    let output = Command::new("/usr/bin/defaults").args(["read", "-g", "AppleLocale"]).output();
    let locale = output.ok().and_then(|output| String::from_utf8(output.stdout).ok()).unwrap_or_default();
    locale_name(locale.trim())
}

/// `zh-Hans_US`、`en_US@calendar=gregorian` 这类写法里，只取语言和地区。
fn locale_name(locale: &str) -> String {
    let locale = locale.split('@').next().unwrap_or_default();
    let (language, region) = locale.split_once('_').unwrap_or((locale, ""));
    let language = language.split('-').next().unwrap_or_default();
    let exact = format!("{language}_{region}.UTF-8");
    let folder = Path::new(LOCALES);
    if folder.join(&exact).is_dir() {
        return exact;
    }
    // 例如简体中文配美国地区，系统没有对应的一份，用这种语言的第一份。
    let mut names: Vec<_> = std::fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.file_name())
        .filter(|name| is_utf8_of(name, language))
        .collect();
    names.sort();
    names.first().and_then(|name| name.to_str()).map_or_else(|| "en_US.UTF-8".into(), str::to_owned)
}

fn is_utf8_of(name: &OsStr, language: &str) -> bool {
    let name = name.as_bytes();
    !language.is_empty()
        && name.ends_with(b".UTF-8")
        && name.strip_prefix(language.as_bytes()).is_some_and(|rest| rest.starts_with(b"_"))
}

/// 自动测试用的 shell，只在开发版里有效。
mod for_tests {
    use std::path::PathBuf;

    pub fn shell() -> Option<PathBuf> {
        if cfg!(debug_assertions) { std::env::var_os("ISLET_TEST_SHELL").map(PathBuf::from) } else { None }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_what_follows_the_mark() {
        let output = format!(
            "欢迎\nPATH=/wrong\0{MARK}\n10240\nunlimited\n0022\nPATH=/a:/b\0PWD=/x\0SHLVL=1\0MULTI=一\n二\0"
        );
        let expected = Surroundings {
            env: [("MULTI", "一\n二"), ("PATH", "/a:/b")].map(|(k, v)| (k.into(), v.into())).into(),
            limits: Limits { files: 10240, processes: libc::RLIM_INFINITY, umask: 0o22 },
        };
        assert_eq!(parse(output.as_bytes()), Some(expected));
        assert_eq!(parse(b"PATH=/a\0"), None, "没有标记");
        assert_eq!(parse(format!("{MARK}\n256\n100\n022\nA=1\0").as_bytes()), None, "内容不完整");
    }

    #[test]
    fn follows_the_system_locale() {
        assert_eq!(locale_name("en_GB"), "en_GB.UTF-8");
        assert_eq!(locale_name("ja_JP@calendar=japanese"), "ja_JP.UTF-8");
        assert_eq!(locale_name("zh-Hans_US"), "zh_CN.UTF-8");
        assert_eq!(locale_name(""), "en_US.UTF-8");
    }
}
