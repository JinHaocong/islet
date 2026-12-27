//! Islet 自己打开的会话：在模拟终端里运行 `islet-claude`，把画面交给页面。
//! 页面刷新、切换或关闭后会话照常运行，重新连上时补发之前的画面。

use std::collections::VecDeque;
use std::env;
use std::ffi::OsStr;
use std::fs::File;
use std::io::{self, Read, Write};
use std::mem;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::net::UnixStream;
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::path::Path;
use std::process::{Child, Command};
use std::ptr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use islet_core::protocol::{Activity, ChatFailure, PLACE_VAR, ScreenEvent, ScreenInput};
use islet_core::wire;

use crate::attachments;
use crate::modes::Modes;
use crate::run;
use crate::server::random_id;
use crate::state::State;
use crate::titles::{self, Titles};
use crate::user_shell::Surroundings;
use crate::watch;

/// 重新连上时最多补发这么多。Claude 收到尺寸变化后会重画，所以截掉开头不影响当前画面。
const KEEP: usize = 4 * 1024 * 1024;
const CHUNK: usize = 64 * 1024;
/// 页面连上之前先用的尺寸。
const FIRST_SIZE: Size = Size { cols: 100, rows: 30 };
/// 按键之后 Claude 通常几十毫秒内就开始处理，过了这段时间还没动，说明刚才是拒绝。
const ANSWERED: Duration = Duration::from_millis(400);
/// Claude 收到通知后会保存并恢复终端，超过这段时间才强制结束。
const EXIT: Duration = Duration::from_secs(5);
/// 已经完成、又没有页面在看的会话，过这么久就结束，避免一直占内存。
const UNSEEN: Duration = Duration::from_secs(30 * 60);
/// 会让 Claude 不再设置标题，那样就看不出是否在处理。
const NO_TITLE: &str = "CLAUDE_CODE_DISABLE_TERMINAL_TITLE";

#[derive(Clone, Copy, PartialEq)]
struct Size {
    cols: u16,
    rows: u16,
}

#[derive(Clone)]
enum Part {
    Output(Arc<[u8]>),
    Size(Size),
}

pub struct Terminal {
    pid: i32,
    mode: String,
    master: File,
    screen: Mutex<Screen>,
    changed: Condvar,
}

struct Screen {
    chat: String,
    /// 收到 Claude 的 SessionStart 之后才确认已成功接回。启动失败时的报错也会产生终端输出。
    registered: bool,
    parts: VecDeque<Part>,
    /// `parts` 里第一段的序号，前面的已经丢掉。
    first: u64,
    /// 第一段之前的尺寸和终端模式。
    base: Size,
    modes: Modes,
    kept: usize,
    /// 已经有页面看过的内容到哪里为止。
    shown: u64,
    running: bool,
    /// Claude 正在等用户确认。每次询问编号不同。
    asked: Option<u64>,
    asks: u64,
    declined: bool,
    viewers: usize,
    seen: Instant,
    /// 主动结束或后台回收，不作为异常退出提醒。
    closing: bool,
    /// 会话已经结束，内容是退出码。
    ended: Option<i32>,
}

#[derive(Default)]
pub struct Terminals {
    active: Mutex<Vec<Arc<Terminal>>>,
    failures: Mutex<VecDeque<ChatFailure>>,
}

impl Terminals {
    fn lock(&self) -> MutexGuard<'_, Vec<Arc<Terminal>>> {
        self.active.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn recent_failures(&self) -> Vec<ChatFailure> {
        self.failures.lock().unwrap_or_else(PoisonError::into_inner).iter().cloned().collect()
    }

    fn record_failure(&self, chat: &str) {
        let Ok(id) = random_id() else { return };
        let mut failures = self.failures.lock().unwrap_or_else(PoisonError::into_inner);
        if failures.len() >= 16 {
            failures.pop_front();
        }
        failures.push_back(ChatFailure { chat: chat.into(), id });
    }

    pub fn of_chat(&self, chat: &str) -> Option<Arc<Terminal>> {
        self.lock().iter().find(|terminal| terminal.screen().chat == chat).cloned()
    }

    fn of_pid(&self, pid: i32) -> Option<Arc<Terminal>> {
        self.lock().iter().find(|terminal| terminal.pid == pid).cloned()
    }

    /// 进行到哪里，以及打开时的权限模式。
    pub fn activity(&self, pid: i32) -> Option<(Activity, String)> {
        self.of_pid(pid).map(|terminal| (terminal.screen().activity(), terminal.mode.clone()))
    }

    /// 在对话里用 `/clear`、`/resume` 换了聊天。
    pub fn use_chat(&self, pid: i32, chat: &str) {
        if let Some(terminal) = self.of_pid(pid) {
            let mut screen = terminal.screen();
            chat.clone_into(&mut screen.chat);
            screen.registered = true;
        }
    }

    pub fn asked(&self, pid: i32) {
        if let Some(terminal) = self.of_pid(pid) {
            let mut screen = terminal.screen();
            screen.asks += 1;
            screen.asked = Some(screen.asks);
            screen.declined = false;
        }
    }

    /// 结束已经完成、很久没人看的会话。还有命令在运行的不动。
    pub fn tidy(&self, state: &State) {
        let terminals = self.lock().clone();
        for terminal in terminals {
            let left = terminal.screen().is_left();
            if left && !state.sessions.has_commands(terminal.pid) {
                terminal.end();
            }
        }
    }

    fn remove(&self, pid: i32) {
        self.lock().retain(|terminal| terminal.pid != pid);
    }
}

impl Screen {
    fn new(chat: &str) -> Self {
        Self {
            chat: chat.into(),
            registered: false,
            parts: VecDeque::new(),
            first: 0,
            base: FIRST_SIZE,
            modes: Modes::default(),
            kept: 0,
            shown: 0,
            running: false,
            asked: None,
            asks: 0,
            declined: false,
            viewers: 0,
            seen: Instant::now(),
            closing: false,
            ended: None,
        }
    }

    fn activity(&self) -> Activity {
        if self.running {
            Activity::Running
        } else if self.asked.is_some() {
            Activity::Waiting
        } else if self.declined {
            Activity::Declined
        } else {
            Activity::Done
        }
    }

    fn is_left(&self) -> bool {
        self.viewers == 0 && self.seen.elapsed() > UNSEEN && self.activity() == Activity::Done
    }

    fn push(&mut self, part: Part) {
        if let Part::Output(bytes) = &part {
            self.kept += bytes.len();
        }
        self.parts.push_back(part);
        while self.kept > KEEP {
            match self.parts.pop_front() {
                Some(Part::Output(bytes)) => {
                    self.kept -= bytes.len();
                    self.modes.read(&bytes);
                }
                Some(Part::Size(size)) => self.base = size,
                None => break,
            }
            self.first += 1;
        }
    }

    fn end(&self) -> u64 {
        self.first + self.parts.len() as u64
    }

    /// 标题变化后更新状态，返回有没有变化。
    fn retitle(&mut self, title: &str) -> bool {
        let running = titles::is_running(title);
        if running == self.running {
            return false;
        }
        self.running = running;
        if running {
            // 重新开始处理，说明用户已经确认或回复。
            (self.asked, self.declined) = (None, false);
        }
        true
    }
}

impl Terminal {
    fn screen(&self) -> MutexGuard<'_, Screen> {
        self.screen.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// 持续读取输出。模拟终端的另一端可能被别的程序占着，所以会话结束后不再等。
    fn read(&self, state: &State) {
        let mut titles = Titles::default();
        let mut buffer = vec![0; CHUNK];
        while self.has_output() {
            let Ok(size @ 1..) = (&self.master).read(&mut buffer) else { return };
            let title = titles.read(&buffer[..size]);
            let mut screen = self.screen();
            screen.push(Part::Output(buffer[..size].into()));
            let changed = title.is_some_and(|title| screen.retitle(&title));
            drop(screen);
            self.changed.notify_all();
            if changed {
                state.changes.notify();
            }
        }
    }

    fn has_output(&self) -> bool {
        let mut poll = libc::pollfd { fd: self.master.as_raw_fd(), events: libc::POLLIN, revents: 0 };
        loop {
            // SAFETY: 指针指向有效的局部变量，数量为 1。
            if unsafe { libc::poll(&raw mut poll, 1, 200) } > 0 {
                return true;
            }
            if self.screen().ended.is_some() {
                return false;
            }
        }
    }

    /// 等会话结束，留一点时间把最后的输出读完。
    fn wait(&self, child: &mut Child, state: &State) {
        watch::wait_for_exit(self.pid);
        thread::sleep(Duration::from_millis(100));
        let mut screen = self.screen();
        // 在锁里收尾，这样 `end` 发信号时编号一定还没给别的程序。
        let code = child
            .wait()
            .map_or(1, |status| status.code().unwrap_or_else(|| 128 + status.signal().unwrap_or_default()));
        if code != 0 && code != 128 + libc::SIGINT && !screen.closing {
            state.terminals.record_failure(&screen.chat);
        }
        screen.ended = Some(code);
        (screen.running, screen.asked) = (false, None);
        drop(screen);
        state.terminals.remove(self.pid);
        self.changed.notify_all();
        state.changes.notify();
    }

    /// 交接后等新进程登记并输出首屏。启动失败时不把无画面的窗口当作成功。
    pub fn wait_for_start(&self, state: &State, chat: &str) -> bool {
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(15) {
            let screen = self.screen();
            if screen.ended.is_some() || screen.closing || screen.chat != chat {
                return false;
            }
            let drawn = screen.kept > 0 && screen.registered;
            drop(screen);
            if drawn && state.sessions.registered(self.pid, chat) {
                return true;
            }
            thread::sleep(Duration::from_millis(25));
        }
        false
    }

    /// 结束会话，确认退出后返回 `true`。
    pub fn end(&self) -> bool {
        for signal in [libc::SIGTERM, libc::SIGKILL] {
            let mut screen = self.screen();
            if screen.ended.is_some() {
                return true;
            }
            // SAFETY: 还没有收尾，编号仍属于这个会话。
            if unsafe { libc::kill(self.pid, signal) } == 0 {
                screen.closing = true;
            }
            let waited = self.changed.wait_timeout_while(screen, EXIT, |screen| screen.ended.is_none());
            if waited.unwrap_or_else(PoisonError::into_inner).0.ended.is_some() {
                return true;
            }
        }
        false
    }

    fn handle(self: &Arc<Self>, input: ScreenInput, state: &Arc<State>) {
        match input {
            ScreenInput::Resize { cols: 0, .. } | ScreenInput::Resize { rows: 0, .. } => {}
            ScreenInput::Resize { cols, rows } => {
                let mut screen = self.screen();
                screen.push(Part::Size(Size { cols, rows }));
                let _ = resize(&self.master, Size { cols, rows });
                drop(screen);
                self.changed.notify_all();
            }
            ScreenInput::Type { text } => {
                let asked = self.screen().asked.filter(|_| is_answer(&text));
                if (&self.master).write_all(text.as_bytes()).is_err() {
                    return;
                }
                if let Some(asked) = asked {
                    let (terminal, state) = (Arc::clone(self), Arc::clone(state));
                    thread::spawn(move || terminal.after_answer(asked, &state));
                }
            }
        }
    }

    /// 拒绝之后 Claude 会停下来等用户说话，但不会通知，只能从“没有继续处理”看出来。
    fn after_answer(&self, asked: u64, state: &State) {
        thread::sleep(ANSWERED);
        let mut screen = self.screen();
        if screen.asked == Some(asked) && !screen.running {
            (screen.asked, screen.declined) = (None, true);
            drop(screen);
            state.changes.notify();
        }
    }
}

/// 能结束确认框的按键：回车、数字、Esc 和 Ctrl+C。
fn is_answer(text: &str) -> bool {
    matches!(text, "\r" | "\x1b" | "\x03") || (text.len() == 1 && text.as_bytes()[0].is_ascii_digit())
}

pub struct Launch<'a> {
    pub chat: &'a str,
    pub folder: &'a Path,
    pub mode: &'a str,
    pub args: &'a [String],
}

/// 打开一个会话。同一个聊天已经开着时直接用它。
pub fn start(state: &Arc<State>, launch: Launch, surroundings: Surroundings) -> io::Result<()> {
    let mut terminals = state.terminals.lock();
    if terminals.iter().any(|terminal| terminal.screen().chat == launch.chat) {
        return Ok(());
    }
    let (master, slave) = open_terminal()?;
    let Surroundings { mut env, limits } = surroundings;
    env.remove(NO_TITLE);
    env.insert(PLACE_VAR.into(), "1".into());
    env.extend(for_tests::variables());
    let mut command = Command::new(&state.launcher);
    command.args(launch.args).current_dir(launch.folder).env_clear().envs(env);
    command.envs(env::var_os("ISLET_HOME").map(|root| (OsStr::new("ISLET_HOME"), root)));
    command.stdin(slave.try_clone()?).stdout(slave.try_clone()?).stderr(slave);
    // SAFETY: `prepare` 和 ioctl 都可以在 fork 之后安全调用，此时标准输入已经是模拟终端。
    unsafe {
        command.pre_exec(move || {
            run::prepare(limits)?;
            if libc::ioctl(0, libc::TIOCSCTTY.into(), 0) < 0 {
                Err(io::Error::last_os_error())
            } else {
                Ok(())
            }
        });
    }
    let mut child: Child = command.spawn()?;
    // 其中还留着模拟终端的另一端，不关掉就等不到结束。
    drop(command);
    let terminal = Arc::new(Terminal {
        pid: child.id().cast_signed(),
        mode: launch.mode.into(),
        master,
        screen: Mutex::new(Screen::new(launch.chat)),
        changed: Condvar::new(),
    });
    terminals.push(Arc::clone(&terminal));
    drop(terminals);
    let (reader, reading) = (Arc::clone(&terminal), Arc::clone(state));
    thread::spawn(move || reader.read(&reading));
    let state = Arc::clone(state);
    // /clear 和 /resume 会换掉当前聊天编号，附件始终属于最初启动的会话。
    let original = launch.chat.to_owned();
    thread::spawn(move || {
        terminal.wait(&mut child, &state);
        attachments::clear(&state.paths, &original);
    });
    Ok(())
}

fn open_terminal() -> io::Result<(File, OwnedFd)> {
    let (mut master, mut slave) = (-1, -1);
    // SAFETY: 指针都指向有效的局部变量；得到的描述符立即交给 File 和 OwnedFd 管理。
    let pair = unsafe {
        if libc::openpty(&raw mut master, &raw mut slave, ptr::null_mut(), ptr::null_mut(), ptr::null_mut())
            < 0
        {
            return Err(io::Error::last_os_error());
        }
        for fd in [master, slave] {
            libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC);
        }
        // 退格时按整个汉字删除，终端应用都会打开。
        let mut mode: libc::termios = mem::zeroed();
        if libc::tcgetattr(slave, &raw mut mode) == 0 {
            mode.c_iflag |= libc::IUTF8;
            libc::tcsetattr(slave, libc::TCSANOW, &raw const mode);
        }
        (File::from_raw_fd(master), OwnedFd::from_raw_fd(slave))
    };
    resize(&pair.0, FIRST_SIZE)?;
    Ok(pair)
}

/// 系统会通知终端里的程序重画。
fn resize(master: &File, Size { cols, rows }: Size) -> io::Result<()> {
    let size = libc::winsize { ws_row: rows, ws_col: cols, ws_xpixel: 0, ws_ypixel: 0 };
    // SAFETY: 指针指向有效的局部变量。
    if unsafe { libc::ioctl(master.as_raw_fd(), libc::TIOCSWINSZ, &raw const size) } < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

/// 把画面持续发给页面，同时接收按键，直到会话结束或页面断开。
pub fn show(terminal: &Arc<Terminal>, stream: &UnixStream, state: &Arc<State>) {
    let Ok(reader) = stream.try_clone() else { return };
    let gone = Arc::new(AtomicBool::new(false));
    let (typing, left, typing_state) = (Arc::clone(terminal), Arc::clone(&gone), Arc::clone(state));
    thread::spawn(move || {
        while let Ok(Some(input)) = wire::receive::<ScreenInput>(&reader) {
            typing.handle(input, &typing_state);
        }
        // 在锁里改，避免另一边刚检查完就开始等。
        let _screen = typing.screen();
        left.store(true, Ordering::Release);
        typing.changed.notify_all();
    });
    terminal.screen().viewers += 1;
    let _ = send_screen(terminal, stream, &gone);
    let mut screen = terminal.screen();
    screen.viewers -= 1;
    screen.seen = Instant::now();
}

fn send_screen(terminal: &Terminal, stream: &UnixStream, gone: &AtomicBool) -> io::Result<()> {
    let mut next = None;
    loop {
        let mut screen = terminal.screen();
        while next == Some(screen.end()) && screen.ended.is_none() && !gone.load(Ordering::Acquire) {
            screen = terminal.changed.wait(screen).unwrap_or_else(PoisonError::into_inner);
        }
        if gone.load(Ordering::Acquire) {
            return Ok(());
        }
        // 第一次连上，或者太慢、要的内容已经丢掉时，从头补发。
        let start = next.filter(|next| *next >= screen.first);
        let from = start.unwrap_or(screen.first);
        let (base, ended, shown) = (screen.base, screen.ended, screen.shown);
        let modes = screen.modes.restore();
        let skipped = usize::try_from(from - screen.first).unwrap_or_default();
        let parts: Vec<_> = screen.parts.iter().skip(skipped).cloned().collect();
        let end = screen.end();
        screen.shown = shown.max(end);
        next = Some(end);
        drop(screen);

        if start.is_none() {
            wire::send(stream, &ScreenEvent::Reset { cols: base.cols, rows: base.rows })?;
        }
        let mut output = if start.is_none() { modes } else { Vec::new() };
        for (index, part) in (from..).zip(&parts) {
            if start.is_none() && index == shown.max(from) {
                wire::send_bytes(stream, &mem::take(&mut output))?;
                wire::send(stream, &ScreenEvent::Live)?;
            }
            match part {
                Part::Output(bytes) => output.extend_from_slice(bytes),
                Part::Size(Size { cols, rows }) => {
                    wire::send_bytes(stream, &mem::take(&mut output))?;
                    wire::send(stream, &ScreenEvent::Resized { cols: *cols, rows: *rows })?;
                }
            }
            if output.len() >= CHUNK {
                wire::send_bytes(stream, &mem::take(&mut output))?;
            }
        }
        wire::send_bytes(stream, &output)?;
        // 全部都看过，或者还没有任何内容。
        if start.is_none() && shown.max(from) >= end {
            wire::send(stream, &ScreenEvent::Live)?;
        }
        // 最后的输出在结束之前就已经读完，所以这里不会漏。
        if let Some(code) = ended {
            return wire::send(stream, &ScreenEvent::Ended { code });
        }
    }
}

/// 自动测试时，把假账号、假接口等变量传给启动器。只在开发版里有效。
mod for_tests {
    use islet_core::protocol::Env;

    pub fn variables() -> Env {
        if cfg!(debug_assertions) {
            std::env::vars().filter(|(name, _)| name.starts_with("ISLET_TEST_")).collect()
        } else {
            Env::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_keeps_the_last_sixteen_failures() {
        let terminals = Terminals::default();
        for i in 0..18 {
            terminals.record_failure(&i.to_string());
        }
        let recent = terminals.recent_failures();
        assert_eq!(recent.len(), 16);
        assert_eq!(recent[0].chat, "2");
        assert_eq!(recent[15].chat, "17");
        assert_ne!(recent[0].id, recent[1].id);
    }

    #[test]
    fn keeps_the_latest_output_and_its_size() {
        let mut screen = Screen::new("chat");
        let block = || Part::Output(vec![b'x'; KEEP / 4].into());
        screen.push(block());
        screen.push(Part::Size(Size { cols: 80, rows: 24 }));
        for _ in 0..4 {
            screen.push(block());
        }
        assert_eq!((screen.kept, screen.parts.len(), screen.first, screen.end()), (KEEP, 5, 1, 6));
        assert!(screen.base == FIRST_SIZE);
        screen.push(block());
        assert!(screen.base == Size { cols: 80, rows: 24 }, "丢掉的内容里最后一次尺寸变化仍然有效");
        assert_eq!((screen.first, screen.end()), (3, 7));

        screen.push(Part::Output(b"\x1b[?2004h"[..].into()));
        assert!(screen.modes.restore().is_empty(), "还没丢掉的内容会原样补发");
        for _ in 0..5 {
            screen.push(block());
        }
        assert_eq!(screen.modes.restore(), b"\x1b[?2004h");
    }

    #[test]
    fn activity_follows_the_title_and_the_questions() {
        let mut screen = Screen::new("chat");
        assert_eq!(screen.activity(), Activity::Done);
        assert!(screen.retitle("◐ 修复分页") && !screen.retitle("◑ 修复分页"));
        assert_eq!(screen.activity(), Activity::Running);
        // 询问时标题先停下，通知随后才到。
        assert!(screen.retitle("✳ 修复分页"));
        screen.asked = Some(1);
        assert_eq!(screen.activity(), Activity::Waiting);
        screen.retitle("◐ 修复分页");
        screen.retitle("✳ 修复分页");
        assert_eq!(screen.activity(), Activity::Done, "确认之后不再等待");
        assert!(["\r", "\x1b", "2"].iter().all(|key| is_answer(key)));
        assert!(!["\x1b[B", "a", "23", ""].iter().any(|key| is_answer(key)));
    }
}
