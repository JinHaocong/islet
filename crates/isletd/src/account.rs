//! Islet 里的 Claude 登录。Mac 上原来的登录不受影响。

use std::fs;
use std::io;
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use islet_core::claude;
use islet_core::protocol::{AuthState, Reply};
use islet_core::wire;

use crate::finder;
use crate::state::State;
use crate::watch;

/// 登录页开着没处理时，过这么久就放弃，之后可以重新登录。
const LONGEST: Duration = Duration::from_secs(15 * 60);
const STEP: Duration = Duration::from_millis(100);

/// 只在内存保留认证结论。记录消失时立即失效，启动和完成登录时强制复核。
#[derive(Default)]
pub struct Verification(Mutex<Option<Verified>>);
struct Verified {
    account: String,
    checked: Instant,
    result: AuthState,
}

pub fn status(state: &State, fresh: bool) -> AuthState {
    let mut cached = state.verification.0.lock().unwrap_or_else(PoisonError::into_inner);
    let Some(account) = claude::saved_account(&state.paths) else {
        *cached = None;
        return AuthState::SignedOut;
    };
    if !fresh
        && let Some(previous) = cached.as_ref()
        && previous.account == account
        && previous.checked.elapsed() < Duration::from_secs(60)
    {
        return previous.result;
    }
    // 假账号由测试驱动写入临时目录，不得对系统钥匙串发起验证。
    let result = if cfg!(debug_assertions)
        && (std::env::var_os("ISLET_TEST_LOGIN").is_some() || std::env::var_os("ISLET_TEST_API").is_some())
    {
        AuthState::SignedIn
    } else {
        crate::checks::auth_status(&state.paths).unwrap_or(AuthState::Unverified)
    };
    if claude::saved_account(&state.paths).as_ref() != Some(&account) {
        *cached = None;
        return AuthState::Unverified;
    }
    *cached = Some(Verified { account, checked: Instant::now(), result });
    result
}

pub fn authorized(state: &State) -> bool {
    (cfg!(debug_assertions) && std::env::var_os("ISLET_TEST_API").is_some())
        || status(state, true) == AuthState::SignedIn
}

/// 用 Claude 自带的命令退出，它知道凭证保存在哪里。
pub fn sign_out(state: &State) -> Reply {
    let finished = state.checks.run_claude(&state.paths, &["auth", "logout"]);
    if finished.is_ok() && !claude::signed_in(&state.paths) { Reply::Done } else { failed("sign-out") }
}

fn failed(reason: &str) -> Reply {
    Reply::Failed { reason: reason.into() }
}

/// 同一时间只有一次登录，在几处点了登录时一起等它。
#[derive(Default)]
pub struct SignIn(Mutex<Option<Arc<Attempt>>>);

struct Attempt {
    /// Claude 登录程序的进程编号，用来认出是谁要打开网页。
    pid: i32,
    progress: Mutex<Progress>,
    changed: Condvar,
}

#[derive(Clone, PartialEq)]
enum Progress {
    Starting,
    Page(String),
    Finished { signed_in: bool },
}

impl Attempt {
    fn progress(&self) -> MutexGuard<'_, Progress> {
        self.progress.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn set(&self, progress: Progress) {
        *self.progress() = progress;
        self.changed.notify_all();
    }

    /// 等到与 `seen` 不同。等的人已经离开时返回 `None`。
    fn next(&self, seen: &Progress, stream: &UnixStream) -> Option<Progress> {
        while !wire::is_closed(stream) {
            let waited = self.changed.wait_timeout_while(self.progress(), 5 * STEP, |now| now == seen);
            let progress = waited.unwrap_or_else(PoisonError::into_inner).0;
            if *progress != *seen {
                return Some(progress.clone());
            }
        }
        None
    }

    /// 登录网页完成后，Claude 会自己保存凭证并退出。
    fn wait(&self, child: &mut Child) -> io::Result<()> {
        let began = Instant::now();
        loop {
            if let Some(code) = child.try_wait()? {
                return if code.success() {
                    Ok(())
                } else {
                    Err(io::Error::other("登录程序未成功退出"))
                };
            }
            if began.elapsed() > LONGEST {
                child.kill()?;
                child.wait()?;
                return Err(io::ErrorKind::TimedOut.into());
            }
            thread::sleep(STEP);
        }
    }
}

impl SignIn {
    /// 加入正在进行的登录，没有时开始一次。
    fn join(&self, state: &Arc<State>) -> io::Result<Arc<Attempt>> {
        let mut current = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(attempt) = &*current
            && !matches!(*attempt.progress(), Progress::Finished { .. })
        {
            return Ok(Arc::clone(attempt));
        }
        let mut command = Command::new(&state.launcher);
        command.args(["auth", "login"]).current_dir("/");
        command.env("HOME", &state.paths.home).env("ISLET_HOME", &state.paths.root);
        let mut child = command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()?;
        let pid = child.id().cast_signed();
        let _ = fs::write(record(state), serde_json::to_string(&(pid, watch::began(pid)))?);
        let attempt =
            Arc::new(Attempt { pid, progress: Mutex::new(Progress::Starting), changed: Condvar::new() });
        *current = Some(Arc::clone(&attempt));
        let (waiting, state) = (Arc::clone(&attempt), Arc::clone(state));
        thread::spawn(move || {
            let completed = waiting.wait(&mut child).is_ok();
            let _ = fs::remove_file(record(&state));
            waiting.set(Progress::Finished {
                signed_in: completed && status(&state, true) == AuthState::SignedIn,
            });
            state.changes.notify();
        });
        Ok(attempt)
    }

    /// 是登录程序要打开网页时，交给等待登录的界面，返回 `true`。
    fn page(&self, pid: Option<i32>, url: &str) -> bool {
        let current = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        match &*current {
            Some(attempt) if Some(attempt.pid) == pid => {
                attempt.set(Progress::Page(url.into()));
                true
            }
            _ => false,
        }
    }
}

fn record(state: &State) -> PathBuf {
    state.paths.run().join("sign-in.json")
}

/// 后台退出时，正在等登录结果的程序不会跟着退出，下次启动时由这里结束它。
pub fn end_leftover(state: &State) {
    let saved = fs::read(record(state)).ok();
    let saved = saved.and_then(|text| serde_json::from_slice::<(i32, Option<u64>)>(&text).ok());
    if let Some((pid, Some(began))) = saved
        && watch::began(pid) == Some(began)
    {
        // SAFETY: 编号和启动时间都对得上，是自己启动的那一个。
        unsafe { libc::kill(pid, libc::SIGTERM) };
    }
    let _ = fs::remove_file(record(state));
}

/// 一直等到登录有结果。对方断开只是不再等，登录页仍然可以继续完成。
pub fn sign_in(stream: &UnixStream, state: &Arc<State>, open: bool) {
    let send = |reply: Reply| wire::send(stream, &reply);
    let Ok(attempt) = state.sign_in.join(state) else {
        let _ = send(failed("sign-in"));
        return;
    };
    let mut seen = Progress::Starting;
    while let Some(progress) = attempt.next(&seen, stream) {
        let sent = match &progress {
            Progress::Page(url) if open && finder::open_page(url).is_err() => {
                return drop(send(failed("browser")));
            }
            Progress::Page(url) => send(Reply::SignInPage { url: url.clone() }),
            Progress::Finished { signed_in } => {
                return drop(send(if *signed_in { Reply::Done } else { failed("sign-in") }));
            }
            Progress::Starting => Ok(()),
        };
        if sent.is_err() {
            return;
        }
        seen = progress;
    }
}

/// Claude 要打开网页。登录页交给等待登录的界面，其余直接在 Islet 里打开。
pub fn open_page(state: &State, session: &str, url: &str) -> Reply {
    if !finder::is_web(url) {
        return failed("url");
    }
    if state.sign_in.page(state.sessions.pid(session), url) || finder::open_page(url).is_ok() {
        Reply::Done
    } else {
        failed("browser")
    }
}
