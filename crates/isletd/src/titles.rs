//! 从终端输出里认出窗口标题。Claude 用标题开头的符号表示是否在处理。

/// 标题很短，超过这个长度说明不是标题，不再等它结束。
const LONGEST: usize = 1024;
const ESC: u8 = 0x1b;
const BELL: u8 = 0x07;

/// 逐段读取输出，标题可能被拆在两段里。
#[derive(Default)]
pub struct Titles {
    /// `ESC ]` 之后、结束之前的内容。
    pending: Option<Vec<u8>>,
    escaped: bool,
}

impl Titles {
    /// 返回这一段里最后设置的标题。
    pub fn read(&mut self, output: &[u8]) -> Option<String> {
        let mut last = None;
        for &byte in output {
            if let Some(text) = &mut self.pending {
                if byte == BELL || (self.escaped && byte == b'\\') {
                    let text = self.pending.take().unwrap_or_default();
                    last = title(&text).or(last);
                } else if text.len() > LONGEST {
                    self.pending = None;
                } else if byte != ESC {
                    text.push(byte);
                }
            } else if self.escaped && byte == b']' {
                self.pending = Some(Vec::new());
            }
            self.escaped = byte == ESC;
        }
        last
    }
}

/// 0 和 2 是设置标题，其余用于链接、颜色等。
fn title(text: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(text).ok()?;
    text.strip_prefix("0;").or_else(|| text.strip_prefix("2;")).map(str::to_owned)
}

/// 处理时开头是转动的 `◐ ◑`，停下时是 `✳`，刚启动时没有符号。
pub fn is_running(title: &str) -> bool {
    title.split_once(' ').is_some_and(|(mark, _)| {
        let mut chars = mark.chars();
        matches!((chars.next(), chars.next()), (Some(char), None) if !char.is_alphanumeric() && char != '✳')
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_titles_split_anywhere() {
        let output =
            "前面\x1b[1m\x1b]8;;https://a\x07x\x1b]8;;\x07\x1b]0;✳ 修复分页\x07后面\x1b]2;◐ 修复分页\x1b\\尾";
        assert_eq!(Titles::default().read(output.as_bytes()).as_deref(), Some("◐ 修复分页"));
        let mut titles = Titles::default();
        let found: Vec<_> = output.as_bytes().chunks(1).filter_map(|part| titles.read(part)).collect();
        assert_eq!(found, ["✳ 修复分页", "◐ 修复分页"]);

        let mut titles = Titles::default();
        let endless = format!("\x1b]0;{}", "长".repeat(LONGEST));
        assert_eq!(titles.read(endless.as_bytes()), None);
        assert_eq!(titles.read(b"\x1b]0;ok\x07").as_deref(), Some("ok"), "放弃过长的内容后仍能继续");
    }

    #[test]
    fn tells_running_from_the_mark() {
        assert!(is_running("◐ Claude Code") && is_running("◑ 修复 分页"));
        for title in ["✳ Claude Code", "Claude Code", "修 复", "", "◐"] {
            assert!(!is_running(title), "{title}");
        }
    }
}
