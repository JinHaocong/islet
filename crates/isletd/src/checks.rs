//! 重新检查隔离，并记住最近一次的结果。

use std::env;
use std::ffi::OsStr;
use std::io::{self, Read};
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::{Mutex, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use islet_core::check::{self, Checked};
use islet_core::paths::Paths;
use islet_core::protocol::{AuthState, CHECK_NAME, Reply, TRY_LAUNCH, TRY_VAR};

use crate::sessions::now;

const TIMEOUT: Duration = Duration::from_secs(20);
/// 版本号只有一行，多出来的不读。
const LONGEST: u64 = 4096;

#[derive(Default)]
pub struct Checks {
    results: Mutex<Results>,
    running: Mutex<()>,
}

// 版本保护设置的往返切换，序号防止迟到的启动检查覆盖更新的检查。
#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub struct Ticket {
    generation: u64,
    request: u64,
}

#[derive(Default)]
struct Results {
    next: Ticket,
    published: u64,
    manual: Option<Ticket>,
    values: (Vec<Checked>, u64, bool),
}

impl Results {
    fn ticket(&mut self) -> Ticket {
        self.next.request += 1;
        self.next
    }
    fn publish(&mut self, ticket: Ticket, items: Vec<Checked>) -> bool {
        if self.manual.is_some()
            || ticket.generation != self.next.generation
            || ticket.request <= self.published
            || !check::complete(&items)
        {
            return false;
        }
        self.published = ticket.request;
        self.values = (items, now(), false);
        true
    }
}

impl Checks {
    fn results(&self) -> std::sync::MutexGuard<'_, Results> {
        self.results.lock().unwrap_or_else(PoisonError::into_inner)
    }
    pub fn ticket(&self) -> Ticket {
        self.results().ticket()
    }
    pub fn invalidate(&self) {
        let mut results = self.results();
        results.next.generation += 1;
        results.manual = None;
        results.values = Default::default();
    }
    pub fn record(&self, ticket: Ticket, items: Vec<Checked>) -> bool {
        self.results().publish(ticket, items)
    }
    pub fn last(&self) -> (Vec<Checked>, u64, bool) {
        self.results().values.clone()
    }

    /// 专用子进程经私有管道返回本次报告，不再从并发启动器共用的最后一份结果取值。
    pub fn run(&self, paths: &Paths) -> io::Result<Reply> {
        let _running = self.running.lock().unwrap_or_else(PoisonError::into_inner);
        let ticket = {
            let mut results = self.results();
            let ticket = results.ticket();
            results.manual = Some(ticket);
            results.values = Default::default();
            ticket
        };
        let report = checker(paths, None).ok().and_then(|child| {
            let items: Vec<Checked> = serde_json::from_str(&child.output).ok()?;
            (child.status.success() == check::failed(&items).is_empty()).then_some(items)
        });
        let mut results = self.results();
        if results.manual != Some(ticket) {
            return Err(io::Error::other("检查期间环境已改变"));
        }
        results.manual = None;
        if let Some(items) = report
            && results.publish(ticket, items.clone())
        {
            return Ok(Reply::Checked { items, at: results.values.1 });
        }
        results.published = ticket.request;
        results.values = (vec![], 0, true);
        Err(io::Error::other("没有得到本次检查的完整结果"))
    }

    /// 检查通过后，在同样的限制里运行 `program --version`，返回它的输出。
    pub fn try_program(&self, paths: &Paths, program: &Path) -> io::Result<String> {
        let _running = self.running.lock().unwrap_or_else(PoisonError::into_inner);
        let tried = checker(paths, Some(program.as_os_str()))?;
        if tried.status.success() { Ok(tried.output) } else { Err(io::Error::other("没有通过")) }
    }

    /// 与在终端里启动的步骤相同，最后只运行 `--version`。能启动时返回空列表。
    pub fn test_launch(&self, paths: &Paths) -> io::Result<Vec<String>> {
        let _running = self.running.lock().unwrap_or_else(PoisonError::into_inner);
        let tried = checker(paths, Some(OsStr::new(TRY_LAUNCH)))?;
        if tried.status.success() {
            return Ok(Vec::new());
        }
        let problem: Vec<String> = tried.errors.lines().map(str::to_owned).collect();
        if problem.is_empty() { Err(io::Error::other("没有说明原因")) } else { Ok(problem) }
    }
}

impl Checks {
    /// 运行一条不是对话的 Claude 命令，限制和对话时一样。
    pub fn run_claude(&self, paths: &Paths, args: &[&str]) -> io::Result<()> {
        let mut command = launcher(paths)?;
        command.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        let status = wait(&mut command.spawn()?)?;
        if status.success() { Ok(()) } else { Err(io::Error::other("没有完成")) }
    }
}

/// 通过受限启动器查询独立 Claude 的本地认证状态。只消费必要字段，原始输出不落盘、不传给 UI。
pub fn auth_status(paths: &Paths) -> io::Result<AuthState> {
    let mut command = launcher(paths)?;
    command
        .args(["auth", "status", "--json"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = command.spawn()?;
    let status = wait(&mut child)?;
    let output = read(child.stdout.take())?;
    Ok(parse_status(status.success(), &output))
}

fn parse_status(success: bool, text: &str) -> AuthState {
    let Ok(info) = serde_json::from_str::<serde_json::Value>(text) else {
        return AuthState::Unverified;
    };
    match (success, info["loggedIn"].as_bool(), info["authMethod"].as_str()) {
        (true, Some(true), Some("claude.ai")) => AuthState::SignedIn,
        (_, Some(false), _) => AuthState::Expired,
        _ => AuthState::Unverified,
    }
}

struct Tried {
    status: ExitStatus,
    output: String,
    errors: String,
}

fn launcher(paths: &Paths) -> io::Result<Command> {
    let mut command = Command::new(env::current_exe()?.with_file_name("islet-claude"));
    command.current_dir("/").env("HOME", &paths.home).env("ISLET_HOME", &paths.root);
    Ok(command)
}

fn checker(paths: &Paths, trying: Option<&OsStr>) -> io::Result<Tried> {
    let mut command = launcher(paths)?;
    command.arg0(CHECK_NAME);
    command.env_remove(TRY_VAR).envs(trying.map(|value| (TRY_VAR, value)));
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command.spawn()?;
    let status = wait(&mut child)?;
    Ok(Tried { status, output: read(child.stdout.take())?, errors: read(child.stderr.take())? })
}

/// 内容都很短，不会填满管道，所以可以等进程结束后再读。
fn read(from: Option<impl Read>) -> io::Result<String> {
    let mut text = String::new();
    if let Some(from) = from {
        from.take(LONGEST).read_to_string(&mut text)?;
    }
    Ok(text)
}

fn wait(child: &mut Child) -> io::Result<ExitStatus> {
    let began = Instant::now();
    loop {
        if let Some(status) = child.try_wait()? {
            return Ok(status);
        }
        if began.elapsed() > TIMEOUT {
            child.kill()?;
            child.wait()?;
            return Err(io::ErrorKind::TimedOut.into());
        }
        thread::sleep(Duration::from_millis(10));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use islet_core::check::{ITEMS, Outcome};

    #[test]
    fn verifies_local_oauth_instead_of_account_presence() {
        let valid = r#"{"loggedIn":true,"authMethod":"claude.ai"}"#;
        assert_eq!(parse_status(true, valid), AuthState::SignedIn);
        assert_eq!(parse_status(false, valid), AuthState::Unverified);
        assert_eq!(parse_status(true, r#"{"loggedIn":true,"authMethod":"api_key"}"#), AuthState::Unverified);
        assert_eq!(parse_status(false, r#"{"loggedIn":false}"#), AuthState::Expired);
        assert_eq!(parse_status(true, ""), AuthState::Unverified);
    }

    #[test]
    fn accepts_only_current_complete_reports_once() {
        let checks = Checks::default();
        let full = || ITEMS.map(|item| Checked { item, outcome: Outcome::Pass }).to_vec();
        let stale = checks.ticket();
        checks.invalidate();
        assert!(!checks.record(stale, full()));
        let older = checks.ticket();
        let newer = checks.ticket();
        let mut partial = full();
        partial[1] = partial[0];
        assert!(!checks.record(newer, partial));
        assert!(checks.record(newer, full()));
        assert!(!checks.record(older, full()));
        assert!(!checks.record(newer, full()));
        checks.invalidate();
        assert!(checks.last().0.is_empty());
    }
}
