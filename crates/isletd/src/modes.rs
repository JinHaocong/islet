//! 记住终端里打开和关闭了哪些模式。太早的输出会丢掉，其中的设置还有效，补发画面时要先恢复，
//! 否则重新连上之后多行粘贴、鼠标滚动和深浅色通知都会失效。

use std::collections::BTreeMap;

const ESC: u8 = 0x1b;
/// 一次设置的模式不会很多，超过这个长度说明不是。
const LONGEST: usize = 64;

/// 逐段读取丢掉的输出，`ESC [ ? 编号 h` 是打开，`l` 是关闭，可能被拆在两段里。
#[derive(Default)]
pub struct Modes {
    set: BTreeMap<u16, bool>,
    /// `ESC` 之后、结束之前的内容。
    pending: Option<Vec<u8>>,
}

impl Modes {
    pub fn read(&mut self, output: &[u8]) {
        for &byte in output {
            if byte == ESC {
                self.pending = Some(Vec::new());
                continue;
            }
            let Some(text) = &mut self.pending else { continue };
            let expected = match text.len() {
                0 => byte == b'[' || byte == b'c',
                1 => byte == b'?',
                length => length < LONGEST && (byte.is_ascii_digit() || b";hl".contains(&byte)),
            };
            if !expected {
                self.pending = None;
            } else if byte == b'c' {
                // `ESC c` 把终端恢复成刚打开的样子。
                *self = Self::default();
            } else if matches!(byte, b'h' | b'l') {
                self.change(byte == b'h');
            } else {
                text.push(byte);
            }
        }
    }

    fn change(&mut self, on: bool) {
        let text = self.pending.take().unwrap_or_default();
        let numbers = std::str::from_utf8(&text[2..]).unwrap_or_default();
        for mode in numbers.split(';').filter_map(|number| number.parse().ok()) {
            self.set.insert(mode, on);
        }
    }

    /// 恢复这些模式的输出，没有时为空。
    pub fn restore(&self) -> Vec<u8> {
        let letter = |on: bool| if on { 'h' } else { 'l' };
        self.set.iter().flat_map(|(mode, on)| format!("\x1b[?{mode}{}", letter(*on)).into_bytes()).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remembers_modes_split_anywhere() {
        let output = "\x1b[?1049h\x1b[?1000;1006h前面\x1b[31m\x1b[?2004h\x1b[?25l\x1b[?2031h\x1b[?25h\x1b[?25l\x1b[?1000lx\x1b[2J";
        for cut in 0..output.len() {
            let mut modes = Modes::default();
            modes.read(&output.as_bytes()[..cut]);
            modes.read(&output.as_bytes()[cut..]);
            let expected = b"\x1b[?25l\x1b[?1000l\x1b[?1006h\x1b[?1049h\x1b[?2004h\x1b[?2031h";
            assert_eq!(modes.restore(), expected, "从 {cut} 处拆开");
        }
    }

    #[test]
    fn ignores_other_sequences_and_resets() {
        let mut modes = Modes::default();
        modes.read(b"\x1b[?h\x1b[?996n\x1b[4h\x1b]0;?25h\x07\x1b[?99999h");
        assert!(modes.restore().is_empty());
        modes.read(b"\x1b[?7h\x1bc");
        assert!(modes.restore().is_empty());
    }
}
