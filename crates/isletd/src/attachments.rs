//! 用 Claude Code 自己的 @"文件" 引用把图片加入第一条消息，不向终端模拟按键。

use std::fs;
use std::io::Write;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::Path;

use islet_core::claude::is_chat_id;
use islet_core::paths::Paths;
use islet_core::protocol::Image;

const PREFIX: &str = "images-";
// CLI 的 @图片 读取上限。过大的原图由页面转换，直接发来的请求也不能静默丢图。
const PER_FILE: usize = 256 * 1024;
const ERROR: &str = "attachment";

pub fn prepare(paths: &Paths, chat: &str, images: &[Image], prompt: &str) -> Result<String, &'static str> {
    if images.is_empty() {
        return Ok(prompt.to_string());
    }
    if images.len() > 8 || !is_chat_id(chat) {
        return Err(ERROR);
    }
    let dir = paths.run().join(format!("{PREFIX}{chat}"));
    fs::DirBuilder::new().mode(0o700).create(&dir).map_err(|_| ERROR)?;
    let result = save(&dir, images, prompt);
    if result.is_err() {
        clear(paths, chat);
    }
    result
}

fn save(dir: &Path, images: &[Image], prompt: &str) -> Result<String, &'static str> {
    let mut text = prompt.to_owned();
    for (index, image) in images.iter().enumerate() {
        let bytes = decode(&image.data, PER_FILE).ok_or(ERROR)?;
        let valid = match image.kind.as_str() {
            "png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
            "jpeg" => bytes.starts_with(&[0xff, 0xd8, 0xff]),
            "gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
            "webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
            _ => false,
        };
        if !valid || bytes.len() < 16 {
            return Err(ERROR);
        }
        let file = dir.join(format!("{}.{}", index + 1, image.kind));
        let name = file.to_str().filter(|s| !s.contains(['"', '\r', '\n'])).ok_or(ERROR)?;
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&file)
            .and_then(|mut f| f.write_all(&bytes))
            .map_err(|_| ERROR)?;
        text.push_str(&format!("\n@\"{name}\""));
    }
    Ok(text)
}

pub fn clear(paths: &Paths, chat: &str) {
    if is_chat_id(chat) {
        let _ = fs::remove_dir_all(paths.run().join(format!("{PREFIX}{chat}")));
    }
}

/// 正常退出由终端回收。后台意外退出遗留的临时文件，在下次取得监听权后处理。
pub fn tidy(paths: &Paths) {
    if let Ok(entries) = fs::read_dir(paths.run()) {
        for entry in entries.flatten() {
            if let Some(chat) = entry.file_name().to_str().and_then(|s| s.strip_prefix(PREFIX)) {
                clear(paths, chat);
            }
        }
    }
}

/// 只接受浏览器 FileReader 输出的标准 Base64，分配内存之前先检查长度和尾部填充。
fn decode(data: &str, limit: usize) -> Option<Vec<u8>> {
    let raw = data.trim_end_matches('=');
    let padding = data.len() - raw.len();
    let size = raw.len() * 6 / 8;
    if !data.len().is_multiple_of(4) || padding > 2 || size == 0 || size > limit {
        return None;
    }
    let mut result = Vec::with_capacity(size);
    let (mut buffer, mut bits) = (0u16, 0);
    for b in raw.bytes() {
        let digit = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        buffer = (buffer << 6) | u16::from(digit);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            result.push((buffer >> bits) as u8);
        }
    }
    (buffer & ((1 << bits) - 1) == 0).then_some(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn standard_base64_is_bounded_and_canonical() {
        for (text, expected) in [("Zg==", "f"), ("Zm8=", "fo"), ("Zm9v", "foo")] {
            assert_eq!(decode(text, expected.len()).unwrap(), expected.as_bytes());
            assert_eq!(decode(text, expected.len() - 1), None);
        }
        for bad in ["=AAA", "AA=A", "AAA", "A===", "Zm9v===", "数据", "AA !", "Zg==AAAA", "Zx==", "Zm9="] {
            assert_eq!(decode(bad, PER_FILE), None);
        }
    }
}
