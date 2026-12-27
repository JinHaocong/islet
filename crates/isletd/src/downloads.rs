//! 从官方地址下载 Claude Code 和浏览器版本清单。只走指定端口，端口断开就失败。

use std::fs::File;
use std::io::{self, Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};

use islet_core::protocol::EgressAddress;
use islet_core::versions::is_version;
use serde_json::Value;

const OFFICIAL: &str = "https://downloads.claude.ai/claude-code-releases";
const HISTORY: &str =
    "https://versionhistory.googleapis.com/v1/chrome/platforms/mac_arm64/channels/stable/versions";
const PLATFORM: &str = "darwin-arm64";
/// 版本号和清单都很小，程序本身约 340 MB。
const SMALL: u64 = 1 << 20;
const LARGE: u64 = 2 << 30;

pub struct Downloads<'a> {
    pub egress: &'a EgressAddress,
}

impl Downloads<'_> {
    /// 只允许分页参数变化，地址、平台和通道均固定。分页标记由 curl 编码为单个参数。
    pub fn browser_history(&self, token: &str) -> io::Result<Vec<u8>> {
        let history = if cfg!(debug_assertions) {
            std::env::var("ISLET_TEST_BROWSER_HISTORY").unwrap_or_else(|_| HISTORY.into())
        } else {
            HISTORY.into()
        };
        if history != HISTORY && history != "http://history.islet.invalid/versions" {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        self.request(&format!("{history}?pageSize=1000"), None, SMALL, token)
    }

    pub fn latest(&self) -> io::Result<String> {
        let text = String::from_utf8(self.fetch("latest")?).map_err(io::Error::other)?;
        let version = text.trim();
        // 下载服务不可用时，返回的可能是一个网页。
        if is_version(version) { Ok(version.to_owned()) } else { Err(io::ErrorKind::InvalidData.into()) }
    }

    /// 下载到 `place`，并与官方清单里的校验值比对。
    pub fn program(&self, version: &str, place: &Path) -> io::Result<()> {
        let manifest: Value = serde_json::from_slice(&self.fetch(&format!("{version}/manifest.json"))?)?;
        let expected =
            manifest["platforms"][PLATFORM]["checksum"].as_str().unwrap_or_default().to_lowercase();
        self.curl(&format!("{version}/{PLATFORM}/claude"), Some(place), LARGE)?;
        if expected.len() == 64 && sha256(place)? == expected {
            Ok(())
        } else {
            Err(io::ErrorKind::InvalidData.into())
        }
    }

    fn fetch(&self, path: &str) -> io::Result<Vec<u8>> {
        self.curl(path, None, SMALL)
    }

    fn curl(&self, path: &str, place: Option<&Path>, limit: u64) -> io::Result<Vec<u8>> {
        let base = for_tests::address().unwrap_or_else(|| OFFICIAL.into());
        self.request(&format!("{base}/{path}"), place, limit, "")
    }

    /// 用系统自带的 curl。口令和分页标记从标准输入传入，不会出现在进程列表里。
    fn request(&self, url: &str, place: Option<&Path>, limit: u64, token: &str) -> io::Result<Vec<u8>> {
        let protocol = if url.starts_with("https://") { "=https" } else { "=http" };
        let mut config = format!("proxy = \"{}\"\n", self.egress.url());
        if !token.is_empty() {
            if token.len() > 4096 || token.contains(['"', '\\']) || token.chars().any(char::is_control) {
                return Err(io::ErrorKind::InvalidData.into());
            }
            config += &format!("get\ndata-urlencode = \"pageToken={token}\"\n");
        }
        if let Some(place) = place {
            let place = place.to_str().filter(|place| !place.contains(['"', '\\', '\n']));
            config += &format!("output = \"{}\"\n", place.ok_or(io::ErrorKind::InvalidInput)?);
        }
        let mut command = Command::new("/usr/bin/curl");
        // 不读用户的 curl 设置，也不跟随跳转。30 秒几乎没有数据就放弃。
        command.args(["-q", "--config", "-", "--silent", "--fail", "--proto", protocol, "--noproxy", ""]);
        command.args(["--globoff", "--url", url, "--write-out", "\n%{http_code}"]);
        command.args(["--connect-timeout", "15", "--speed-limit", "1000", "--speed-time", "30"]);
        if limit == SMALL {
            command.args(["--max-time", "30"]);
        }
        command.args(["--max-filesize", &limit.to_string()]).env_clear();
        let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
        child.stdin.take().ok_or(io::ErrorKind::BrokenPipe)?.write_all(config.as_bytes())?;
        let mut output = child.wait_with_output()?;
        // --fail 不拒绝跳转和部分响应。清单与程序都只接受完整的 200 响应。
        if output.status.success() && output.stdout.ends_with(b"\n200") {
            output.stdout.truncate(output.stdout.len() - 4);
            Ok(output.stdout)
        } else {
            Err(io::Error::other(format!("curl 返回 {:?}", output.status.code())))
        }
    }
}

/// 系统自带的 SHA-256。上下文按官方头文件是 104 字节。
#[repr(C, align(8))]
struct Context([u8; 104]);

unsafe extern "C" {
    fn CC_SHA256_Init(context: *mut Context) -> i32;
    fn CC_SHA256_Update(context: *mut Context, data: *const u8, length: u32) -> i32;
    fn CC_SHA256_Final(digest: *mut u8, context: *mut Context) -> i32;
}

fn sha256(file: &Path) -> io::Result<String> {
    let mut file = File::open(file)?;
    let (mut context, mut digest, mut buffer) = (Context([0; 104]), [0_u8; 32], vec![0_u8; 1 << 20]);
    // SAFETY: 上下文和结果的大小符合系统要求，长度不超过缓冲区。
    unsafe {
        CC_SHA256_Init(&raw mut context);
        loop {
            let count = file.read(&mut buffer)?;
            if count == 0 {
                break;
            }
            let length = u32::try_from(count).map_err(io::Error::other)?;
            CC_SHA256_Update(&raw mut context, buffer.as_ptr(), length);
        }
        CC_SHA256_Final(digest.as_mut_ptr(), &raw mut context);
    }
    Ok(digest.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// 自动测试用的下载地址，只在开发版里有效。
mod for_tests {
    pub fn address() -> Option<String> {
        if cfg!(debug_assertions) { std::env::var("ISLET_TEST_DOWNLOADS").ok() } else { None }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hashes_like_everyone_else() {
        let file = std::env::temp_dir().join(format!("islet-sha-{}", std::process::id()));
        std::fs::write(&file, "abc").unwrap();
        let expected = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert_eq!(sha256(&file).unwrap(), expected);
        std::fs::remove_file(file).unwrap();
    }
}
