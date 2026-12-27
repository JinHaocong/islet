//! Islet 的后台服务：转发 Claude 的网络、执行命令、管理会话。

mod access;
mod account;
mod attachments;
mod browser_origin;
mod browser_version;
mod chats;
mod checks;
mod claude;
mod command;
mod downloads;
mod egress;
mod finder;
mod history;
mod modes;
mod open;
mod project_files;
mod receipts;
mod run;
mod server;
mod sessions;
mod state;
mod terminals;
mod titles;
mod updates;
mod user_shell;
mod watch;

use std::env;
use std::io;
use std::process::ExitCode;

use islet_core::paths::Paths;
use islet_core::{service, signals};

fn main() -> ExitCode {
    signals::restore_defaults();
    if env::args_os().nth(1).is_some_and(|arg| arg == "start") {
        return in_background().map_or(ExitCode::FAILURE, |()| ExitCode::SUCCESS);
    }
    match start() {
        // 已经有一个在运行，两个程序同时启动后台时会遇到，不算出错。
        Err(error) if error.kind() == io::ErrorKind::AddrInUse => ExitCode::SUCCESS,
        Err(error) => {
            // 例如设置文件写错了，重试也不会好，所以按正常退出，避免 launchd 反复重启。
            eprintln!("后台服务没有启动：{error}");
            ExitCode::SUCCESS
        }
        Ok(()) => ExitCode::SUCCESS,
    }
}

/// Islet 窗口用 `isletd start` 确认后台已经运行，与 `islet-claude` 用同一种方式启动。
fn in_background() -> io::Result<()> {
    let paths = Paths::from_env().ok_or_else(|| io::Error::other("找不到用户目录"))?;
    service::connect(&paths, &env::current_exe()?).map(drop)
}

fn start() -> io::Result<()> {
    let paths = Paths::from_env().ok_or_else(|| io::Error::other("找不到用户目录"))?;
    let listener = server::listen(&paths.socket())?;
    attachments::tidy(&paths);
    let state = state::State::start(paths)?;
    account::end_leftover(&state);
    server::restore_sessions(&state);
    server::apply_command(&state);
    server::keep_tidy(&state);
    server::serve(&listener, &state);
    Ok(())
}
