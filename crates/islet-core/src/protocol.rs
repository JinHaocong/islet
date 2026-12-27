//! isletd 与其他程序之间的消息。

use std::collections::BTreeMap;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::check::Checked;
use crate::config::{Config, PermissionMode};
use crate::versions::Versions;

pub type Env = BTreeMap<String, String>;

/// 启动器告诉 Claude 会话编号时用的变量，islet-exec 靠它找到所属会话。
pub const SESSION_VAR: &str = "ISLET_SESSION";
pub const SOCKET_VAR: &str = "ISLET_SOCKET";
/// Islet 自己打开会话时设置，用来和 Orca、终端区分。
pub const PLACE_VAR: &str = "ISLET_PLACE";
/// Islet 加给 Claude 的 hook。islet-exec 看到它时只转告后台，不当成命令执行。
pub const SESSION_HOOK: &str = "islet-session-event";
/// 同一个 Orca 会话重新启动 Claude 时，这个值不变。
const ORCA_SESSION_VAR: &str = "ORCA_AGENT_SESSION_ID";
/// 用这个名字运行 islet-exec 时，先隐藏设备信息，再变成后面的程序。
pub const HIDE_NAME: &str = "islet-hide";
/// 后台用这个名字运行启动器时，只检查隔离，结束后退出。
pub const CHECK_NAME: &str = "islet-check";
/// 检查隔离时，顺便试运行这个程序。
pub const TRY_VAR: &str = "ISLET_TRY";
/// `TRY_VAR` 用这个值时，按真实的启动步骤检查，包括端口、登录和已安装的 Claude。
pub const TRY_LAUNCH: &str = "launch";
const APP_VAR: &str = "__CFBundleIdentifier";
const ORCA_APP: &str = "com.stablyai.orca";

/// 聊天被占用时的第二行说明。
pub const ONE_PLACE: &str = "同一时间只能在一处使用，请先在那边退出，再重新运行。";

/// 会话在哪里使用。
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Place {
    Islet,
    Orca { owner: Option<String> },
    Terminal,
}

impl Place {
    /// 根据启动时的环境判断。
    pub fn of(env: &Env) -> Self {
        let owner = env.get(ORCA_SESSION_VAR).cloned();
        if env.contains_key(PLACE_VAR) {
            Self::Islet
        } else if owner.is_some() || env.get(APP_VAR).is_some_and(|app| app == ORCA_APP) {
            Self::Orca { owner }
        } else {
            Self::Terminal
        }
    }

    /// 界面和终端共用的说法。
    pub const fn in_use(&self) -> &'static str {
        match self {
            Self::Islet => "这个会话正在 Islet 里使用",
            Self::Orca { .. } => "这个会话正在 Orca 里使用",
            Self::Terminal => "这个会话正在终端里使用",
        }
    }

    /// Orca 重启自己的同一个会话时，新旧进程会短暂同时存在，由它自己管理。
    pub fn same_owner(&self, other: &Self) -> bool {
        matches!(self, Self::Orca { owner: Some(_) }) && self == other
    }
}

/// 首条消息附带的图片。只接收内容和格式，不允许页面指定后台读写的路径。
#[derive(Debug, Deserialize, Serialize)]
pub struct Image {
    pub kind: String,
    pub data: String,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct ProjectFile {
    pub path: String,
    pub size: u64,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Request {
    ReadConfig,
    /// 只传要改的字段。写错时返回原因，原设置不变。
    ChangeConfig {
        patch: Value,
    },
    /// 仅接受界面确认过的旧别名，重复或迟到的操作不能再次更换。
    RegenerateHostAlias {
        previous: String,
    },
    /// 启动器登记一个会话。
    Open(Box<Opening>),
    /// 进入受限区之前，告诉后台实际交给 Claude 的变量，用来分辨哪些是 Claude 自己加的。
    Given {
        session: String,
        env: Env,
    },
    /// 执行一条命令，随消息附带标准输入、输出和错误三个描述符。
    Exec {
        session: String,
        command: String,
        cwd: PathBuf,
        env: Env,
    },
    /// Claude 开始、切换或结束了聊天。
    ChatEvent {
        session: String,
        event: ChatEvent,
    },
    /// 正在使用的会话。
    Sessions,
    /// 界面用：立即收到一份 `State`，之后有变化就再发一份，直到断开。
    Watch,
    /// 仅按需读取这段聊天的最后一轮，不启动或接管会话。
    PeekChat {
        chat: String,
    },
    ReusePrompt {
        chat: String,
        turn: String,
    },
    ProjectFiles {
        folder: PathBuf,
        query: String,
    },
    /// 只核对输入区里明确引用的路径，不重新枚举目录。
    CheckProjectFiles {
        folder: PathBuf,
        paths: Vec<String>,
    },
    RevealProjectFile {
        folder: PathBuf,
        path: String,
    },
    /// 在 Islet 里开始一个新聊天，答复里有编号。
    NewChat {
        folder: PathBuf,
        mode: PermissionMode,
        /// 第一句话，可以为空。
        prompt: String,
    },
    /// 一次提交对应一个请求编号。同一编号即使重发也只会启动一次。
    StartChat {
        #[serde(rename = "requestId")]
        request_id: String,
        folder: PathBuf,
        mode: PermissionMode,
        prompt: String,
        #[serde(default)]
        images: Vec<Image>,
        #[serde(default)]
        files: Vec<String>,
    },
    /// 不再接收这个编号的启动请求，核对已经到达的请求。
    CheckChat {
        #[serde(rename = "requestId")]
        request_id: String,
    },
    /// 在 Islet 里接着聊。已经开着时直接答复。
    OpenChat {
        chat: String,
    },
    /// 结束 Islet 里的会话，退出后才答复。聊天记录还在。
    EndChat {
        chat: String,
    },
    /// 连到 Islet 里的会话。之后这条连接持续发来画面和 `ScreenEvent`，并接收 `ScreenInput`。
    Attach {
        chat: String,
    },
    /// 登录 Islet 里的 Claude，登录完才答复。已经在登录时一起等。
    ///
    /// 登录页准备好时先答复一次 `SignInPage`。`open` 为真时已经由后台在 Islet 里打开，否则由界面打开。
    SignIn {
        open: bool,
    },
    /// Claude 要打开网页，例如登录页。只在 Islet 里打开，保证走指定端口。
    OpenPage {
        session: String,
        url: String,
    },
    /// 经过指定端口建立一条连接，确认它是能用的代理。
    TestProxy,
    /// 退出 Islet 里的登录，不影响 Mac 上原来的 Claude。
    SignOut,
    /// 在访达中显示。
    Reveal {
        file: PathBuf,
    },
    /// 启动器实测后的结果，界面显示最近一次的。
    Report {
        items: Vec<Checked>,
    },
    /// 最近一次的检查结果。
    LastCheck,
    VerifyLogin,
    /// 现在重新检查一遍，不启动 Claude。
    Check,
    /// 默认只读编译时记录的内核版本。用户选择检查时才查询稳定版历史。
    BrowserVersions {
        check: bool,
    },
    /// 已安装的 Claude Code 版本。
    ClaudeVersions,
    /// 查询官方最新版本，走指定端口。
    LatestClaude,
    /// 从官方地址下载并启用，下载完才答复。
    InstallClaude {
        version: String,
    },
    /// 启用本机已有的程序文件，例如应用自带的。
    AddClaude {
        version: String,
        file: PathBuf,
    },
    RollBackClaude,
    /// 终端命令现在能不能用。会先让它与设置一致，所以处理完冲突后再问一次即可。
    TerminalCommand,
    /// 按真实的启动步骤走一遍，不发送对话。
    TestLaunch,
    /// 在 Islet 里接着用。新版界面同时传入所见的会话编号，避免接回已变更的会话。
    Take {
        chat: String,
        #[serde(default)]
        session: Option<String>,
    },
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Opening {
    pub pid: i32,
    /// 启动时终端的环境，Claude 执行的命令沿用它。
    pub env: Env,
    pub limits: Limits,
    pub cwd: PathBuf,
    /// 参数里写明的聊天编号。从列表里选的要等 Claude 通知。
    pub chat: Option<String>,
    /// 所在的终端，会话被接走时在那里说明。
    pub tty: Option<PathBuf>,
    /// 不是对话，例如隔离检查和退出登录，不出现在会话列表里。
    pub hidden: bool,
}

/// Claude Code 的 hook 通过标准输入给出的内容，只取需要的。
#[derive(Debug, Deserialize, Serialize)]
pub struct ChatEvent {
    pub hook_event_name: String,
    pub session_id: String,
    pub cwd: PathBuf,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum TerminalCommand {
    Off,
    Ready,
    /// 已有同名文件，而且不是 Islet 建的，没有覆盖。
    Taken {
        file: PathBuf,
    },
    /// 命令已添加，但新开的终端找不到。`line` 是要加到 `file` 里的一行。
    NotFound {
        file: String,
        line: String,
    },
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SessionEnvironment {
    /// 旧版的正在运行会话还没有这两项，不能按当前设置猜测。
    #[serde(default, rename = "hostAlias", skip_serializing_if = "Option::is_none")]
    pub host_alias: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commands: Option<crate::config::Commands>,
    pub timezone: String,
    pub language: String,
    pub hide: crate::config::Hide,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SessionInfo {
    pub session: String,
    pub place: Place,
    pub chat: Option<String>,
    pub cwd: PathBuf,
    /// 开始时间，从 1970 年起的毫秒数。
    pub started: u64,
    /// 只包含启动时可公开的设置，旧记录未保存时不猜测。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub environment: Option<SessionEnvironment>,
    /// 只有在 Islet 里打开的才知道。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub activity: Option<Activity>,
    /// 打开时的权限模式。之后改过的以聊天记录为准。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<String>,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Activity {
    Running,
    /// 等用户确认。
    Waiting,
    /// 用户拒绝了，等下一句话。
    Declined,
    Done,
}

/// 会话画面里除了输出以外的消息。
#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ScreenEvent {
    /// 清空后按这个尺寸重新显示，接着会补发内容。
    Reset {
        cols: u16,
        rows: u16,
    },
    /// 之前有页面看过的内容补发完了。其中的查询（例如问底色）已经答复过，页面不能再答一次。
    Live,
    Resized {
        cols: u16,
        rows: u16,
    },
    /// 会话结束，之后不再有内容。
    Ended {
        code: i32,
    },
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ScreenInput {
    Type { text: String },
    Resize { cols: u16, rows: u16 },
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ChatInfo {
    pub chat: String,
    pub title: String,
    /// 开始聊天时所在的文件夹，接着聊时要回到这里。
    pub cwd: PathBuf,
    /// 最近一次使用，从 1970 年起的毫秒数。
    pub updated: u64,
    /// 上次的权限模式，接着聊时沿用。名称与 Claude Code 相同，可能不在 `PermissionMode` 里。
    pub mode: Option<String>,
}

/// 通知只需要知道哪个聊天异常退出，`id` 用于去重。
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct ChatFailure {
    pub chat: String,
    pub id: String,
}

/// 授权状态不包含身份或凭证数据。
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AuthState {
    #[default]
    Unknown,
    SignedOut,
    SignedIn,
    Expired,
    Unverified,
}

/// 界面需要的全部状态。
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    /// 老后台只有 `NewChat`，不能接收附件和核对创建结果。
    #[serde(default)]
    pub chat_receipts: bool,
    #[serde(default)]
    pub project_references: bool,
    #[serde(default)]
    pub file_inspection: bool,
    #[serde(default)]
    pub recent_failures: Vec<ChatFailure>,
    pub config: Config,
    /// 指定端口现在能不能连上。
    pub online: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proxy_usable: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proxy_tested_at: Option<u64>,
    pub signed_in: bool,
    #[serde(default)]
    pub auth_state: AuthState,
    #[serde(default)]
    pub check_error: bool,
    pub sessions: Vec<SessionInfo>,
    /// 最近的聊天，包括在 Orca、终端和 Mac 上原来的 Claude 里聊的。
    pub chats: Vec<ChatInfo>,
    /// 最近一次隔离检查。从来没有检查过时为空。
    pub checked: Vec<Checked>,
    pub checked_at: u64,
    pub version: String,
    /// `islet-claude` 的位置，Orca 里要填它。
    pub launcher: PathBuf,
    pub home: PathBuf,
    /// 浏览器的时区已经换成自定义的，所以 Mac 的时区由后台告诉界面。
    pub mac_timezone: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ReceiptState {
    Pending,
    Opened,
    Absent,
    Unknown,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Reply {
    State {
        state: Box<Snapshot>,
    },
    ProxyTested {
        usable: bool,
    },
    ChatOpened {
        chat: String,
    },
    ChatPreview {
        chat: String,
        question: String,
        answer: String,
        file: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        turn: Option<String>,
    },
    PromptDraft {
        prompt: String,
        folder: PathBuf,
    },
    ProjectFiles {
        files: Vec<ProjectFile>,
        limited: bool,
    },
    FileStatus {
        files: Vec<ProjectFile>,
    },
    ChatReceipt {
        state: ReceiptState,
        chat: Option<String>,
    },
    SignInPage {
        url: String,
    },
    /// `reachable` 表示指定端口现在能不能连上。
    Opened {
        session: String,
        egress: EgressAddress,
        config: Box<Config>,
        reachable: bool,
    },
    /// 要打开的聊天正在别处使用。
    InUse {
        place: Place,
    },
    Config {
        config: Box<Config>,
    },
    Sessions {
        sessions: Vec<SessionInfo>,
    },
    /// 从来没有检查过时为空。`at` 是从 1970 年起的毫秒数。
    Checked {
        items: Vec<Checked>,
        at: u64,
    },
    BrowserVersions {
        current: String,
        latest: Option<String>,
        behind: Option<usize>,
    },
    ClaudeVersions {
        versions: Versions,
    },
    LatestClaude {
        version: String,
    },
    TerminalCommand {
        command: TerminalCommand,
    },
    /// 不能启动时，`problem` 是终端里会显示的说明；可以启动时为空。
    LaunchTested {
        problem: Vec<String>,
    },
    Done,
    Failed {
        reason: String,
    },
}

/// Claude 使用的本机出口。端口和口令在后台重启后保持不变，已打开的会话不用重开。
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct EgressAddress {
    pub port: u16,
    pub token: String,
}

impl EgressAddress {
    pub const USER: &str = "islet";

    pub fn url(&self) -> String {
        format!("http://{}:{}@127.0.0.1:{}", Self::USER, self.token, self.port)
    }
}

/// 命令运行期间，islet-exec 发来的信号。
#[derive(Debug, Deserialize, Serialize)]
pub struct Signal {
    pub signal: i32,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    /// 命令已启动，附带进程组编号。后台服务意外退出时，islet-exec 靠它停掉命令。
    Started(i32),
    Exited(i32),
    Killed(i32),
    /// 命令没有启动，例如会话已结束。
    NotStarted,
    /// 后台服务重启过。原来终端的环境只存在内存里，没有它就不能保证和原来一样。
    Restarted,
}

/// 后台服务的限制比终端低（例如最多打开 256 个文件），所以沿用终端的。
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Limits {
    pub files: u64,
    pub processes: u64,
    pub umask: u16,
}
