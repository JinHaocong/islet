//! 新建请求的回执。每个请求只允许一次启动，调用方断线也不改变这个约定。
//! 只保存随机编号和结果，不保存目录、输入、附件或权限。

use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::Path;
use std::sync::Arc;

use islet_core::claude::is_chat_id;
use islet_core::config::PermissionMode;
use islet_core::protocol::{Image, ReceiptState, Reply};

use crate::history::History;
use crate::server::random_id;
use crate::state::State;
use crate::{attachments, open, project_files};

enum Record {
    First(File),
    Pending,
    Opened(String),
    Absent,
    Unknown,
}

fn valid(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// 创建和加锁在同一次 open 中完成，锁只覆盖本次请求，进程意外退出也会自动释放。
fn claim(state: &State, id: &str) -> io::Result<Record> {
    let dir = state.paths.root.join("receipts");
    match fs::DirBuilder::new().mode(0o700).create(&dir) {
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
            if !dir.symlink_metadata()?.is_dir() {
                return Err(io::ErrorKind::InvalidInput.into());
            }
        }
        other => other?,
    }
    let path = dir.join(id);
    let flags = libc::O_NOFOLLOW | libc::O_NONBLOCK;
    match File::options()
        .write(true)
        .mode(0o600)
        .create_new(true)
        .custom_flags(flags | libc::O_EXLOCK)
        .open(&path)
    {
        Ok(file) => return Ok(Record::First(file)),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
        Err(error) => return Err(error),
    }
    let file = match File::options().read(true).custom_flags(flags | libc::O_SHLOCK).open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::WouldBlock => return Ok(Record::Pending),
        Err(error) => return Err(error),
    };
    let mut text = String::new();
    file.take(64).read_to_string(&mut text)?;
    if text == "absent" {
        return Ok(Record::Absent);
    }
    let (chat, result) = text.split_once('\n').unwrap_or((&text, ""));
    if !is_chat_id(chat) {
        return Ok(Record::Unknown);
    }
    match result {
        "absent" => Ok(Record::Absent),
        "opened" => Ok(Record::Opened(chat.into())),
        // 后台可能刚好在启动之后、落盘之前退出。没有找到证据不能据此推断没有启动。
        _ if state.terminals.of_chat(chat).is_some()
            || state.sessions.list().iter().any(|s| s.chat.as_deref() == Some(chat))
            || History::find(&state.paths.shared_claude().join("projects"), chat).is_some() =>
        {
            Ok(Record::Opened(chat.into()))
        }
        _ => Ok(Record::Unknown),
    }
}

fn failed(reason: &str) -> Reply {
    Reply::Failed { reason: reason.into() }
}

fn save(mut file: &File, data: &str) -> io::Result<()> {
    file.write_all(data.as_bytes())?;
    file.sync_all()
}

pub fn start(
    state: &Arc<State>,
    id: &str,
    folder: &Path,
    mode: PermissionMode,
    prompt: &str,
    images: &[Image],
    files: &[String],
) -> Reply {
    if !valid(id) {
        return failed("request");
    }
    let file = match claim(state, id) {
        Ok(Record::First(file)) => file,
        Ok(Record::Opened(chat)) => return Reply::ChatOpened { chat },
        Ok(Record::Pending) => return failed("pending"),
        Ok(Record::Absent) => return failed("cancelled"),
        _ => return failed("unknown"),
    };
    let Ok(chat) = random_id().map(|id| open::chat_id(&id)) else {
        let _ = save(&file, "absent");
        return failed("random");
    };
    // 先记下将要启动的编号，之后只追加结果，崩溃时保留可核对的证据。
    if save(&file, &chat).is_err() {
        return failed("save");
    }
    let launched = project_files::prepare(folder, files, prompt)
        .and_then(|text| attachments::prepare(&state.paths, &chat, images, &text))
        .and_then(|text| {
            open::start_chat(state, &chat, folder, mode, &text).inspect_err(|_| {
                if !images.is_empty() {
                    attachments::clear(&state.paths, &chat);
                }
            })
        });
    match launched {
        Ok(()) => {
            let _ = save(&file, "\nopened");
            Reply::ChatOpened { chat }
        }
        Err(reason) => {
            let _ = save(&file, "\nabsent");
            failed(reason)
        }
    }
}

pub fn check(state: &State, id: &str) -> Reply {
    if !valid(id) {
        return failed("request");
    }
    let (state, chat) = match claim(state, id) {
        Ok(Record::Opened(chat)) => (ReceiptState::Opened, Some(chat)),
        Ok(Record::Pending) => (ReceiptState::Pending, None),
        Ok(Record::Absent) => (ReceiptState::Absent, None),
        // 核对早于启动请求到达时占住编号，防止对方收到“未创建”重试后旧请求才执行。
        Ok(Record::First(file)) if save(&file, "absent").is_ok() => (ReceiptState::Absent, None),
        _ => (ReceiptState::Unknown, None),
    };
    Reply::ChatReceipt { state, chat }
}
