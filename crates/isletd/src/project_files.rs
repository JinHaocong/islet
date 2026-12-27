//! 新建会话时按需列出项目里的文件。只返回相对路径和大小，正文由 Claude 在提交后读取。

use std::collections::{BTreeSet, VecDeque};
use std::fs::{self, File};
use std::os::unix::fs::OpenOptionsExt;
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use islet_core::protocol::{ProjectFile, Reply};
use islet_core::wire;

const RESULTS: usize = 60;
const ENTRIES: usize = 32_000;
const DEPTH: usize = 24;
const MAX_FILES: usize = 8;

/// 绝对路径只由所选目录提供。拒绝根目录及本身是链接的目录。
fn root(folder: &Path) -> Option<PathBuf> {
    if !folder.is_absolute() || !folder.symlink_metadata().ok()?.is_dir() {
        return None;
    }
    let resolved = folder.canonicalize().ok()?;
    resolved.parent()?;
    Some(resolved)
}

/// Claude 的 @"…" 语法会截去 # 后的行号及末尾空白，可能因此读取另一个文件。
fn allowed(name: &str, directory: bool) -> bool {
    if name.is_empty()
        || name.starts_with('.')
        || name.contains(['"', '\\', '#', '\u{2028}', '\u{2029}'])
        || (!directory && name.ends_with(char::is_whitespace))
        || name.chars().any(char::is_control)
    {
        return false;
    }
    const SKIP_DIRS: &[&str] = &[
        "node_modules",
        "vendor",
        "venv",
        "__pycache__",
        "target",
        "dist",
        "build",
        "out",
        "coverage",
        "deriveddata",
        "pods",
        "secrets",
        "credentials",
    ];
    const SKIP_SUFFIXES: &[&str] = &[
        "key",
        "pem",
        "p12",
        "pfx",
        "jks",
        "keystore",
        "der",
        "env",
        "kdbx",
        "mobileprovision",
        "pyc",
        "dylib",
        "o",
        "a",
        "so",
        "exe",
        "class",
        "zip",
        "tar",
        "gz",
        "dmg",
        "ipa",
    ];
    let lower = name.to_ascii_lowercase();
    if directory {
        return !SKIP_DIRS.contains(&lower.as_str());
    }
    let prefix = lower.split('.').next().unwrap_or_default();
    if matches!(
        prefix,
        "id_rsa" | "id_dsa" | "id_ecdsa" | "id_ed25519" | "credentials" | "secrets" | "secret" | "passwords"
    ) || matches!(lower.as_str(), "auth.json" | "service-account.json" | "service_account.json")
    {
        return false;
    }
    !lower.rsplit_once('.').is_some_and(|(_, ext)| SKIP_SUFFIXES.contains(&ext))
}

fn score(path: &str, query: &str) -> Option<u8> {
    if query.is_empty() {
        return Some(0);
    }
    let lower = path.to_lowercase();
    let name = lower.rsplit('/').next()?;
    if name == query || lower == query {
        Some(0)
    } else if name.starts_with(query) {
        Some(1)
    } else if name.contains(query) {
        Some(2)
    } else {
        lower.contains(query).then_some(3)
    }
}

/// 广度优先，保留最匹配的少量结果；输入变化会关闭原通道，让上一轮查询提前结束。
pub fn search(folder: &Path, query: &str, client: &UnixStream) -> Reply {
    let Some(root) = root(folder) else { return Reply::Failed { reason: "folder".into() } };
    if query.len() > 4096 {
        return Reply::ProjectFiles { files: vec![], limited: false };
    }
    let query = query.trim().trim_start_matches("./").to_lowercase();
    let mut dirs = VecDeque::from([(PathBuf::new(), 0usize)]);
    let mut best = BTreeSet::new();
    let mut limited = false;
    let mut seen = 0usize;
    let start = Instant::now();
    let stopped = || wire::is_closed(client) || start.elapsed() > Duration::from_millis(1200);
    'walk: while let Some((relative, depth)) = dirs.pop_front() {
        if stopped() {
            limited = true;
            break;
        }
        let dir = root.join(&relative);
        if !dir.canonicalize().is_ok_and(|resolved| resolved == dir) {
            continue;
        }
        let Ok(entries) = fs::read_dir(dir) else {
            if depth == 0 {
                return Reply::Failed { reason: "folder".into() };
            }
            limited = true;
            continue;
        };
        for item in entries.flatten() {
            seen += 1;
            if seen > ENTRIES || (seen.is_multiple_of(64) && stopped()) {
                limited = true;
                break 'walk;
            }
            let Ok(name) = item.file_name().into_string() else { continue };
            let Ok(kind) = item.file_type() else { continue };
            if !allowed(&name, kind.is_dir()) {
                continue;
            }
            let child = relative.join(&name);
            if kind.is_dir() {
                if depth + 1 < DEPTH {
                    dirs.push_back((child, depth + 1));
                } else {
                    limited = true;
                }
            } else if kind.is_file() {
                let Some(path) = child.to_str() else { continue };
                let Some(rank) = score(path, &query) else { continue };
                best.insert((rank, depth, child));
                if best.len() > RESULTS {
                    best.pop_last();
                    limited = true;
                }
            }
        }
    }
    let files = best
        .into_iter()
        .filter_map(|(_, _, relative)| {
            let metadata = root.join(&relative).symlink_metadata().ok()?;
            if !metadata.is_file() {
                return None;
            }
            Some(ProjectFile { path: relative.into_os_string().into_string().ok()?, size: metadata.len() })
        })
        .collect();
    Reply::ProjectFiles { files, limited }
}

fn valid_path(path: &str) -> bool {
    let mut parts = path.split('/').peekable();
    let mut depth = 0;
    while let Some(part) = parts.next() {
        depth += 1;
        if depth > DEPTH || !allowed(part, parts.peek().is_some()) {
            return false;
        }
    }
    true
}

/// 查验、访达定位与发送共用相同的路径规则。只取文件描述符的元数据，不读内容。
fn checked_size(root: &Path, path: &str) -> Option<u64> {
    if !valid_path(path) {
        return None;
    }
    let full = root.join(path);
    if !full.symlink_metadata().ok()?.is_file() {
        return None;
    }
    // macOS 的 O_NOFOLLOW_ANY 同时拒绝中间目录和末尾文件被换成链接。
    let file =
        File::options().read(true).custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK).open(full).ok()?;
    let info = file.metadata().ok()?;
    info.is_file().then_some(info.len())
}

pub fn check(folder: &Path, paths: &[String]) -> Reply {
    if paths.len() > MAX_FILES {
        return Reply::Failed { reason: "reference".into() };
    }
    let Some(root) = root(folder) else { return Reply::Failed { reason: "folder".into() } };
    let mut seen = BTreeSet::new();
    let files = paths
        .iter()
        .filter(|path| seen.insert(*path))
        .filter_map(|path| Some(ProjectFile { path: path.clone(), size: checked_size(&root, path)? }))
        .collect();
    Reply::FileStatus { files }
}

pub fn reveal(folder: &Path, path: &str) -> Reply {
    let Some(root) = root(folder) else { return Reply::Failed { reason: "folder".into() } };
    if checked_size(&root, path).is_none() {
        return Reply::Failed { reason: "reference".into() };
    }
    crate::finder::reveal(&root.join(path))
        .map_or_else(|_| Reply::Failed { reason: "file".into() }, |()| Reply::Done)
}

/// 搜索后目录可能被替换。提交前从项目根校验每一层，文件缺失时整个任务仍留在输入区。
pub fn prepare(folder: &Path, files: &[String], prompt: &str) -> Result<String, &'static str> {
    if files.is_empty() {
        return Ok(prompt.into());
    }
    if files.len() > MAX_FILES {
        return Err("reference");
    }
    let root = root(folder).ok_or("folder")?;
    let mut text = prompt.to_owned();
    let mut added = BTreeSet::new();
    for path in files {
        if !added.insert(path) {
            continue;
        }
        checked_size(&root, path).ok_or("reference")?;
        text.push_str(&format!("\n@\"./{path}\""));
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_relative_paths_only() {
        assert!(valid_path("src/中文 空格/ab.tsx"));
        for path in [
            "",
            "~/../x",
            "a//x",
            "a/./x",
            "a/../x",
            "a/",
            "/etc/x",
            "a\nfile",
            "\"abc",
            "a\\b",
            "folder#part/a",
            "a.txt#L1",
            "a.txt ",
            "a.txt\u{2028}@other",
            "a/.git/HEAD",
            "node_modules/lib/index.ts",
            "a/key.PEM",
            "a/credentials.json",
            "docs/.env.local",
        ] {
            assert!(!valid_path(path), "{path}");
        }
        assert!(!valid_path(&format!("{}file.ts", "dir/".repeat(DEPTH))));
    }
    #[test]
    fn exact_filename_beats_prefix_and_directory_match() {
        assert_eq!(score("SRC/Posts.ts", "posts.ts"), Some(0));
        assert_eq!(score("SRC/Posts.ts", "posts"), Some(1));
        assert_eq!(score("SRC/Posts.ts", "ost"), Some(2));
        assert_eq!(score("posts/other.ts", "posts"), Some(3));
        assert_eq!(score("posts/other.ts", "any"), None);
    }
}
