//! 最近的聊天：标题、所在文件夹和时间。直接读 `~/.claude/projects`，不保存副本。

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use islet_core::claude::is_chat_id;
use islet_core::protocol::ChatInfo;
use serde::Deserialize;

#[path = "history_preview.rs"]
mod history_preview;
pub use history_preview::{preview, reuse};

const LIMIT: usize = 50;
/// 标题和权限在文件末尾反复出现，一般读这么多就够；最后几条内容特别长时再多读一些。
const PART: u64 = 64 * 1024;
const LARGE_PART: u64 = 4 * 1024 * 1024;
const LONGEST_TITLE: usize = 60;

/// 文件没有变化时沿用上次的结果，避免反复读取。
#[derive(Default)]
pub struct History(Mutex<HashMap<PathBuf, (Version, Option<ChatInfo>)>>);

#[derive(Clone, Copy, PartialEq)]
struct Version {
    updated: u64,
    size: u64,
}

/// 聊天文件每行一条记录，只取需要的几项。
#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Line {
    custom_title: Option<String>,
    ai_title: Option<String>,
    last_prompt: Option<String>,
    cwd: Option<PathBuf>,
    permission_mode: Option<String>,
    #[serde(rename = "type")]
    kind: Option<String>,
    session_id: Option<String>,
    uuid: Option<String>,
    is_sidechain: bool,
    is_meta: bool,
    is_compact_summary: bool,
    tool_use_result: Option<serde::de::IgnoredAny>,
    message: Option<Message>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Message {
    role: Option<String>,
}

impl Line {
    fn prompt(&self, chat: &str) -> bool {
        self.kind.as_deref() == Some("user")
            && self.message.as_ref().and_then(|message| message.role.as_deref()) == Some("user")
            && self.session_id.as_deref() == Some(chat)
            && self.uuid.as_deref().is_some_and(is_chat_id)
            && !self.is_sidechain
            && !self.is_meta
            && !self.is_compact_summary
            && self.tool_use_result.is_none()
    }
}

impl History {
    /// 按最近使用排列。
    pub fn recent(&self, projects: &Path) -> Vec<ChatInfo> {
        let mut files = chat_files(projects);
        files.sort_by_key(|(_, version)| std::cmp::Reverse(version.updated));
        let mut known = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let mut next = HashMap::new();
        let mut chats = Vec::new();
        for (file, version) in files {
            if chats.len() == LIMIT {
                break;
            }
            let chat = match known.remove(&file) {
                Some((seen, chat)) if seen == version => chat,
                _ => read(&file, version, false).ok().flatten(),
            };
            chats.extend(chat.clone());
            next.insert(file, (version, chat));
        }
        *known = next;
        chats
    }

    /// 按编号找一个聊天，不限于最近的。
    pub fn find(projects: &Path, chat: &str) -> Option<ChatInfo> {
        let (file, version) = latest_file(projects, chat)?;
        read(&file, version, false).ok().flatten()
    }

    /// 接回时标题可能还没生成，必须确认已有与该会话匹配的用户消息。
    pub fn for_handover(projects: &Path, chat: &str) -> Option<ChatInfo> {
        let (file, version) = latest_file(projects, chat)?;
        read(&file, version, true).ok().flatten()
    }
}

fn latest_file(projects: &Path, chat: &str) -> Option<(PathBuf, Version)> {
    if !is_chat_id(chat) {
        return None;
    }
    // 已有编号时只探测每个目录下的同名文件，快速切换速览不必逐一列出所有历史。
    let projects = projects.canonicalize().ok()?;
    let name = format!("{chat}.jsonl");
    fs::read_dir(projects)
        .ok()?
        .flatten()
        .filter_map(|folder| {
            if !folder.file_type().ok()?.is_dir() {
                return None;
            }
            let path = folder.path().join(&name);
            let info = path.symlink_metadata().ok()?;
            if !info.is_file() {
                return None;
            }
            Some((path, version(&info)?))
        })
        .max_by_key(|(_, version)| version.updated)
}

fn version(info: &fs::Metadata) -> Option<Version> {
    let updated = u64::try_from(info.mtime() * 1000 + info.mtime_nsec() / 1_000_000).ok()?;
    Some(Version { updated, size: info.len() })
}

/// 每个项目一个文件夹，里面的 `<聊天编号>.jsonl` 是聊天；子智能体的记录在更深一层，不算。
fn chat_files(projects: &Path) -> Vec<(PathBuf, Version)> {
    let Ok(root) = projects.canonicalize() else { return Vec::new() };
    let folders = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|folder| folder.file_type().is_ok_and(|kind| kind.is_dir()));
    let files = folders.flat_map(|folder| fs::read_dir(folder.path()).into_iter().flatten().flatten());
    files
        .filter_map(|file| {
            let path = file.path();
            let named = path.extension()? == "jsonl" && is_chat_id(path.file_stem()?.to_str()?);
            let info = file.metadata().ok().filter(|info| named && info.is_file())?;
            Some((path, version(&info)?))
        })
        .collect()
}

/// 只有共享的 projects 根允许是链接。列举后可能有文件被替换，读取时再核对实际文件。
fn open_record(path: &Path) -> io::Result<File> {
    if !path.symlink_metadata()?.is_file() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let file = File::options().read(true).custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK).open(path)?;
    if !file.metadata()?.is_file() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(file)
}

/// 没有标题的是没说过话的空聊天，返回 `None`。
fn read(path: &Path, version: Version, handover: bool) -> io::Result<Option<ChatInfo>> {
    let mut file = open_record(path)?;
    let chat = path.file_stem().and_then(|name| name.to_str()).unwrap_or_default().to_owned();
    let mut last = lines(&mut file, version.size.saturating_sub(PART), PART)?;
    let complete = title(&last).is_some()
        && last.iter().any(|line| line.permission_mode.is_some())
        && (!handover || last.iter().any(|line| line.prompt(&chat)));
    if version.size > PART && !complete {
        last = lines(&mut file, version.size.saturating_sub(LARGE_PART), LARGE_PART)?;
    }
    let first = lines(&mut file, 0, PART)?;
    if handover && !last.iter().chain(&first).any(|line| line.prompt(&chat)) {
        return Ok(None);
    }
    let cwd = first.into_iter().find_map(|line| line.cwd);
    // 最新一轮无权限字段时不能退回更早一轮的高权限。
    let mode = last
        .iter_mut()
        .rev()
        .find(|line| {
            line.prompt(&chat)
                || (line.permission_mode.is_some()
                    && !line.is_sidechain
                    && !line.is_meta
                    && line.session_id.as_ref().is_none_or(|id| id == &chat))
        })
        .and_then(|line| line.permission_mode.take())
        .filter(|mode| is_mode(mode));
    let title = title(&last).or_else(|| handover.then(String::new));
    Ok(title.zip(cwd).map(|(title, cwd)| ChatInfo { chat, title, cwd, updated: version.updated, mode }))
}

/// 只恢复明确支持的历史模式，不让未知名称变成启动参数。
fn is_mode(text: &str) -> bool {
    matches!(text, "default" | "acceptEdits" | "plan" | "bypassPermissions" | "auto" | "dontAsk")
}

/// 首尾被截断的行解析不了，直接跳过。
fn lines(file: &mut File, from: u64, limit: u64) -> io::Result<Vec<Line>> {
    file.seek(SeekFrom::Start(from))?;
    let mut bytes = Vec::new();
    file.take(limit).read_to_end(&mut bytes)?;
    Ok(bytes.split(|byte| *byte == b'\n').filter_map(|line| serde_json::from_slice(line).ok()).collect())
}

/// 用户改过的名字优先，其次是 Claude 起的，都没有时用最后一次说的话。
fn title(lines: &[Line]) -> Option<String> {
    let last = |pick: fn(&Line) -> &Option<String>| lines.iter().rev().find_map(|line| pick(line).as_deref());
    let text = last(|line| &line.custom_title)
        .or_else(|| last(|line| &line.ai_title))
        .or_else(|| last(|line| &line.last_prompt))?;
    let first = text.lines().map(str::trim).find(|line| !line.is_empty())?;
    let short: String = first.chars().take(LONGEST_TITLE).collect();
    Some(if short.len() < first.len() { format!("{short}…") } else { short })
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, SystemTime};

    use super::*;

    const A: &str = "11111111-2222-4333-8444-555555555555";
    const B: &str = "21111111-2222-4333-8444-555555555555";

    #[test]
    fn handover_waits_for_a_matching_prompt_but_needs_no_title() {
        let root = std::env::temp_dir().join(format!("islet-handover-{}", std::process::id()));
        let folder = root.join("-project");
        fs::create_dir_all(&folder).unwrap();
        let path = folder.join(format!("{A}.jsonl"));
        let prompt = |id: &str| {
            format!(
                r#"{{"cwd":"/project","type":"user","message":{{"role":"user","content":"文章"}},"uuid":"{B}","sessionId":"{id}"}}"#
            )
        };
        fs::write(&path, format!("{}\n{{\"aiTitle\":\"别的聊天\"}}\n", prompt(B))).unwrap();
        assert!(History::for_handover(&root, A).is_none());
        fs::write(&path, format!("{{\"permissionMode\":\"bypassPermissions\"}}\n{}\n", prompt(A))).unwrap();
        assert!(History::find(&root, A).is_none());
        let found = History::for_handover(&root, A).unwrap();
        assert_eq!(found.cwd, PathBuf::from("/project"));
        assert_eq!(found.mode, None, "不能从更早的会话继承高权限");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_the_shared_root_may_be_a_link() {
        use std::os::unix::fs::symlink;
        let base = std::env::temp_dir().join(format!("islet-records-{}", std::process::id()));
        let projects = base.join("projects");
        let folder = base.join("shared").join("normal");
        let other = base.join("outside");
        fs::create_dir_all(&folder).unwrap();
        fs::create_dir_all(&other).unwrap();
        symlink(base.join("shared"), &projects).unwrap();
        let record = r#"{"cwd":"/project","type":"user","message":{"role":"user","content":"问"},"aiTitle":"正常","permissionMode":"futureMode"}"#;
        fs::write(folder.join(format!("{A}.jsonl")), record).unwrap();
        let out = other.join(format!("{B}.jsonl"));
        fs::write(&out, record).unwrap();
        symlink(&out, folder.join(format!("{B}.jsonl"))).unwrap();
        symlink(&other, projects.join("linked")).unwrap();
        let history = History::default();
        let entries = history.recent(&projects);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].chat, A);
        assert_eq!(entries[0].mode, None);
        assert!(History::find(&projects, B).is_none());
        assert!(matches!(preview(&projects, B), islet_core::protocol::Reply::Failed { .. }));
        assert!(matches!(preview(&projects, A), islet_core::protocol::Reply::ChatPreview { .. }));
        fs::remove_file(folder.join(format!("{A}.jsonl"))).unwrap();
        fs::create_dir(folder.join(format!("{A}.jsonl"))).unwrap();
        assert!(history.recent(&projects).is_empty());
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn lists_recent_chats_with_their_best_title() {
        let root = std::env::temp_dir().join(format!("islet-history-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let folder = root.join("-Users-me-app");
        fs::create_dir_all(folder.join(A).join("subagents")).unwrap();
        // 每次写入都算更晚，避免同一毫秒内写的分不出先后。
        let clock = std::cell::Cell::new(SystemTime::now());
        let write = |name: &str, text: String| {
            fs::write(folder.join(name), text).unwrap();
            clock.set(clock.get() + Duration::from_secs(1));
            File::options().write(true).open(folder.join(name)).unwrap().set_modified(clock.get()).unwrap();
        };
        let cwd = r#"{"type":"user","cwd":"/Users/me/app"}"#;
        let moved = r#"{"type":"user","cwd":"/elsewhere"}"#;
        // 标题后面跟着一条很长的内容。
        let long = format!(r#"{{"type":"user","message":"{}"}}"#, "长".repeat(100_000));
        write(
            &format!("{A}.jsonl"),
            format!(
                "{cwd}\n{{\"lastPrompt\":\"最后一句\"}}\n{{\"aiTitle\":\"修复分页\"}}\n{moved}\n{long}\n"
            ),
        );
        write(&format!("{B}.jsonl"), format!("{cwd}\n"));
        write("notes.jsonl", format!("{cwd}\n{{\"aiTitle\":\"不是聊天\"}}\n"));

        let history = History::default();
        let titles = |history: &History| {
            let chats = history.recent(&root);
            chats.into_iter().map(|chat| (chat.chat, chat.title, chat.cwd)).collect::<Vec<_>>()
        };
        let expected =
            |id: &str, title: &str| (id.to_owned(), title.to_owned(), PathBuf::from("/Users/me/app"));
        assert_eq!(titles(&history), [expected(A, "修复分页")], "没说过话的不显示，文件夹以开始时为准");

        let more = format!("{cwd}\n{{\"lastPrompt\":\"\\n  {}\"}}\n", "字".repeat(80));
        write(&format!("{B}.jsonl"), more);
        assert_eq!(titles(&history)[0], expected(B, &format!("{}…", "字".repeat(60))), "有变化时重新读取");
        write(
            &format!("{A}.jsonl"),
            format!(
                "{cwd}\n{{\"permissionMode\":\"plan\"}}\n{{\"permissionMode\":\"acceptEdits\"}}\n{{\"customTitle\":\"我起的\"}}\n{{\"aiTitle\":\"自动的\"}}\n"
            ),
        );
        assert_eq!(titles(&history)[0], expected(A, "我起的"));
        assert_eq!(History::find(&root, A), history.recent(&root).into_iter().next());
        assert_eq!(History::find(&root, A).unwrap().mode.as_deref(), Some("acceptEdits"));
        assert_eq!(History::find(&root, "没有"), None);
        assert!(History::default().recent(&root.join("none")).is_empty());
        fs::remove_dir_all(root).unwrap();
    }
}
