//! 为 Claude Code 准备独立的配置目录、环境变量和启动设置。

use std::fs;
use std::io;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, symlink};
use std::path::{Path, PathBuf};

use serde_json::{Map, Value, json};

use crate::config::{Config, SYSTEM_TIMEZONE};
use crate::paths::Paths;
use crate::protocol::{EgressAddress, Env, SESSION_HOOK, SESSION_VAR, SOCKET_VAR};

/// 直接使用 `~/.claude` 里的内容：说明、技能，以及聊天记录和它附带的状态。
/// `projects` 里同时有项目记忆，`agent-memory` 是子智能体的记忆。
/// 对照官方的 claude-directory 文档；快捷键、主题等偏好不在其中，按 PRD 单独保存。
const SHARED: [&str; 12] = [
    "CLAUDE.md",
    "skills",
    "commands",
    "agents",
    "rules",
    "workflows",
    "output-styles",
    "projects",
    "agent-memory",
    "file-history",
    "tasks",
    "plans",
];
/// 外部 `settings.json` 里只取这几项。代理、密钥、登录方式等一律不读。
const OUTER_SETTINGS: [&str; 4] = ["hooks", "statusLine", "enabledPlugins", "extraKnownMarketplaces"];

/// 终端显示和查找程序必需的变量，其余的只有 Claude 执行的命令能用到。
const PASSED: &[&str] = &[
    "HOME",
    "USER",
    "LOGNAME",
    "PATH",
    "SHELL",
    "TMPDIR",
    "TERM",
    "COLORTERM",
    "TERM_PROGRAM",
    "TERM_PROGRAM_VERSION",
    "LC_TERMINAL",
    "TMUX",
    "TMUX_PANE",
    "NO_COLOR",
    "FORCE_COLOR",
    "EDITOR",
    "VISUAL",
];
/// 外部调用方只可调整这些运行选项。按前缀放行无法覆盖以后新增的认证和网络选项。
const OPTIONS: &[&str] = &[
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_MAX_OUTPUT_TOKENS",
    "CLAUDE_CODE_MAX_RETRIES",
    "CLAUDE_CODE_EFFORT_LEVEL",
    "CLAUDE_CODE_DISABLE_TERMINAL_TITLE",
    "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
    "CLAUDE_AGENT_SDK_VERSION",
    "CLAUDE_CODE_DISABLE_AUTO_MEMORY",
    "CLAUDE_CODE_ENABLE_TASKS",
    "MAX_THINKING_TOKENS",
    "BASH_DEFAULT_TIMEOUT_MS",
    "BASH_MAX_TIMEOUT_MS",
    "BASH_MAX_OUTPUT_LENGTH",
    "MCP_TIMEOUT",
    "MCP_TOOL_TIMEOUT",
    "ENABLE_TOOL_SEARCH",
];
/// CLI 设置与全局设置使用不同的白名单，不能通过 --settings 注入认证来源或改变启动目录。
const CALLER_SETTINGS: &[&str] = &[
    "env",
    "hooks",
    "statusLine",
    "model",
    "fastMode",
    "effortLevel",
    "alwaysThinkingEnabled",
    "outputStyle",
    "permissions",
    "includeCoAuthoredBy",
    "attribution",
    "spinnerVerbs",
    "spinnerTipsEnabled",
    "showTurnDuration",
];
const LOCALES: &str = "/usr/share/locale";

pub struct Launch<'a> {
    pub paths: &'a Paths,
    pub config: &'a Config,
    pub egress: &'a EgressAddress,
    pub session: &'a str,
    /// islet-exec 的位置。
    pub exec: &'a Path,
    /// 由 Islet 自己打开，不是在终端或 Orca 里。
    pub in_islet: bool,
}

/// 建好配置目录，并把共用内容链接过来。已有的文件一律不覆盖。
pub fn prepare_directory(paths: &Paths) -> io::Result<()> {
    let (own, shared) = (paths.claude(), paths.shared_claude());
    fs::DirBuilder::new().recursive(true).mode(0o700).create(&own)?;
    if !own.symlink_metadata()?.is_dir() || own.canonicalize()? == shared.canonicalize().unwrap_or_default() {
        return Err(io::Error::other("独立配置目录不能指向共用目录或软链接"));
    }
    // 终端、Orca 和隔离检查可以同时首次启动。只在准备目录时持锁，
    // 防止重复创建链接或另一个启动器读到只写了一半的账号文件。
    let directory = fs::File::open(&own)?;
    directory.lock()?;
    // 外部还没有这几个目录时先建好，否则聊天记录和记忆会存到这边，两边不一致。
    for name in ["projects", "agent-memory", "skills"] {
        fs::create_dir_all(shared.join(name))?;
    }
    for name in SHARED {
        link(&shared.join(name), &own.join(name))?;
    }
    let state = own.join(".claude.json");
    if !state.exists() {
        // 登录由 Islet 处理，主题跟随终端的底色，所以跳过 Claude Code 自己的首次引导。
        let mut file = fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(state)?;
        serde_json::to_writer(&mut file, &json!({ "hasCompletedOnboarding": true, "theme": "auto" }))?;
    }
    Ok(())
}

fn link(target: &Path, place: &Path) -> io::Result<()> {
    // 外部没有时先不链接，否则 Claude 新建同名目录会失败。
    if !target.exists() {
        return Ok(());
    }
    match fs::symlink_metadata(place) {
        Ok(existing) if existing.is_symlink() => {
            if fs::read_link(place)? == target {
                return Ok(());
            }
            fs::remove_file(place)?;
        }
        // 外部后来才有这个目录：空的可以换成链接，有内容的保留。
        Ok(existing) if existing.is_dir() && fs::remove_dir(place).is_ok() => {}
        Ok(_) => return Ok(()),
        Err(_) => {}
    }
    symlink(target, place)
}

/// 交给 Claude 的全部环境变量。从空白开始添加，没列出的一律不传。
pub fn environment(launch: &Launch, terminal: &Env) -> Env {
    let passed = |name: &str| PASSED.contains(&name) || OPTIONS.contains(&name);
    let mut env: Env = terminal
        .iter()
        .filter(|(name, _)| passed(name))
        .map(|(name, value)| (name.clone(), value.clone()))
        .collect();
    env.extend(pinned(launch));
    env
}

/// Islet 决定的变量。除了放进环境，还会写进启动设置，防止项目里的设置把它们改掉。
fn pinned(launch: &Launch) -> Env {
    let mut env = Env::new();
    let mut set = |name: &str, value: String| {
        env.insert(name.to_owned(), value);
    };
    for name in ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"] {
        set(name, launch.egress.url());
    }
    for name in ["NO_PROXY", "no_proxy"] {
        set(name, "localhost,127.0.0.1,::1".into());
    }
    for (name, value) in locale_env(launch.config) {
        set(&name, value);
    }
    if launch.config.hide.telemetry {
        for name in ["DISABLE_TELEMETRY", "DISABLE_ERROR_REPORTING"] {
            set(name, "1".into());
        }
    }
    // 版本由 Islet 管理，新版本要先通过隔离检查。
    for name in ["DISABLE_AUTOUPDATER", "DISABLE_INSTALLATION_CHECKS"] {
        set(name, "1".into());
    }
    // 仅为读取环境变量的程序提供别名，不改系统主机名或 Claude 的设备标识。
    if launch.config.has_host_alias() {
        set("HOSTNAME", launch.config.host_alias.clone());
        // 仅控制远程会话自动命名时的前缀，不启用 Remote Control。
        set("CLAUDE_REMOTE_CONTROL_SESSION_NAME_PREFIX", launch.config.host_alias.clone());
    }
    set("CLAUDE_CONFIG_DIR", display(launch.paths.claude()));
    set("CLAUDE_CODE_SHELL_PREFIX", display(launch.exec.to_owned()));
    // Claude 用它打开登录页等网页，再由后台转给 Islet，不会用到 Mac 的默认浏览器。
    set("BROWSER", display(launch.exec.to_owned()));
    set(SESSION_VAR, launch.session.to_owned());
    set(SOCKET_VAR, display(launch.paths.socket()));
    env
}

fn display(path: PathBuf) -> String {
    path.to_string_lossy().into_owned()
}

/// 设置里的时区和语言。Claude 始终使用；打开“命令也用这里的时区和语言”后，命令也使用。
pub fn locale_env(config: &Config) -> Env {
    let locale = locale(&config.language);
    let mut env = Env::from([("LANG".to_owned(), locale.clone()), ("LC_ALL".to_owned(), locale)]);
    // 跟随 Mac 时也写明名称，读不到时不设置，由系统决定。
    let zone =
        if config.timezone == SYSTEM_TIMEZONE { mac_timezone() } else { Some(config.timezone.clone()) };
    env.extend(zone.map(|zone| ("TZ".to_owned(), zone)));
    env
}

/// 只看有没有登录过的账号，不读取登录凭证。
pub fn saved_account(paths: &Paths) -> Option<String> {
    fs::read(paths.claude().join(".claude.json"))
        .ok()
        .and_then(|text| serde_json::from_slice::<Map<String, Value>>(&text).ok())
        .and_then(|state| {
            state
                .get("oauthAccount")?
                .get("accountUuid")?
                .as_str()
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
        })
}

pub fn signed_in(paths: &Paths) -> bool {
    saved_account(paths).is_some()
}

pub fn mac_timezone() -> Option<String> {
    let target = fs::read_link("/etc/localtime").ok()?;
    target.to_str()?.split_once("/zoneinfo/").map(|(_, name)| name.to_owned())
}

/// 系统没有对应的地区设置时用美国英语，避免 Claude 启动的程序报错。
fn locale(language: &str) -> String {
    let name = format!("{}.UTF-8", language.replace('-', "_"));
    if Path::new(LOCALES).join(&name).is_dir() { name } else { "en_US.UTF-8".into() }
}

/// 合并外部设置和命令行带来的设置（例如 Orca 传的 `--settings`）。
/// hooks 两边都保留；其余以命令行为准；Islet 决定的变量始终优先。
pub fn settings(launch: &Launch, given: Option<Value>) -> Value {
    let outer = fs::read(launch.paths.shared_claude().join("settings.json"))
        .ok()
        .and_then(|text| serde_json::from_slice::<Map<String, Value>>(&text).ok())
        .unwrap_or_default();
    let mut merged: Map<String, Value> =
        outer.into_iter().filter(|(key, _)| OUTER_SETTINGS.contains(&key.as_str())).collect();
    if let Some(Value::Object(given)) = given {
        for (key, mut value) in given {
            if !CALLER_SETTINGS.contains(&key.as_str()) {
                continue;
            }
            if key == "env"
                && let Some(vars) = value.as_object_mut()
            {
                vars.retain(|name, value| OPTIONS.contains(&name.as_str()) && value.is_string());
            }
            match (key.as_str(), merged.get_mut(&key)) {
                ("hooks", Some(Value::Object(hooks))) => add_hooks(hooks, value),
                _ => {
                    merged.insert(key, value);
                }
            }
        }
    }
    let env = merged.entry("env").or_insert_with(|| json!({}));
    if !env.is_object() {
        *env = json!({});
    }
    for (name, value) in pinned(launch) {
        env[name] = value.into();
    }
    // 每次开始或结束聊天时通知后台，才能知道哪个聊天正在哪里使用。
    let notify = json!([{ "hooks": [{ "type": "command", "command": SESSION_HOOK, "timeout": 10 }] }]);
    let hooks = merged.entry("hooks").or_insert_with(|| json!({}));
    if !hooks.is_object() {
        *hooks = json!({});
    }
    if let Value::Object(hooks) = hooks {
        add_hooks(hooks, json!({ "SessionStart": notify, "SessionEnd": notify }));
        if launch.in_islet {
            // 用来在标签页和会话列表上提醒，不影响 Claude 的确认框。
            add_hooks(hooks, json!({ "PermissionRequest": notify }));
        }
    }
    // claude-cli:// 链接仍由 Mac 上原来的 Claude 处理。
    merged.insert("disableDeepLinkRegistration".into(), "disable".into());
    Value::Object(merged)
}

fn add_hooks(hooks: &mut Map<String, Value>, more: Value) {
    let Value::Object(more) = more else { return };
    for (event, value) in more {
        match (hooks.get_mut(&event), value) {
            (Some(Value::Array(existing)), Value::Array(value)) => existing.extend(value),
            (_, value) => {
                hooks.insert(event, value);
            }
        }
    }
}

/// 参数里写明要接着聊的聊天编号。复制成新聊天（`--fork-session`）不算占用原来的。
pub fn chat(args: &[String]) -> Option<String> {
    let mut found = None;
    let mut args = args.iter().take_while(|arg| *arg != "--").peekable();
    while let Some(arg) = args.next() {
        let value = match arg.split_once('=') {
            Some(("--resume" | "--session-id", value)) => Some(value),
            None if matches!(arg.as_str(), "--resume" | "-r" | "--session-id") => {
                args.peek().map(|next| next.as_str())
            }
            None if arg == "--fork-session" => return None,
            _ => None,
        };
        found = value.filter(|value| is_chat_id(value)).map(str::to_lowercase).or(found);
    }
    found
}

/// 用 `-p` 时只输出结果，用在脚本里，不能停下来等用户。
pub fn is_interactive(args: &[String]) -> bool {
    let mut options = args.iter().take_while(|arg| *arg != "--");
    !options.any(|arg| matches!(arg.as_str(), "-p" | "--print"))
}

/// 聊天编号的格式是 8-4-4-4-12 位十六进制。
pub fn is_chat_id(text: &str) -> bool {
    text.split('-').map(str::len).eq([8, 4, 4, 4, 12])
        && text.chars().all(|char| char == '-' || char.is_ascii_hexdigit())
}

/// 从参数里取出 `--settings`，返回其余参数和设置内容。内容可以是 JSON，也可以是文件。
pub fn take_settings(args: Vec<String>) -> Result<(Vec<String>, Option<Value>), String> {
    let mut rest = Vec::with_capacity(args.len());
    let mut given = None;
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        let value = if arg == "--settings" {
            Some(args.next().ok_or("--settings 后面缺少内容")?)
        } else if arg == "--" {
            rest.push(arg);
            rest.extend(args);
            break;
        } else {
            arg.strip_prefix("--settings=").map(str::to_owned)
        };
        match value {
            Some(text) => given = Some(read_settings(&text)?),
            None => rest.push(arg),
        }
    }
    Ok((rest, given))
}

fn read_settings(text: &str) -> Result<Value, String> {
    let content = if text.trim_start().starts_with('{') {
        text.to_owned()
    } else {
        fs::read_to_string(text).map_err(|_| format!("读不到设置文件：{text}"))?
    };
    serde_json::from_str(&content).map_err(|error| format!("--settings 的内容格式不对：{error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(pairs: &[(&str, &str)]) -> Env {
        pairs.iter().map(|(name, value)| ((*name).into(), (*value).into())).collect()
    }

    fn with_launch(name: &str, test: impl FnOnce(&Launch)) {
        let home = std::env::temp_dir().join(format!("islet-claude-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&home);
        fs::create_dir_all(home.join(".claude")).unwrap();
        let paths = Paths { root: home.join(".islet"), home: home.clone() };
        let egress = EgressAddress { port: 4000, token: "口令".into() };
        let config = Config { host_alias: "Hazel".into(), ..Config::default() };
        let exec = Path::new("/app/islet-exec");
        test(&Launch {
            paths: &paths,
            config: &config,
            egress: &egress,
            session: "s1",
            exec,
            in_islet: false,
        });
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn only_needed_variables_reach_claude() {
        let terminal = env(&[
            ("PATH", "/bin"),
            ("TERM", "xterm"),
            ("TZ", "Asia/Shanghai"),
            ("LANG", "zh_CN.UTF-8"),
            ("HTTPS_PROXY", "http://mac:1"),
            ("ALL_PROXY", "socks5://mac:1"),
            ("AWS_SECRET_ACCESS_KEY", "x"),
            ("SSH_CONNECTION", "x"),
            ("HOSTNAME", "outer-host"),
            ("HOST", "outer-host"),
            ("ANTHROPIC_BASE_URL", "x"),
            ("CLAUDE_CODE_OAUTH_TOKEN", "x"),
            ("CLAUDE_CODE_USE_BEDROCK", "1"),
            ("CLAUDE_CODE_ENABLE_TELEMETRY", "1"),
            ("CLAUDE_CODE_SESSION_ID", "x"),
            ("CLAUDE_CODE_MAX_OUTPUT_TOKENS", "9000"),
            ("CLAUDE_CODE_ENTRYPOINT", "orca"),
        ]);
        with_launch("env", |launch| {
            let result = environment(launch, &terminal);
            for (name, value) in [
                ("PATH", "/bin"),
                ("TERM", "xterm"),
                ("TZ", "America/Los_Angeles"),
                ("LANG", "en_US.UTF-8"),
                ("HTTPS_PROXY", "http://islet:口令@127.0.0.1:4000"),
                ("CLAUDE_CODE_ENTRYPOINT", "orca"),
                ("CLAUDE_CODE_MAX_OUTPUT_TOKENS", "9000"),
                ("DISABLE_TELEMETRY", "1"),
                ("DISABLE_ERROR_REPORTING", "1"),
                ("HOSTNAME", "Hazel"),
                ("CLAUDE_REMOTE_CONTROL_SESSION_NAME_PREFIX", "Hazel"),
                (SESSION_VAR, "s1"),
            ] {
                assert_eq!(result.get(name).map(String::as_str), Some(value), "{name}");
            }
            for name in terminal.keys().filter(|name| {
                !["PATH", "TERM", "TZ", "LANG", "HTTPS_PROXY", "HOSTNAME"].contains(&name.as_str())
                    && !name.ends_with("_ENTRYPOINT")
                    && !name.ends_with("_OUTPUT_TOKENS")
            }) {
                assert!(!result.contains_key(name), "{name}");
            }
        });
    }

    #[test]
    fn merges_hooks_and_ignores_outer_network_and_keys() {
        with_launch("settings", |launch| {
            let outer = json!({
                "env": { "HTTPS_PROXY": "http://mac", "SECRET": "1" }, "apiKeyHelper": "x", "theme": "dark",
                "hooks": { "Stop": [{ "hooks": [1] }], "PreToolUse": [{ "hooks": [2] }] }
            });
            fs::write(launch.paths.shared_claude().join("settings.json"), outer.to_string()).unwrap();
            let given = json!({ "fastMode": false, "env": { "HTTPS_PROXY": "x", "A": "1" }, "hooks": { "Stop": [{ "hooks": [3] }] } });
            let merged = settings(launch, Some(given));
            assert_eq!(
                (&merged["hooks"]["Stop"], &merged["hooks"]["PreToolUse"]),
                (&json!([{ "hooks": [1] }, { "hooks": [3] }]), &json!([{ "hooks": [2] }]))
            );
            assert_eq!(merged["fastMode"], json!(false));
            assert!(merged["env"].get("A").is_none(), "未登记的调用方变量不会落盘");
            assert_eq!(merged["env"]["HTTPS_PROXY"], json!(launch.egress.url()));
            assert_eq!(merged["env"]["HOSTNAME"], "Hazel");
            assert_eq!(merged["env"]["CLAUDE_REMOTE_CONTROL_SESSION_NAME_PREFIX"], "Hazel");
            assert!(merged.get("apiKeyHelper").is_none() && merged.get("theme").is_none());
            assert!(merged["env"].get("SECRET").is_none());
            assert_eq!(merged["disableDeepLinkRegistration"], json!("disable"));
        });
    }

    #[test]
    fn explicit_settings_keep_compatible_options_without_importing_identity() {
        with_launch("caller", |launch| {
            let input = json!({"apiKeyHelper":"marker", "forceLoginMethod":"marker", "fastMode":false,
                "env":{"ANTHROPIC_API_KEY":"marker", "CLAUDE_CODE_EXTRA_HEADERS":"marker",
                    "ALL_PROXY":"marker", "CLAUDE_CODE_MAX_OUTPUT_TOKENS":"4000"}});
            let file = launch.paths.home.join("caller.json");
            fs::write(&file, input.to_string()).unwrap();
            for text in [input.to_string(), display(file)] {
                let (_, given) = take_settings(vec!["--settings".into(), text]).unwrap();
                let value = settings(launch, given);
                assert!(!value.to_string().contains("marker"));
                assert_eq!(value["env"]["CLAUDE_CODE_MAX_OUTPUT_TOKENS"], "4000");
                assert_eq!(value["fastMode"], false);
            }
        });
    }

    #[test]
    fn finds_the_chat_named_in_the_arguments() {
        const ID: &str = "11111111-2222-4333-8444-55555555abcd";
        let find = |args: &[&str]| chat(&args.iter().map(|arg| (*arg).to_owned()).collect::<Vec<_>>());
        for args in [
            &["-p", "--resume", ID][..],
            &["-r", ID, "你好"],
            &["--resume=11111111-2222-4333-8444-55555555ABCD"],
            &["--session-id", ID],
        ] {
            assert_eq!(find(args).as_deref(), Some(ID), "{args:?}");
        }
        for args in [
            &["--resume"][..],
            &["--resume", "分页"],
            &["--continue"],
            &["--resume", ID, "--fork-session"],
            &["--", "--resume", ID],
            &["-p", ID],
        ] {
            assert_eq!(find(args), None, "{args:?}");
        }
    }

    #[test]
    fn takes_settings_out_of_the_arguments() {
        let args = |list: &[&str]| list.iter().map(|arg| (*arg).to_owned()).collect::<Vec<_>>();
        let (rest, given) = take_settings(args(&["-p", "--settings", "{\"a\":1}", "hi"])).unwrap();
        assert_eq!((rest, given), (args(&["-p", "hi"]), Some(json!({ "a": 1 }))));
        let (rest, given) = take_settings(args(&["--settings={}", "--", "--settings", "x"])).unwrap();
        assert_eq!((rest, given), (args(&["--", "--settings", "x"]), Some(json!({}))));
        assert!(take_settings(args(&["--settings"])).is_err());
        assert!(take_settings(args(&["--settings", "/no/such/file"])).is_err());
    }

    #[test]
    fn prepares_one_directory_for_concurrent_launches() {
        with_launch("concurrent", |launch| {
            let ready = std::sync::Barrier::new(8);
            std::thread::scope(|scope| {
                for _ in 0..8 {
                    scope.spawn(|| {
                        ready.wait();
                        prepare_directory(launch.paths).unwrap();
                        let own = launch.paths.claude();
                        let data = fs::read(own.join(".claude.json")).unwrap();
                        let account: Value = serde_json::from_slice(&data).unwrap();
                        assert_eq!(account["hasCompletedOnboarding"], true);
                        for name in ["projects", "agent-memory", "skills"] {
                            assert_eq!(
                                fs::read_link(own.join(name)).unwrap(),
                                launch.paths.shared_claude().join(name)
                            );
                        }
                    });
                }
            });
        });
    }

    #[test]
    fn links_shared_content_without_touching_existing_files() {
        with_launch("links", |launch| {
            let (own, shared) = (launch.paths.claude(), launch.paths.shared_claude());
            fs::write(shared.join("CLAUDE.md"), "说明").unwrap();
            prepare_directory(launch.paths).unwrap();
            assert_eq!(fs::read_to_string(own.join("CLAUDE.md")).unwrap(), "说明");
            assert!(own.join("projects").is_symlink() && !own.join("agents").exists());
            assert!(!own.join("settings.json").exists());

            // 后来外部才新建了 agents；这边的 rules 已经有自己的内容。
            fs::create_dir_all(own.join("agents")).unwrap();
            fs::create_dir_all(own.join("rules")).unwrap();
            fs::write(own.join("rules/mine.md"), "x").unwrap();
            fs::write(own.join(".claude.json"), "{\"userID\":\"islet\"}").unwrap();
            for name in ["agents", "rules"] {
                fs::create_dir_all(shared.join(name)).unwrap();
            }
            prepare_directory(launch.paths).unwrap();
            assert!(own.join("agents").is_symlink());
            assert!(own.join("rules/mine.md").exists() && !own.join("rules").is_symlink());
            assert_eq!(fs::read_to_string(own.join(".claude.json")).unwrap(), "{\"userID\":\"islet\"}");
        });
    }
}
