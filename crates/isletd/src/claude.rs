//! 安装、启用和退回 Claude Code。新版本试运行通过后才启用。

use std::fs;
use std::io;
use std::path::Path;
use std::sync::PoisonError;

use islet_core::protocol::Reply;
use islet_core::versions::{self, VersionError};

use crate::downloads::Downloads;
use crate::server::random_id;
use crate::state::State;

/// 返回给界面的原因，文字由界面决定。
type Reason = &'static str;

fn reason(error: &VersionError) -> Reason {
    match error {
        VersionError::Name => "version",
        VersionError::Signature => "signature",
        VersionError::NotInstalled => "not-installed",
        VersionError::Io(_) => "save",
    }
}

fn reply(result: Result<(), Reason>, state: &State) -> Reply {
    match result {
        Ok(()) => installed(state),
        Err(reason) => Reply::Failed { reason: reason.into() },
    }
}

pub fn installed(state: &State) -> Reply {
    let versions = versions::versions(&state.paths);
    #[cfg(debug_assertions)]
    if versions.current.is_none()
        && !versions.broken
        && let Some(program) = std::env::var_os("ISLET_TEST_CLAUDE")
    {
        let mut versions = versions;
        versions.current = Some(include_str!("../../../tests/claude-version").trim().to_owned());
        // 临时 CLI 由测试入口完整验签；大量并发页面只需复核身份，实际安装仍逐页验签。
        versions.broken =
            !islet_core::signature::is_official(Path::new(&program), islet_core::signature::Depth::Quick);
        return Reply::ClaudeVersions { versions };
    }
    Reply::ClaudeVersions { versions }
}

pub fn latest(state: &State) -> Reply {
    match (Downloads { egress: &state.egress }).latest() {
        Ok(version) => Reply::LatestClaude { version },
        Err(_) => Reply::Failed { reason: "download".into() },
    }
}

/// 从官方地址下载并启用。
pub fn download(state: &State, version: &str) -> Reply {
    let downloads = Downloads { egress: &state.egress };
    let get = |place: &Path| {
        downloads.program(version, place).map_err(|error| match error.kind() {
            io::ErrorKind::InvalidData => "checksum",
            _ => "download",
        })
    };
    reply(install(state, version, get), state)
}

/// 使用本机已有的程序文件，例如应用自带的。
pub fn add(state: &State, version: &str, file: &Path) -> Reply {
    reply(install(state, version, |place| fs::copy(file, place).map(drop).map_err(|_| "file")), state)
}

pub fn roll_back(state: &State) -> Reply {
    let _changing = state.changing_claude.lock().unwrap_or_else(PoisonError::into_inner);
    reply(versions::roll_back(&state.paths).map_err(|error| reason(&error)), state)
}

fn install(
    state: &State,
    version: &str,
    get: impl FnOnce(&Path) -> Result<(), Reason>,
) -> Result<(), Reason> {
    if !versions::is_version(version) {
        return Err("version");
    }
    let _changing = state.changing_claude.lock().unwrap_or_else(PoisonError::into_inner);
    let folder = state.paths.versions();
    let id = random_id().map_err(|_| "save")?;
    fs::create_dir_all(&folder).map_err(|_| "save")?;
    let file = folder.join(format!(".download-{id}"));
    // 全部通过才放进版本目录，重装失败时不影响正在用的那一份。
    let result = get(&file)
        .and_then(|()| versions::accept(&file).map_err(|error| reason(&error)))
        .and_then(|()| try_out(state, version, &file))
        .and_then(|()| versions::install(&state.paths, version, &file).map_err(|error| reason(&error)))
        .and_then(|()| versions::activate(&state.paths, version).map_err(|error| reason(&error)));
    let _ = fs::remove_file(file);
    result
}

/// 在受限区里运行新版本，确认限制有效、程序能启动，而且版本号没错。
fn try_out(state: &State, version: &str, program: &Path) -> Result<(), Reason> {
    let output = state.checks.try_program(&state.paths, program).map_err(|_| "check")?;
    if output.split_whitespace().next() == Some(version) { Ok(()) } else { Err("check") }
}
