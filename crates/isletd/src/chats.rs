//! 保证同一个聊天同一时间只在一处使用。

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::os::unix::fs::{FileTypeExt, MetadataExt, OpenOptionsExt};
use std::path::Path;
use std::thread;
use std::time::{Duration, Instant};

use islet_core::protocol::{ChatEvent, ONE_PLACE, Place};

use crate::sessions::{Farewell, Sessions};

/// 刚在别处退出就在这里打开时，等旧进程收尾。
const HANDOVER: Duration = Duration::from_secs(1);
/// Claude 收到通知后会保存并恢复终端，超过这段时间才强制结束。
const EXIT: Duration = Duration::from_secs(5);
const STEP: Duration = Duration::from_millis(20);

/// 被占用时稍等再试，仍然占用才返回那个位置。
pub fn until_free<T>(mut attempt: impl FnMut() -> Result<T, Place>) -> Result<T, Place> {
    let began = Instant::now();
    loop {
        match attempt() {
            Err(_) if began.elapsed() < HANDOVER => thread::sleep(STEP),
            result => return result,
        }
    }
}

/// 处理 Claude 的通知。答复之前 Claude 会等着，所以结束时写的说明排在命令行提示符前面。
pub fn on_event(sessions: &Sessions, id: &str, event: &ChatEvent, publish: impl Fn(i32)) {
    match event.hook_event_name.as_str() {
        "SessionStart" => {
            let used = until_free(|| sessions.use_chat(id, &event.session_id, event.cwd.clone(), &publish));
            if let Err(place) = used {
                // 正在运行的一边不受影响，退出的是后来的。
                let text = format!("{}，已退出。\r\n{ONE_PLACE}", place.in_use());
                let (sessions, id) = (sessions.clone(), id.to_owned());
                thread::spawn(move || end(&sessions, &id, &text, None));
            }
        }
        "SessionEnd" => {
            if let Some(farewell) = sessions.farewell(id) {
                show(&farewell);
            }
        }
        _ => {}
    }
}

/// 只结束预检前看见的那个会话，切换聊天或在别处重启过时取消。
pub fn hand_over(sessions: &Sessions, id: &str, chat: &str) -> bool {
    end(sessions, id, "正在转到 Islet。", Some(chat))
}

fn end(sessions: &Sessions, id: &str, text: &str, chat: Option<&str>) -> bool {
    let Some(pid) = sessions.say_farewell(id, text, chat) else { return false };
    for signal in [libc::SIGTERM, libc::SIGKILL] {
        // 会话还登记着，说明进程没有退出，编号不会已经给了别的程序。
        if sessions.pid(id) == Some(pid) {
            // SAFETY: 只传数值，编号来自登记的会话。
            unsafe { libc::kill(pid, signal) };
        }
        let began = Instant::now();
        while began.elapsed() < EXIT {
            if sessions.pid(id).is_none() {
                return true;
            }
            thread::sleep(STEP);
        }
    }
    false
}

/// 写不进去时不影响其他操作，例如终端窗口已经关闭。
pub fn show(farewell: &Farewell) {
    let _ = write_to_terminal(&farewell.tty, &farewell.text);
}

/// 只写本人的终端设备，不会等待，也不会让后台服务占用这个终端。
fn write_to_terminal(tty: &Path, text: &str) -> io::Result<()> {
    let info = fs::symlink_metadata(tty)?;
    // SAFETY: 只读取当前用户编号。
    let owner = unsafe { libc::geteuid() };
    if !tty.starts_with("/dev") || !info.file_type().is_char_device() || info.uid() != owner {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let mut terminal =
        OpenOptions::new().write(true).custom_flags(libc::O_NOCTTY | libc::O_NONBLOCK).open(tty)?;
    terminal.write_all(format!("\r{text}\r\n").as_bytes())
}
