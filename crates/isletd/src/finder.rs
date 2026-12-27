//! 请 Mac 打开访达，或者在 Islet 里打开网页。

use std::ffi::OsStr;
use std::io;
use std::path::Path;
use std::process::{Command, Stdio};

use islet_core::service::BUNDLE_ID;

/// 只选中，不打开，避免误运行程序。
pub fn reveal(file: &Path) -> io::Result<()> {
    // 文件可能刚被移走，这时系统只会弹出一个看不懂的提示。
    file.symlink_metadata()?;
    open(&["-R".as_ref(), file.as_os_str()])
}

/// 指明用 Islet 打开，不会用到 Mac 的默认浏览器。Islet 没有运行时，系统会先启动它。
pub fn open_page(url: &str) -> io::Result<()> {
    if !is_web(url) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    open(&["-b".as_ref(), BUNDLE_ID.as_ref(), url.as_ref()])
}

pub fn is_web(url: &str) -> bool {
    (url.starts_with("https://") || url.starts_with("http://")) && !url.contains(char::is_control)
}

fn open(args: &[&OsStr]) -> io::Result<()> {
    let program = for_tests::program().unwrap_or_else(|| "/usr/bin/open".into());
    let mut command = Command::new(program);
    command.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    if command.status()?.success() { Ok(()) } else { Err(io::Error::other("没有打开")) }
}

/// 自动测试时不弹出访达窗口，只在开发版里有效。
mod for_tests {
    use std::ffi::OsString;

    pub fn program() -> Option<OsString> {
        if cfg!(debug_assertions) { std::env::var_os("ISLET_TEST_OPEN") } else { None }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_web_addresses_can_be_passed_to_the_browser() {
        for value in ["file:///etc/passwd", "islet://settings", "-R", "https://a.invalid\n/x"] {
            assert!(!is_web(value));
        }
        assert!(is_web("https://a.invalid/x?a=1&b=2"));
    }
}
