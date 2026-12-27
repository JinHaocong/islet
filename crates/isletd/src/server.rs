//! 本机通道：只接受同一用户的连接，每个连接一个线程。

use std::fs;
use std::io::{self, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, PoisonError};
use std::thread;
use std::time::Duration;

use islet_core::config::ConfigError;
use islet_core::protocol::{ChatEvent, Env, Opening, Reply, Request};
use islet_core::{claude as setup, group, wire};

use crate::access::Peer;
use crate::account;
use crate::browser_version;
use crate::chats;
use crate::claude;
use crate::command::Link;
use crate::finder;
use crate::open;
use crate::receipts;
use crate::run::{self, Job};
use crate::sessions::CommandRules;
use crate::state::{self, State};
use crate::terminals;
use crate::updates;
use crate::watch;

const TIDY: Duration = Duration::from_secs(60);

/// 目录只有本人能进入，所以套接字创建到改权限之间也没有空档。
pub fn listen(socket: &Path) -> io::Result<UnixListener> {
    let dir = socket.parent().ok_or(io::ErrorKind::InvalidInput)?;
    fs::DirBuilder::new().recursive(true).mode(0o700).create(dir)?;
    fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
    if UnixStream::connect(socket).is_ok() {
        return Err(io::ErrorKind::AddrInUse.into());
    }
    match fs::remove_file(socket) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
        _ => {}
    }
    let listener = UnixListener::bind(socket)?;
    fs::set_permissions(socket, fs::Permissions::from_mode(0o600))?;
    Ok(listener)
}

pub fn serve(listener: &UnixListener, state: &Arc<State>) {
    // 后台还需要给启动器和命令助手留出通道，不能让等待中的界面把线程全部占满。
    let control = Arc::new(AtomicUsize::new(0));
    let helpers = Arc::new(AtomicUsize::new(0));
    for stream in listener.incoming().flatten() {
        let Some(peer) = Peer::identify(&stream, state) else {
            continue;
        };
        let counter = if peer == Peer::Browser { &control } else { &helpers };
        if counter
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |count| (count < 96).then_some(count + 1))
            .is_err()
        {
            continue;
        }
        let slot = Slot(Arc::clone(counter));
        let state = Arc::clone(state);
        let _ = thread::Builder::new().spawn(move || {
            let _slot = slot;
            handle(stream, &state, peer);
        });
    }
}
struct Slot(Arc<AtomicUsize>);
impl Drop for Slot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

fn handle(stream: UnixStream, state: &Arc<State>, peer: Peer) {
    let mut registered = None;
    let mut ticket = None;
    let mut given = false;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(20)));
    while let Ok(Some((request, fds))) = wire::receive_with_fds::<Request>(&stream) {
        let _ = stream.set_read_timeout(None);
        if !peer.allows(&request, state) || (!fds.is_empty() && !matches!(request, Request::Exec { .. })) {
            let _ = wire::send(&stream, &failed("forbidden"));
            return;
        }
        let reply = match request {
            Request::Exec { session, command, cwd, env } => {
                return run::run(stream, Job { session, command, cwd, env, fds }, &state.sessions);
            }
            Request::Watch => return updates::push(&stream, state),
            Request::PeekChat { chat } => {
                let projects = state.paths.shared_claude().join("projects");
                let preview = crate::history::preview(&projects, &chat);
                let _ = wire::send(&stream, &preview);
                return;
            }
            Request::ReusePrompt { chat, turn } => {
                let projects = state.paths.shared_claude().join("projects");
                let _ = wire::send(&stream, &crate::history::reuse(&projects, &chat, &turn));
                return;
            }
            Request::ProjectFiles { folder, query } => {
                let result = crate::project_files::search(&folder, &query, &stream);
                let _ = wire::send(&stream, &result);
                return;
            }
            Request::CheckProjectFiles { folder, paths } => crate::project_files::check(&folder, &paths),
            Request::RevealProjectFile { folder, path } => crate::project_files::reveal(&folder, &path),
            Request::Attach { chat } => match state.terminals.of_chat(&chat) {
                Some(terminal) => return terminals::show(&terminal, &stream, state),
                None => failed("not-open"),
            },
            Request::SignIn { open } => return account::sign_in(&stream, state, open),
            Request::OpenPage { session, url } => account::open_page(state, &session, &url),
            Request::NewChat { folder, mode, prompt } => open::new_chat(state, &folder, mode, &prompt),
            Request::StartChat { request_id, folder, mode, prompt, images, files } => {
                receipts::start(state, &request_id, &folder, mode, &prompt, &images, &files)
            }
            Request::CheckChat { request_id } => receipts::check(state, &request_id),
            Request::OpenChat { chat } => open::open_chat(state, &chat),
            Request::EndChat { chat } => open::end_chat(state, &chat),
            Request::Open(opening) => {
                if registered.is_some() {
                    return;
                }
                let (config, id) = state.launch_config();
                let reply = open(state, &opening, config);
                if let Reply::Opened { session, .. } = &reply {
                    registered = Some(session.clone());
                    ticket = Some(id);
                }
                reply
            }
            Request::VerifyLogin => {
                if registered.is_some() && !given && account::authorized(state) {
                    Reply::Done
                } else {
                    failed("sign-in")
                }
            }
            Request::Given { session, env } => {
                if !given && registered.as_ref() == Some(&session) && state.sessions.set_given(&session, env)
                {
                    state.sessions.mark_settings(&session, &state.paths.session_settings(&session));
                    given = true;
                    Reply::Done
                } else {
                    failed("session-not-found")
                }
            }
            Request::ChatEvent { session, event } => {
                on_chat_event(state, &session, &event);
                Reply::Done
            }
            Request::Sessions => Reply::Sessions { sessions: state.sessions.list() },
            Request::Report { items } => {
                if given && ticket.take().is_some_and(|id| state.checks.record(id, items)) {
                    Reply::Done
                } else {
                    failed("stale-check")
                }
            }
            Request::LastCheck => {
                let (items, at, _) = state.checks.last();
                Reply::Checked { items, at }
            }
            Request::TestProxy => Reply::ProxyTested { usable: state.proxy_check(&stream) },
            Request::SignOut => account::sign_out(state),
            Request::Reveal { file } => {
                finder::reveal(&file).map_or_else(|_| failed("file"), |()| Reply::Done)
            }
            Request::Check => state.checks.run(&state.paths).unwrap_or_else(|_| failed("check")),
            Request::TerminalCommand => inspect_command(state),
            Request::TestLaunch => state
                .checks
                .test_launch(&state.paths)
                .map_or_else(|_| failed("check"), |problem| Reply::LaunchTested { problem }),
            Request::BrowserVersions { check } => browser_version::versions(&state.egress, check),
            Request::ClaudeVersions => claude::installed(state),
            Request::LatestClaude => claude::latest(state),
            Request::InstallClaude { version } => claude::download(state, &version),
            Request::AddClaude { version, file } => claude::add(state, &version, &file),
            Request::RollBackClaude => claude::roll_back(state),
            Request::Take { chat, session } => open::take(state, &chat, session.as_deref(), &stream),
            Request::ReadConfig => Reply::Config { config: Box::new(state.config()) },
            Request::RegenerateHostAlias { previous } => match state.regenerate_host_alias(&previous) {
                Ok(config) => Reply::Config { config: Box::new(config) },
                Err(error) => failed(reason(&error)),
            },
            Request::ChangeConfig { patch } => match state.change_config(&patch) {
                Ok(config) => {
                    apply_command(state);
                    Reply::Config { config: Box::new(config) }
                }
                Err(error) => failed(reason(&error)),
            },
        };
        // 多数请求都可能改变状态，界面会自己判断有没有变化。
        state.changes.notify();
        if wire::send(&stream, &reply).is_err() {
            return;
        }
    }
}

fn on_chat_event(state: &State, session: &str, event: &ChatEvent) {
    let pid = state.sessions.pid(session);
    if event.hook_event_name == "PermissionRequest" {
        return pid.into_iter().for_each(|pid| state.terminals.asked(pid));
    }
    chats::on_event(&state.sessions, session, event, |pid| {
        state.terminals.use_chat(pid, &event.session_id);
    });
    save_sessions(state);
}

/// 隔一会儿结束没人看的会话。
pub fn keep_tidy(state: &Arc<State>) {
    let state = Arc::clone(state);
    thread::spawn(move || {
        loop {
            thread::sleep(TIDY);
            state.terminals.tidy(&state);
        }
    });
}

fn failed(reason: &str) -> Reply {
    Reply::Failed { reason: reason.into() }
}

fn reason(error: &ConfigError) -> &'static str {
    match error {
        ConfigError::Port => "port",
        ConfigError::Timezone => "timezone",
        ConfigError::Language => "language",
        ConfigError::HostAlias => "host-alias",
        ConfigError::Format(_) => "format",
        ConfigError::Io(_) => "save",
    }
}

/// 设置有变化或后台启动时，添加或移除终端命令。
pub fn apply_command(state: &State) {
    let _changing = state.changing_command.lock().unwrap_or_else(PoisonError::into_inner);
    if let Err(error) = Link::new(&state.paths).and_then(|link| link.apply(&state.config())) {
        eprintln!("终端命令没有更新：{:?}", error.kind());
    }
}

fn inspect_command(state: &State) -> Reply {
    let _changing = state.changing_command.lock().unwrap_or_else(PoisonError::into_inner);
    match Link::new(&state.paths).and_then(|link| link.inspect(&state.config())) {
        Ok(command) => Reply::TerminalCommand { command },
        Err(_) => failed("save"),
    }
}

/// 后台意外退出后重启时，认回还在运行的会话。
pub fn restore_sessions(state: &Arc<State>) {
    let saved = fs::read(state.paths.sessions()).unwrap_or_default();
    let restored = state.sessions.restore(&saved);
    state.sessions.tidy_settings(&state.paths.run(), &saved);
    for (session, pid) in restored {
        watch_session(state, session, pid);
    }
    save_sessions(state);
}

/// 先写临时文件再替换。写不进去时只影响意外退出后的恢复。
fn save_sessions(state: &State) {
    let _saving = state.saving.lock().unwrap_or_else(PoisonError::into_inner);
    let file = state.paths.sessions();
    let temporary = file.with_extension("tmp");
    let result = state.sessions.saved().map_err(io::Error::other).and_then(|text| {
        let options =
            fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&temporary);
        options?.write_all(text.as_bytes())?;
        fs::rename(&temporary, &file)
    });
    if let Err(error) = result {
        eprintln!("会话没有保存：{:?}", error.kind());
    }
}

/// 启动器会直接变成 Claude，进程编号不变，所以盯住它就知道会话何时结束。
fn watch_session(state: &Arc<State>, id: String, pid: i32) {
    let state = Arc::clone(state);
    thread::spawn(move || {
        watch::wait_for_exit(pid);
        let closed = state.sessions.close(&id);
        for command in closed.commands {
            thread::spawn(move || group::stop(command));
        }
        // Claude 被强制结束时来不及通知，在这里补上说明。
        if let Some(farewell) = closed.farewell {
            chats::show(&farewell);
        }
        let _ = fs::remove_file(state.paths.session_settings(&id));
        save_sessions(&state);
        state.changes.notify();
    });
}

fn open(state: &Arc<State>, opening: &Opening, config: islet_core::config::Config) -> Reply {
    let Ok(session) = random_id() else { return failed("random") };
    let rules = || CommandRules {
        env: {
            let mut env = if config.commands.use_locale { setup::locale_env(&config) } else { Env::new() };
            if config.commands.hide_device {
                env.insert("HOSTNAME".into(), config.host_alias.clone());
            }
            env
        },
        hide_device: config.commands.hide_device,
        environment: Some(islet_core::protocol::SessionEnvironment {
            host_alias: Some(config.host_alias.clone()),
            commands: Some(config.commands),
            timezone: setup::locale_env(&config).remove("TZ").unwrap_or_else(|| config.timezone.clone()),
            language: config.language.clone(),
            hide: config.hide,
        }),
    };
    if let Err(place) = chats::until_free(|| state.sessions.open(&session, opening, rules())) {
        return Reply::InUse { place };
    }
    watch_session(state, session.clone(), opening.pid);
    save_sessions(state);
    let reachable = state::reachable(config.proxy);
    Reply::Opened { session, egress: state.egress.clone(), config: Box::new(config), reachable }
}

pub fn random_id() -> io::Result<String> {
    let mut bytes = [0_u8; 16];
    // SAFETY: 长度与缓冲区一致，且小于系统规定的 256 字节上限。
    if unsafe { libc::getentropy(bytes.as_mut_ptr().cast(), bytes.len()) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}
