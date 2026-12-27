//! 正在使用的 Claude 会话，以及每个会话里还在运行的命令。

use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::os::fd::AsRawFd;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use islet_core::protocol::{Env, Limits, Opening, PLACE_VAR, Place, SessionEnvironment, SessionInfo};
use serde::{Deserialize, Serialize};

use crate::watch;

#[derive(Debug)]
struct Session {
    pid: i32,
    began: Option<u64>,
    place: Place,
    /// 正在使用的聊天。Claude 通知之前可能还不知道。
    chat: Option<String>,
    cwd: PathBuf,
    started: u64,
    tty: Option<PathBuf>,
    hidden: bool,
    environment: Option<SessionEnvironment>,
    /// 由后台结束会话时，要在终端里说明的话。
    farewell: Option<String>,
    /// 后台重启后认回的会话没有这一项，不能再执行命令。
    terminal: Option<Terminal>,
    /// 命令的进程组编号。
    commands: BTreeSet<i32>,
}

/// 启动时终端的情况，只存在内存里，因为环境变量里可能有密钥。
#[derive(Debug)]
struct Terminal {
    limits: Limits,
    launch: Env,
    given: Env,
    hide_device: bool,
}

/// 设置里对命令的要求，会话打开时确定，之后不变。
#[derive(Debug, Default)]
pub struct CommandRules {
    pub env: Env,
    pub hide_device: bool,
    pub environment: Option<SessionEnvironment>,
}

/// 执行一条命令需要的全部条件。
#[derive(Debug, PartialEq)]
pub struct Context {
    pub env: Env,
    pub limits: Limits,
    pub hide_device: bool,
}

/// 写到磁盘的内容。
#[derive(Debug, Deserialize, Serialize)]
struct Saved {
    session: String,
    pid: i32,
    /// 进程的启动时间，用来识别编号已经给了别的程序。
    began: u64,
    place: Place,
    chat: Option<String>,
    cwd: PathBuf,
    started: u64,
    tty: Option<PathBuf>,
    #[serde(default)]
    hidden: bool,
    #[serde(default)]
    environment: Option<SessionEnvironment>,
}

#[derive(Debug, PartialEq)]
pub enum NoEnv {
    Closed,
    Restarted,
}

/// 会话结束后还要处理的事。
#[derive(Debug, Default, PartialEq)]
pub struct Closed {
    pub commands: BTreeSet<i32>,
    pub farewell: Option<Farewell>,
}

#[derive(Debug, PartialEq)]
pub struct Farewell {
    pub tty: PathBuf,
    pub text: String,
}

#[derive(Clone, Default)]
pub struct Sessions {
    live: Arc<Mutex<HashMap<String, Session>>>,
    handovers: Arc<Mutex<BTreeSet<String>>>,
}

/// 交接期间，禁止同一聊天的重复接回及外部抢占。遇到错误也必须释放占位。
pub struct Handover<'a> {
    sessions: &'a Sessions,
    chat: &'a str,
    pub id: String,
}

impl Drop for Handover<'_> {
    fn drop(&mut self) {
        self.sessions.moving().remove(self.chat);
    }
}

/// 聊天正在别处使用时，返回那个位置。
fn user_of(sessions: &HashMap<String, Session>, chat: &str, id: &str, place: &Place) -> Option<Place> {
    sessions
        .iter()
        .find(|(other, session)| {
            *other != id && session.chat.as_deref() == Some(chat) && !session.place.same_owner(place)
        })
        .map(|(_, session)| session.place.clone())
}

impl Sessions {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Session>> {
        self.live.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn moving(&self) -> MutexGuard<'_, BTreeSet<String>> {
        self.handovers.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn is_moving(&self, chat: &str) -> bool {
        self.moving().contains(chat)
    }

    pub fn reserve<'a>(&'a self, chat: &'a str, expected: Option<&str>) -> Option<Handover<'a>> {
        let mut moving = self.moving();
        let sessions = self.lock();
        let mut matches = sessions.iter().filter(|(_, item)| item.chat.as_deref() == Some(chat));
        let (id, item) = matches.next()?;
        // Orca 自身重启时可能暂有两个进程。等待稳定后再接回，不批量结束。
        if item.hidden
            || item.place == Place::Islet
            || matches.next().is_some()
            || expected.is_some_and(|key| id != key)
            || !moving.insert(chat.to_owned())
        {
            return None;
        }
        Some(Handover { sessions: self, chat, id: id.clone() })
    }

    /// 检查和登记在同一把锁里完成，两边同时打开同一个聊天时只有一边成功。
    pub fn open(&self, id: &str, opening: &Opening, rules: CommandRules) -> Result<(), Place> {
        let place = Place::of(&opening.env);
        let mut launch = opening.env.clone();
        // Claude 执行的命令可能再启动 islet-claude，那时不再是 Islet 自己打开的。
        launch.remove(PLACE_VAR);
        launch.extend(rules.env);
        let moving = self.moving();
        if place != Place::Islet && opening.chat.as_ref().is_some_and(|chat| moving.contains(chat)) {
            return Err(Place::Islet);
        }
        let mut sessions = self.lock();
        if let Some(user) = opening.chat.as_ref().and_then(|chat| user_of(&sessions, chat, id, &place)) {
            return Err(user);
        }
        let session = Session {
            pid: opening.pid,
            began: watch::began(opening.pid),
            place,
            chat: opening.chat.clone(),
            cwd: opening.cwd.clone(),
            started: now(),
            tty: opening.tty.clone(),
            hidden: opening.hidden,
            environment: rules.environment,
            farewell: None,
            terminal: Some(Terminal {
                limits: opening.limits,
                launch,
                given: Env::new(),
                hide_device: rules.hide_device,
            }),
            commands: BTreeSet::new(),
        };
        sessions.insert(id.to_owned(), session);
        Ok(())
    }

    /// Claude 打开了一个聊天，包括在对话里用 `/resume`、`/clear` 换到另一个。
    pub fn use_chat(
        &self,
        id: &str,
        chat: &str,
        cwd: PathBuf,
        publish: impl FnOnce(i32),
    ) -> Result<(), Place> {
        let moving = self.moving();
        let mut sessions = self.lock();
        let Some(place) = sessions.get(id).map(|session| session.place.clone()) else { return Ok(()) };
        if moving.contains(chat) && sessions[id].chat.as_deref() != Some(chat) {
            return Err(Place::Islet);
        }
        if let Some(user) = user_of(&sessions, chat, id, &place) {
            return Err(user);
        }
        if let Some(session) = sessions.get_mut(id) {
            session.chat = Some(chat.to_owned());
            session.cwd = cwd;
            // 先通过独占检查，再发布新终端映射。避免并发读取时切到别人的终端。
            publish(session.pid);
        }
        Ok(())
    }

    /// 按开始时间排列。
    pub fn list(&self) -> Vec<SessionInfo> {
        let mut list: Vec<_> = self
            .lock()
            .iter()
            .filter(|(_, session)| !session.hidden)
            .map(|(id, session)| SessionInfo {
                session: id.clone(),
                place: session.place.clone(),
                chat: session.chat.clone(),
                cwd: session.cwd.clone(),
                started: session.started,
                environment: session.environment.clone(),
                activity: None,
                mode: None,
            })
            .collect();
        list.sort_by(|a, b| (a.started, &a.session).cmp(&(b.started, &b.session)));
        list
    }

    pub fn registered(&self, pid: i32, chat: &str) -> bool {
        self.lock().values().any(|item| {
            item.pid == pid
                && item.chat.as_deref() == Some(chat)
                && item.place == Place::Islet
                && item.terminal.as_ref().is_some_and(|t| !t.given.is_empty())
        })
    }

    /// 准备结束会话，返回进程编号。已经结束时返回 `None`。
    pub fn say_farewell(&self, id: &str, text: &str, chat: Option<&str>) -> Option<i32> {
        let mut sessions = self.lock();
        let session = sessions.get_mut(id)?;
        if chat.is_some_and(|chat| session.chat.as_deref() != Some(chat) || session.place == Place::Islet) {
            return None;
        }
        session.farewell = Some(text.to_owned());
        Some(session.pid)
    }

    /// 取出要说明的话，只会取到一次。没有终端时没有地方显示。
    pub fn farewell(&self, id: &str) -> Option<Farewell> {
        self.lock().get_mut(id).and_then(Session::farewell)
    }

    pub fn has_commands(&self, pid: i32) -> bool {
        self.lock().values().any(|session| session.pid == pid && !session.commands.is_empty())
    }

    pub fn pid(&self, id: &str) -> Option<i32> {
        self.lock().get(id).map(|session| session.pid)
    }

    pub fn set_given(&self, id: &str, env: Env) -> bool {
        let mut sessions = self.lock();
        let Some(session) = sessions.get_mut(id) else { return false };
        let Some(terminal) = session.terminal.as_mut() else { return false };
        if let (Some(zone), Some(snapshot)) = (env.get("TZ"), session.environment.as_mut()) {
            snapshot.timezone.clone_from(zone);
        }
        terminal.given = env;
        true
    }

    /// 启动器写完设置后才有文件。将进程身份附在文件上，不复制设置或新建另一份索引。
    pub fn mark_settings(&self, id: &str, path: &Path) {
        let owner = self.lock().get(id).and_then(|item| Some((item.pid, item.began?)));
        if let Some((pid, began)) = owner
            && let Some(file) = settings_file(path)
        {
            mark_owner(&file, pid, began);
        }
    }

    /// 命令应使用的环境：启动时终端的环境，加上 Claude 自己新增或改过的变量。
    ///
    /// 启动器为隔离而设置的变量（出口地址、时区等）没有被 Claude 改过，所以不会带进来。
    pub fn command_env(&self, id: &str, from_claude: Env) -> Result<Context, NoEnv> {
        let sessions = self.lock();
        let session = sessions.get(id).ok_or(NoEnv::Closed)?;
        let terminal = session.terminal.as_ref().ok_or(NoEnv::Restarted)?;
        let mut env = terminal.launch.clone();
        env.extend(from_claude.into_iter().filter(|(key, value)| terminal.given.get(key) != Some(value)));
        if terminal.hide_device {
            // shell 启动文件或调用方可能带入真实名称。固定为创建会话时的别名。
            env.remove("HOST");
            let alias = terminal.launch.get("HOSTNAME").ok_or(NoEnv::Restarted)?;
            env.insert("HOSTNAME".into(), alias.clone());
        }
        Ok(Context { env, limits: terminal.limits, hide_device: terminal.hide_device })
    }

    /// 要写到磁盘的内容。进程已经不在的不写。
    pub fn saved(&self) -> serde_json::Result<String> {
        let sessions = self.lock();
        let saved = sessions.iter().filter_map(|(id, session)| {
            let began = session.began?;
            if watch::began(session.pid) != Some(began) {
                return None;
            }
            Some(Saved {
                session: id.clone(),
                pid: session.pid,
                began,
                place: session.place.clone(),
                chat: session.chat.clone(),
                cwd: session.cwd.clone(),
                started: session.started,
                tty: session.tty.clone(),
                hidden: session.hidden,
                environment: session.environment.clone(),
            })
        });
        serde_json::to_string(&saved.collect::<Vec<_>>())
    }

    /// 后台重启后，认回还在运行的会话，返回会话和进程编号。
    pub fn restore(&self, saved: &[u8]) -> Vec<(String, i32)> {
        let saved: Vec<Saved> = serde_json::from_slice(saved).unwrap_or_default();
        let mut sessions = self.lock();
        let running = saved.into_iter().filter(|saved| {
            valid_id(&saved.session) && saved.pid > 1 && watch::began(saved.pid) == Some(saved.began)
        });
        running
            .map(|saved| {
                let session = Session {
                    pid: saved.pid,
                    began: Some(saved.began),
                    place: saved.place,
                    chat: saved.chat,
                    cwd: saved.cwd,
                    started: saved.started,
                    tty: saved.tty,
                    hidden: saved.hidden,
                    environment: saved.environment,
                    farewell: None,
                    terminal: None,
                    commands: BTreeSet::new(),
                };
                sessions.insert(saved.session.clone(), session);
                (saved.session, saved.pid)
            })
            .collect()
    }

    /// 仅在恢复完成、接收新请求之前调用。索引缺失、损坏或来自不保存隐藏会话的旧版时，
    /// 依照文件本身的进程标记清理。有效配置至少要有环境和钩子，空文件和 `{}` 均不可能使用。
    pub fn tidy_settings(&self, run: &Path, saved: &[u8]) {
        let index = serde_json::from_slice::<Vec<Saved>>(saved).unwrap_or_default();
        let Ok(entries) = fs::read_dir(run) else { return };
        let sessions = self.lock();
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(id) =
                name.to_str().and_then(|s| s.strip_prefix("settings-")).and_then(|s| s.strip_suffix(".json"))
            else {
                continue;
            };
            if !valid_id(id)
                || sessions.contains_key(id)
                || !entry.file_type().is_ok_and(|kind| kind.is_file())
            {
                continue;
            }
            let Some(file) = settings_file(&entry.path()) else { continue };
            let Ok(info) = file.metadata() else { continue };
            let mut known = false;
            let recorded = index.iter().filter(|item| item.session == id).map(|item| (item.pid, item.began));
            let in_use = recorded.chain(read_owner(&file)).any(|(pid, began)| {
                known = true;
                pid <= 1 || watch::began(pid).map_or_else(|| !gone(pid), |now| now == began)
            });
            // 不支持扩展属性的卷、旧版或损坏的索引，无法判断归属时保留可能有效的文件。
            if in_use || (!known && info.len() > 2) {
                continue;
            }
            if entry
                .path()
                .symlink_metadata()
                .is_ok_and(|now| now.dev() == info.dev() && now.ino() == info.ino())
            {
                let _ = fs::remove_file(entry.path());
            }
        }
    }

    /// 会话已经结束时返回 `false`，调用方要停掉刚启动的命令。
    pub fn command_started(&self, id: &str, group: i32) -> bool {
        self.lock().get_mut(id).map(|session| session.commands.insert(group)).is_some()
    }

    pub fn command_ended(&self, id: &str, group: i32) {
        if let Some(session) = self.lock().get_mut(id) {
            session.commands.remove(&group);
        }
    }

    pub fn close(&self, id: &str) -> Closed {
        let session = self.lock().remove(id);
        session
            .map(|mut session| Closed { farewell: session.farewell(), commands: session.commands })
            .unwrap_or_default()
    }
}

fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

fn settings_file(path: &Path) -> Option<fs::File> {
    let file =
        fs::File::options().read(true).custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK).open(path).ok()?;
    let info = file.metadata().ok()?;
    (info.is_file() && info.nlink() == 1).then_some(file)
}

const OWNER: &std::ffi::CStr = c"app.islet.session-owner";

fn mark_owner(file: &fs::File, pid: i32, began: u64) {
    let mut bytes = [0_u8; 12];
    bytes[..4].copy_from_slice(&pid.to_le_bytes());
    bytes[4..].copy_from_slice(&began.to_le_bytes());
    // SAFETY: 文件与 12 字节缓冲区在调用期间有效。文件系统不支持扩展属性时仍可用会话索引。
    unsafe { libc::fsetxattr(file.as_raw_fd(), OWNER.as_ptr(), bytes.as_ptr().cast(), bytes.len(), 0, 0) };
}

fn read_owner(file: &fs::File) -> Option<(i32, u64)> {
    let mut bytes = [0_u8; 12];
    // SAFETY: 只读取指定属性，返回长度正确才解释。不会读取带有出口口令的文件内容。
    let count = unsafe {
        libc::fgetxattr(file.as_raw_fd(), OWNER.as_ptr(), bytes.as_mut_ptr().cast(), bytes.len(), 0, 0)
    };
    if count != 12 {
        return None;
    }
    Some((i32::from_le_bytes(bytes[..4].try_into().ok()?), u64::from_le_bytes(bytes[4..].try_into().ok()?)))
}

fn gone(pid: i32) -> bool {
    // SAFETY: 仅探测合法编号是否存在，不向进程传递信号。
    pid > 1
        && unsafe { libc::kill(pid, 0) } != 0
        && std::io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
}

impl Session {
    fn farewell(&mut self) -> Option<Farewell> {
        let text = self.farewell.take()?;
        Some(Farewell { tty: self.tty.clone()?, text })
    }
}

pub fn now() -> u64 {
    let since = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    u64::try_from(since.as_millis()).unwrap_or(u64::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(pairs: &[(&str, &str)]) -> Env {
        pairs.iter().map(|(key, value)| ((*key).into(), (*value).into())).collect()
    }

    fn opening(env: Env, chat: Option<&str>) -> Opening {
        Opening {
            pid: 1,
            env,
            limits: Limits { files: 1024, processes: 100, umask: 0o22 },
            cwd: "/project".into(),
            chat: chat.map(str::to_owned),
            tty: Some("/dev/ttys999".into()),
            hidden: false,
        }
    }

    #[test]
    fn a_chat_is_used_in_one_place_at_a_time() {
        let sessions = Sessions::default();
        let orca = |owner| env(&[("ORCA_AGENT_SESSION_ID", owner)]);
        let islet = || env(&[(PLACE_VAR, "1"), ("ORCA_AGENT_SESSION_ID", "x")]);
        sessions.open("a", &opening(orca("1"), Some("chat")), CommandRules::default()).unwrap();
        let used = Place::Orca { owner: Some("1".into()) };
        assert_eq!(
            sessions.open("b", &opening(Env::new(), Some("chat")), CommandRules::default()),
            Err(used.clone())
        );
        assert_eq!(
            sessions.open("b", &opening(orca("2"), Some("chat")), CommandRules::default()),
            Err(used.clone())
        );
        sessions.open("restarted", &opening(orca("1"), Some("chat")), CommandRules::default()).unwrap();
        sessions.close("restarted");

        // 从列表里选的，要等 Claude 通知才知道。
        sessions.open("b", &opening(islet(), None), CommandRules::default()).unwrap();
        assert_eq!(
            sessions.use_chat("b", "chat", "/other".into(), |_| panic!("冲突不能发布新映射")),
            Err(used.clone())
        );
        sessions.use_chat("b", "another", "/other".into(), |_| {}).unwrap();
        let places: Vec<_> =
            sessions.list().into_iter().map(|item| (item.place, item.chat.unwrap())).collect();
        assert!(
            places.contains(&(used.clone(), "chat".into()))
                && places.contains(&(Place::Islet, "another".into()))
        );

        sessions.close("a");
        sessions.use_chat("b", "chat", "/other".into(), |_| {}).unwrap();
        assert_eq!(sessions.list()[0].chat.as_deref(), Some("chat"));
    }

    #[test]
    fn handover_reserves_only_the_original_owner() {
        let sessions = Sessions::default();
        let external = opening(Env::new(), Some("chat"));
        sessions.open("a", &external, CommandRules::default()).unwrap();
        assert!(sessions.reserve("chat", Some("other")).is_none());
        let reserved = sessions.reserve("chat", Some("a")).unwrap();
        assert!(sessions.reserve("chat", None).is_none());
        sessions.use_chat("a", "another", "/other".into(), |_| {}).unwrap();
        assert_eq!(sessions.say_farewell("a", "结束", Some("chat")), None);
        assert_eq!(sessions.open("b", &external, CommandRules::default()), Err(Place::Islet));
        drop(reserved);
        sessions.open("b", &external, CommandRules::default()).unwrap();
        assert!(sessions.reserve("chat", Some("a")).is_none());
        let app = opening(env(&[(PLACE_VAR, "1")]), Some("in-app"));
        sessions.open("c", &app, CommandRules::default()).unwrap();
        assert!(sessions.reserve("in-app", Some("c")).is_none());
    }

    #[test]
    fn restored_hidden_sessions_keep_their_settings_and_stay_private() {
        use std::os::unix::fs::symlink;
        let root = std::env::temp_dir().join(format!("islet-leftovers-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let name = |digit: &str| root.join(format!("settings-{}.json", digit.repeat(32)));
        let live = Sessions::default();
        let mut item = opening(env(&[("SECRET", "do-not-persist")]), None);
        item.pid = std::process::id().cast_signed();
        item.hidden = true;
        live.open(&"a".repeat(32), &item, CommandRules::default()).unwrap();
        let saved = live.saved().unwrap();
        assert!(!saved.contains("do-not-persist"));
        fs::write(name("a"), "live").unwrap();
        fs::write(name("b"), "retired").unwrap();
        fs::write(name("z"), "other").unwrap();
        fs::write(name("d"), "unknown").unwrap();
        symlink(name("a"), name("c")).unwrap();
        live.mark_settings(&"a".repeat(32), &name("a"));
        let began = watch::began(item.pid).unwrap();
        assert_eq!(read_owner(&settings_file(&name("a")).unwrap()), Some((item.pid, began)));
        // 编号相同但启动时间不同，说明该文件的原进程早已结束。
        mark_owner(&settings_file(&name("b")).unwrap(), item.pid, began - 1);
        for index in [b"".as_slice(), b"{", b"[]"] {
            fs::write(name("e"), "{}").unwrap();
            Sessions::default().tidy_settings(&root, index);
            assert!(name("a").exists() && name("d").exists(), "运行中或身份不明时保留");
            assert!(!name("b").exists() && !name("e").exists(), "仅清理确认已结束或空白的文件");
        }
        let restored = Sessions::default();
        assert_eq!(restored.restore(saved.as_bytes()).len(), 1);
        assert!(restored.list().is_empty());
        restored.tidy_settings(&root, saved.as_bytes());
        assert!(name("a").exists() && name("z").exists() && name("c").is_symlink());
        assert!(!name("b").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn running_sessions_survive_a_restart_without_saving_the_environment() {
        let before = Sessions::default();
        let id = "a".repeat(32);
        let mut running = opening(env(&[("MY_TOKEN", "秘密")]), Some("chat"));
        running.pid = std::process::id().cast_signed();
        before.open(&id, &running, CommandRules::default()).unwrap();
        before
            .open("ended", &Opening { pid: i32::MAX, ..opening(Env::new(), None) }, CommandRules::default())
            .unwrap();
        let saved = before.saved().unwrap();
        assert!(!saved.contains("秘密") && !saved.contains("MY_TOKEN"));

        let after = Sessions::default();
        assert_eq!(after.restore(saved.as_bytes()), [(id.clone(), running.pid)]);
        assert_eq!(after.list(), before.list().into_iter().filter(|s| s.session == id).collect::<Vec<_>>());
        assert_eq!(after.command_env(&id, Env::new()), Err(NoEnv::Restarted));
        assert!(
            after.open("b", &opening(Env::new(), Some("chat")), CommandRules::default()).is_err(),
            "聊天仍然算被占用"
        );

        let reused = saved.replace("\"began\":", "\"began\":1");
        assert!(Sessions::default().restore(reused.as_bytes()).is_empty(), "编号给了别的程序");
        assert!(Sessions::default().restore("写到一半".as_bytes()).is_empty());
    }

    #[test]
    fn the_farewell_is_shown_once() {
        let sessions = Sessions::default();
        sessions.open("a", &opening(Env::new(), None), CommandRules::default()).unwrap();
        assert_eq!(sessions.farewell("a"), None);
        assert_eq!(sessions.say_farewell("a", "再见", None), Some(1));
        assert_eq!(sessions.farewell("a").unwrap().text, "再见");
        assert_eq!((sessions.close("a").farewell, sessions.say_farewell("a", "", None)), (None, None));
    }

    #[test]
    fn commands_get_the_terminal_environment_plus_what_claude_added() {
        let sessions = Sessions::default();
        let launch = env(&[("VIRTUAL_ENV", "/venv"), ("TZ", "Asia/Shanghai"), ("HTTPS_PROXY", "http://mac")]);
        sessions.open("a", &opening(launch, None), CommandRules::default()).unwrap();
        let given =
            env(&[("TZ", "Asia/Tokyo"), ("HTTPS_PROXY", "http://islet"), ("CLAUDE_CONFIG_DIR", "/x")]);
        assert!(sessions.set_given("a", given.clone()));
        let mut from_claude = given;
        from_claude.extend(env(&[("CLAUDECODE", "1"), ("GIT_EDITOR", "true")]));
        let result = sessions.command_env("a", from_claude).unwrap().env;
        let expected = [
            ("CLAUDECODE", "1"),
            ("GIT_EDITOR", "true"),
            ("HTTPS_PROXY", "http://mac"),
            ("TZ", "Asia/Shanghai"),
            ("VIRTUAL_ENV", "/venv"),
        ];
        assert_eq!(result, env(&expected));
    }

    #[test]
    fn closed_sessions_accept_nothing() {
        let sessions = Sessions::default();
        sessions.open("a", &opening(Env::new(), None), CommandRules::default()).unwrap();
        assert!(sessions.command_started("a", 42));
        assert_eq!(sessions.close("a").commands, BTreeSet::from([42]));
        assert!(
            !sessions.command_started("a", 43) && sessions.command_env("a", Env::new()) == Err(NoEnv::Closed)
        );
    }
}
