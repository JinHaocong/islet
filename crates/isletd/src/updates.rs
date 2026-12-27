//! 把界面需要的状态推送给 Islet 窗口。每次都发完整的一份，只在有变化时发送。

use std::os::unix::net::UnixStream;
use std::sync::{Condvar, Mutex, PoisonError};
use std::time::{Duration, Instant};

use islet_core::protocol::{Reply, Snapshot};
use islet_core::{claude, wire};

use crate::account;
use crate::state::{self, State};

/// 代理软件退出、在别处登录都不会通知后台，所以隔一会儿看一次。
const INTERVAL: Duration = Duration::from_secs(2);

/// 状态变化的次数。
#[derive(Default)]
pub struct Changes {
    count: Mutex<u64>,
    changed: Condvar,
}

impl Changes {
    pub fn notify(&self) {
        *self.count.lock().unwrap_or_else(PoisonError::into_inner) += 1;
        self.changed.notify_all();
    }

    fn count(&self) -> u64 {
        *self.count.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn wait(&self, seen: u64) {
        let count = self.count.lock().unwrap_or_else(PoisonError::into_inner);
        let _ = self.changed.wait_timeout_while(count, INTERVAL, |count| *count == seen);
    }
}

/// 一直推送到对方断开。
pub fn push(stream: &UnixStream, state: &State) {
    let (mut sent, mut tested) = (String::new(), None);
    while !wire::is_closed(stream) {
        let seen = state.changes.count();
        let config = state.config();
        // 会话变化很频繁，不必每次都去连一下端口。
        let online = match tested {
            Some((proxy, at, online)) if proxy == config.proxy && Instant::now() < at + INTERVAL => online,
            _ => {
                let online = state::reachable(config.proxy);
                tested = Some((config.proxy, Instant::now(), online));
                online
            }
        };
        let (checked, checked_at, check_error) = state.checks.last();
        let proxy_test = state.proxy_result(config.proxy, online);
        let auth_state = account::status(state, false);
        if config != state.config() {
            continue;
        }
        let mut sessions = state.sessions.list();
        for session in &mut sessions {
            let found = state.sessions.pid(&session.session).and_then(|pid| state.terminals.activity(pid));
            (session.activity, session.mode) = found.unzip();
        }
        let snapshot = Snapshot {
            chat_receipts: true,
            project_references: true,
            file_inspection: true,
            recent_failures: state.terminals.recent_failures(),
            config,
            online,
            check_error,
            proxy_usable: proxy_test.map(|t| t.0),
            proxy_tested_at: proxy_test.map(|t| t.1),
            auth_state,
            signed_in: auth_state == islet_core::protocol::AuthState::SignedIn,
            sessions,
            chats: state.history.recent(&state.paths.shared_claude().join("projects")),
            checked,
            checked_at,
            version: env!("CARGO_PKG_VERSION").into(),
            launcher: state.launcher.clone(),
            home: state.paths.home.clone(),
            mac_timezone: claude::mac_timezone(),
        };
        let reply = Reply::State { state: Box::new(snapshot) };
        let text = serde_json::to_string(&reply).unwrap_or_default();
        if text != sent {
            if wire::send(stream, &reply).is_err() {
                return;
            }
            sent = text;
        }
        state.changes.wait(seen);
    }
}
