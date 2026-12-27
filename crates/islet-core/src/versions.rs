//! Claude Code 的版本目录：`~/.islet/versions/<版本号>/claude`。
//! `current` 和 `previous` 是指向版本号的链接，启用和退回只改链接。

use std::fs;
use std::io;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::paths::Paths;
use crate::signature::{self, Depth};

const PROGRAM: &str = "claude";
const CURRENT: &str = "current";
const PREVIOUS: &str = "previous";

#[derive(Debug)]
pub enum VersionError {
    /// 不是 `数字.数字.数字`。
    Name,
    /// 不是 Anthropic 签名的官方程序，或者内容被改过。
    Signature,
    NotInstalled,
    Io(io::Error),
}

impl From<io::Error> for VersionError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct Versions {
    pub current: Option<String>,
    pub previous: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub broken: bool,
}

/// 版本号会用在路径和网址里，所以只接受这一种写法。
pub fn is_version(text: &str) -> bool {
    let parts: Vec<_> = text.split('.').collect();
    parts.len() == 3
        && parts.iter().all(|part| (1..=6).contains(&part.len()) && part.bytes().all(|b| b.is_ascii_digit()))
}

/// 启动时使用的程序。
pub fn program(paths: &Paths) -> PathBuf {
    paths.versions().join(CURRENT).join(PROGRAM)
}

pub fn versions(paths: &Paths) -> Versions {
    let current = linked(paths, CURRENT);
    let present = paths.versions().join(CURRENT).symlink_metadata().is_ok();
    let broken = present && (current.is_none() || !valid_program(&program(paths)));
    Versions { current, previous: linked(paths, PREVIOUS), broken }
}

pub fn valid_program(file: &Path) -> bool {
    file.symlink_metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        && signature::is_official(file, Depth::Full)
}

fn linked(paths: &Paths, name: &str) -> Option<String> {
    let target = fs::read_link(paths.versions().join(name)).ok()?;
    target.to_str().filter(|version| is_version(version)).map(str::to_owned)
}

/// 核对刚下载的文件，通过后设为只读、可执行，避免被其他程序顺手改掉。
pub fn accept(file: &Path) -> Result<(), VersionError> {
    if !signature::is_official(file, Depth::Full) {
        return Err(VersionError::Signature);
    }
    fs::set_permissions(file, fs::Permissions::from_mode(0o555))?;
    Ok(())
}

/// 把核对过的文件放进版本目录，但先不启用。`file` 会被移走，要和版本目录在同一个磁盘上。
pub fn install(paths: &Paths, version: &str, file: &Path) -> Result<(), VersionError> {
    if !is_version(version) {
        return Err(VersionError::Name);
    }
    if !signature::is_official(file, Depth::Quick) {
        return Err(VersionError::Signature);
    }
    let folder = paths.versions().join(version);
    fs::create_dir_all(&folder)?;
    fs::rename(file, folder.join(PROGRAM))?;
    Ok(())
}

/// 启用一个已放好的版本，原来的留作上一版。正在使用的会话不受影响。
pub fn activate(paths: &Paths, version: &str) -> Result<(), VersionError> {
    if !is_version(version) {
        return Err(VersionError::Name);
    }
    let program = paths.versions().join(version).join(PROGRAM);
    if !program.is_file() {
        return Err(VersionError::NotInstalled);
    }
    if !signature::is_official(&program, Depth::Full) {
        return Err(VersionError::Signature);
    }
    let old = linked(paths, CURRENT);
    if old.as_deref() == Some(version) {
        return Ok(());
    }
    if let Some(old) = old {
        point(paths, PREVIOUS, &old)?;
    }
    point(paths, CURRENT, version)?;
    remove_unused(paths);
    Ok(())
}

/// 退回上一版。再退一次会回到现在这一版。
pub fn roll_back(paths: &Paths) -> Result<(), VersionError> {
    let previous = linked(paths, PREVIOUS).ok_or(VersionError::NotInstalled)?;
    activate(paths, &previous)
}

/// 先建好新链接再替换，中途断电也不会缺少链接。
fn point(paths: &Paths, name: &str, version: &str) -> io::Result<()> {
    let folder = paths.versions();
    let temporary = folder.join(format!(".{name}"));
    let _ = fs::remove_file(&temporary);
    symlink(version, &temporary)?;
    fs::rename(temporary, folder.join(name))
}

/// 每个版本约 340 MB，只留当前和上一版。清理失败不影响使用。
/// 删掉正在运行的程序文件，不影响已经打开的会话。
fn remove_unused(paths: &Paths) {
    let keep = [linked(paths, CURRENT), linked(paths, PREVIOUS)];
    let Ok(entries) = fs::read_dir(paths.versions()) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let used = keep.iter().flatten().any(|version| *version == name);
        if is_version(&name) && !used {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    /// 复制一份官方程序。APFS 上的复制不占空间，本机没装时跳过。
    fn official(place: &Path) -> bool {
        let source =
            std::env::var_os("ISLET_TEST_CLAUDE").map(std::path::PathBuf::from).unwrap_or_else(|| {
                std::path::PathBuf::from(std::env::var_os("HOME").unwrap())
                    .join(".islet/versions")
                    .join(include_str!("../../../tests/claude-version").trim())
                    .join("claude")
            });
        source.exists()
            && Command::new("/bin/cp").args(["-c", "-L"]).arg(source).arg(place).status().unwrap().success()
    }

    #[test]
    fn version_names_cannot_escape_the_folder() {
        assert!(is_version("2.1.358"));
        for bad in ["", "2.1", "2.1.358.1", "../2.1", "2.1.x", "latest", "2..1", "2.1.358/..", "2.1.1234567"]
        {
            assert!(!is_version(bad), "{bad}");
        }
    }

    #[test]
    fn only_official_programs_are_installed_and_the_last_one_is_kept() {
        let home = std::env::temp_dir().join(format!("islet-versions-{}", std::process::id()));
        let _ = fs::remove_dir_all(&home);
        let paths = Paths { root: home.join(".islet"), home: home.clone() };
        fs::create_dir_all(paths.versions()).unwrap();
        let file = paths.versions().join(".download");
        fs::copy("/bin/ls", &file).unwrap();
        assert!(matches!(install(&paths, "1.0.0", &file), Err(VersionError::Signature)), "苹果签名的也不行");
        assert!(matches!(activate(&paths, "1.0.0"), Err(VersionError::NotInstalled)));
        assert!(matches!(roll_back(&paths), Err(VersionError::NotInstalled)));

        if official(&file) {
            for version in ["1.0.0", "1.0.1", "1.0.2"] {
                official(&file);
                accept(&file).unwrap();
                install(&paths, version, &file).unwrap();
                activate(&paths, version).unwrap();
            }
            let now = |current: &str, previous: &str| Versions {
                current: Some(current.into()),
                previous: Some(previous.into()),
                broken: false,
            };
            assert_eq!(versions(&paths), now("1.0.2", "1.0.1"));
            assert!(!paths.versions().join("1.0.0").exists(), "更早的已清理");
            roll_back(&paths).unwrap();
            assert_eq!(versions(&paths), now("1.0.1", "1.0.2"));
            assert!(signature::is_official(&program(&paths), Depth::Quick));

            // 改掉一个字节，完整核对要能发现。
            official(&file);
            let mut content = fs::read(&file).unwrap();
            let middle = content.len() / 2;
            content[middle] ^= 1;
            fs::remove_file(&file).unwrap();
            fs::write(&file, content).unwrap();
            assert!(matches!(accept(&file), Err(VersionError::Signature)));
        }
        fs::remove_dir_all(home).unwrap();
    }
}
