//! 在 Islet 里新建、接着用和结束会话。

use std::os::unix::net::UnixStream;
use std::path::Path;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use islet_core::claude::is_chat_id;
use islet_core::config::PermissionMode;
use islet_core::protocol::{ChatInfo, Reply};
use islet_core::wire;

use crate::history::History;
use crate::server::random_id;
use crate::state::State;
use crate::terminals::{self, Launch};
use crate::{account, chats, egress, user_shell};

fn failed(reason: &str) -> Reply {
    Reply::Failed { reason: reason.into() }
}

/// 事先定好聊天编号，这样页面不用等 Claude 启动就知道地址。
pub fn new_chat(state: &Arc<State>, folder: &Path, mode: PermissionMode, prompt: &str) -> Reply {
    let Ok(chat) = random_id().map(|id| chat_id(&id)) else { return failed("random") };
    match start_chat(state, &chat, folder, mode, prompt) {
        Ok(()) => Reply::ChatOpened { chat },
        Err(reason) => failed(reason),
    }
}

pub fn start_chat(
    state: &Arc<State>,
    chat: &str,
    folder: &Path,
    mode: PermissionMode,
    prompt: &str,
) -> Result<(), &'static str> {
    let mut args = vec!["--session-id".to_owned(), chat.to_owned()];
    // 不写明时，Claude Code 会用自己的默认值（现在是自动模式）。
    args.extend(["--permission-mode".to_owned(), mode.name().to_owned()]);
    if !prompt.trim().is_empty() {
        // `--` 之后的都是内容，以减号开头的话也不会当成参数。
        args.extend(["--".to_owned(), prompt.trim().to_owned()]);
    }
    start(state, Launch { chat, folder, mode: mode.name(), args: &args })
}

/// 回到原来的文件夹，用上次的权限接着聊。
pub fn open_chat(state: &Arc<State>, chat: &str) -> Reply {
    if state.terminals.of_chat(chat).is_some() {
        return Reply::Done;
    }
    if state.sessions.is_moving(chat) {
        return failed("still-in-use");
    }
    let Some(found) = history(state, chat) else { return failed("chat") };
    if !found.cwd.is_dir() {
        return failed("folder");
    }
    let Some(surroundings) = environment(state) else { return failed("environment") };
    resume(state, found, surroundings)
}

fn history(state: &State, chat: &str) -> Option<ChatInfo> {
    History::find(&state.paths.shared_claude().join("projects"), chat)
}

/// CLI 可能先画完第一条回复再落盘。只等一小段时间，不能为产生历史记录先结束原会话。
fn history_for_handover(state: &State, chat: &str, client: &UnixStream) -> Option<ChatInfo> {
    let projects = state.paths.shared_claude().join("projects");
    let began = Instant::now();
    while !wire::is_closed(client) {
        if let Some(found) = History::for_handover(&projects, chat) {
            return Some(found);
        }
        if began.elapsed() >= Duration::from_millis(1500) {
            break;
        }
        thread::sleep(Duration::from_millis(100));
    }
    None
}

fn environment(state: &State) -> Option<user_shell::Surroundings> {
    user_shell::surroundings(&user_shell::login_shell(), &state.paths.home)
}

fn resume(state: &Arc<State>, found: ChatInfo, surroundings: user_shell::Surroundings) -> Reply {
    // 历史权限为空或不认识时，绝不沿用当前新建会话的高权限偏好。
    let mode = found.mode.as_deref().unwrap_or(PermissionMode::Default.name());
    let args = ["--resume", &found.chat, "--permission-mode", mode].map(str::to_owned);
    let launch = Launch { chat: &found.chat, folder: &found.cwd, mode, args: &args };
    if terminals::start(state, launch, surroundings).is_err() { failed("launch") } else { Reply::Done }
}

/// 预检不依赖界面显示的上一次结果。确认同一会话仍可交接后才结束原端，并直接打开本地终端。
pub fn take(state: &Arc<State>, chat: &str, expected: Option<&str>, client: &UnixStream) -> Reply {
    if !is_chat_id(chat) {
        return failed("chat");
    }
    let Some(transfer) = state.sessions.reserve(chat, expected) else { return failed("still-in-use") };
    let target = state.proxy_subscription();
    let config = state.config();
    if !config.setup_done {
        return failed("check");
    }
    if !egress::usable(&target, client) || wire::is_closed(client) {
        return failed("offline");
    }
    // 交接过程中不能把已验证的版本替换为另一个可执行文件。
    let Ok(_version) = state.changing_claude.try_lock() else { return failed("check") };
    if !account::authorized(state) {
        return failed("sign-in");
    }
    if !state.checks.test_launch(&state.paths).is_ok_and(|problems| problems.is_empty()) {
        return failed("check");
    }
    let Some(surroundings) = environment(state) else { return failed("environment") };
    if !egress::usable(&target, client) {
        return failed("offline");
    }
    let Some(found) = history_for_handover(state, chat, client) else { return failed("chat") };
    if !found.cwd.is_absolute() || !found.cwd.is_dir() {
        return failed("folder");
    }
    let current = state.config();
    if target.has_changed().unwrap_or(true) || current.proxy != config.proxy || wire::is_closed(client) {
        return failed("offline");
    }
    if !current.setup_done
        || current.timezone != config.timezone
        || current.language != config.language
        || current.host_alias != config.host_alias
        || current.hide != config.hide
        || current.commands != config.commands
    {
        return failed("check");
    }
    if !chats::hand_over(&state.sessions, &transfer.id, chat) {
        return failed("still-in-use");
    }
    if !matches!(resume(state, found, surroundings), Reply::Done) {
        return failed("launch");
    }
    if state.terminals.of_chat(chat).is_some_and(|terminal| terminal.wait_for_start(state, chat)) {
        Reply::Done
    } else {
        failed("launch")
    }
}

pub fn end_chat(state: &State, chat: &str) -> Reply {
    if state.terminals.of_chat(chat).is_none_or(|terminal| terminal.end()) {
        Reply::Done
    } else {
        failed("still-in-use")
    }
}

fn start(state: &Arc<State>, launch: Launch) -> Result<(), &'static str> {
    // 文件夹被移走时不自动新建，由用户重新选择。
    if !launch.folder.is_dir() {
        return Err("folder");
    }
    let surroundings = environment(state).ok_or("environment")?;
    terminals::start(state, launch, surroundings).map_err(|error| {
        eprintln!("会话没有启动：{error}");
        "launch"
    })
}

/// 把 32 位十六进制写成聊天编号的格式，并标明是随机生成的。
pub fn chat_id(random: &str) -> String {
    let variant = match random.as_bytes()[16] {
        digit @ b'8'..=b'9' | digit @ b'a'..=b'b' => char::from(digit),
        digit => ['8', '9', 'a', 'b'][usize::from(digit) % 4],
    };
    let parts = [&random[..8], &random[8..12], &random[13..16], &random[17..20], &random[20..]];
    format!("{}-{}-4{}-{variant}{}-{}", parts[0], parts[1], parts[2], parts[3], parts[4])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn makes_valid_chat_ids() {
        let id = chat_id("0123456789abcdef0123456789abcdef");
        assert_eq!(id, "01234567-89ab-4def-8123-456789abcdef");
        assert!(is_chat_id(&id) && is_chat_id(&chat_id(&random_id().unwrap())));
    }
}
