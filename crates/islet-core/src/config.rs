//! `~/.islet/config.json`：读取、校验和保存。只有 isletd 写入，其他进程只读。

use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// 时区写成这个值时跟随 Mac。
pub const SYSTEM_TIMEZONE: &str = "system";
const ZONEINFO: &str = "/usr/share/zoneinfo";

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ProxyKind {
    Http,
    Socks5,
}

/// 地址固定为 127.0.0.1，所以只保存类型和端口。
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Proxy {
    pub kind: ProxyKind,
    pub port: u16,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Hide {
    pub os_version: bool,
    pub git_user: bool,
    pub telemetry: bool,
    pub gpu: bool,
}

impl Default for Hide {
    fn default() -> Self {
        Self { os_version: true, git_user: false, telemetry: true, gpu: true }
    }
}

/// Claude 执行的命令默认与 Mac 完全一致，两项都要用户主动打开。
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Commands {
    pub use_locale: bool,
    pub hide_device: bool,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PermissionMode {
    Default,
    AcceptEdits,
    Plan,
    BypassPermissions,
}

impl PermissionMode {
    /// Claude Code 的参数 `--permission-mode` 使用的名称。
    pub const fn name(self) -> &'static str {
        match self {
            Self::Default => "default",
            Self::AcceptEdits => "acceptEdits",
            Self::Plan => "plan",
            Self::BypassPermissions => "bypassPermissions",
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum OnClose {
    Ask,
    Keep,
    End,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    Light,
    Dark,
    System,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum UiLanguage {
    Zh,
    En,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub proxy: Proxy,
    pub timezone: String,
    pub language: String,
    /// 每份 Islet 资料首次启动时由后台生成，不使用机器信息或 Claude 账号作为种子。
    pub host_alias: String,
    pub ui_language: UiLanguage,
    pub theme: Theme,
    pub hide: Hide,
    pub commands: Commands,
    pub permission_mode: PermissionMode,
    pub on_close: OnClose,
    pub terminal_command: bool,
    /// 首次设置完成前不启动 Claude，避免用到没确认过的端口。
    pub setup_done: bool,
    /// 新版本写入、当前版本不认识的字段。原样保留，退回旧版后再升级不会丢设置。
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            proxy: Proxy { kind: ProxyKind::Http, port: 7890 },
            timezone: "America/Los_Angeles".into(),
            language: "en-US".into(),
            host_alias: String::new(),
            ui_language: UiLanguage::Zh,
            theme: Theme::System,
            hide: Hide::default(),
            commands: Commands::default(),
            permission_mode: PermissionMode::Default,
            on_close: OnClose::Ask,
            terminal_command: true,
            setup_done: false,
            extra: Map::new(),
        }
    }
}

/// 界面按类型给出说明，所以这里不写文案。
#[derive(Debug)]
pub enum ConfigError {
    Port,
    Timezone,
    Language,
    HostAlias,
    /// 内容不是有效的设置，附带位置说明。
    Format(serde_json::Error),
    Io(io::Error),
}

impl From<io::Error> for ConfigError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<serde_json::Error> for ConfigError {
    fn from(error: serde_json::Error) -> Self {
        Self::Format(error)
    }
}

impl Config {
    /// 文件不存在时用默认值。文件损坏时报错，不悄悄换成默认值。
    pub fn load(path: &Path) -> Result<Self, ConfigError> {
        let text = match fs::read(path) {
            Ok(text) => text,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(error) => return Err(error.into()),
        };
        let config: Self = serde_json::from_slice(&text)?;
        // 只允许首次引导使用默认端口。已完成设置的资料丢失整个 proxy 字段时也要停止。
        if config.setup_done
            && !serde_json::from_slice::<std::collections::BTreeMap<String, serde::de::IgnoredAny>>(&text)?
                .contains_key("proxy")
        {
            return Err(ConfigError::Port);
        }
        config.validate()?;
        Ok(config)
    }

    pub fn has_host_alias(&self) -> bool {
        crate::host_alias::valid(&self.host_alias)
    }

    pub fn validate(&self) -> Result<(), ConfigError> {
        if !self.host_alias.is_empty() && !self.has_host_alias() {
            return Err(ConfigError::HostAlias);
        }
        if self.proxy.port == 0 {
            return Err(ConfigError::Port);
        }
        if self.timezone != SYSTEM_TIMEZONE && !is_timezone(&self.timezone) {
            return Err(ConfigError::Timezone);
        }
        if !is_language(&self.language) {
            return Err(ConfigError::Language);
        }
        Ok(())
    }

    /// 合并界面传来的部分改动。对象逐层合并，其余直接替换；校验不通过时原设置不变。
    pub fn patched(&self, patch: &Value) -> Result<Self, ConfigError> {
        // 普通设置及旧页面的整份回写都不能轮换主机别名。
        if patch.get("hostAlias").is_some() {
            return Err(ConfigError::HostAlias);
        }
        let mut value = serde_json::to_value(self)?;
        merge(&mut value, patch);
        if !matches!(value.pointer("/proxy/port").and_then(Value::as_u64), Some(1..=65535)) {
            return Err(ConfigError::Port);
        }
        let next: Self = serde_json::from_value(value)?;
        next.validate()?;
        Ok(next)
    }

    /// 先写临时文件并落盘，再改名替换。中途断电时，原文件仍完整。
    pub fn save(&self, path: &Path) -> Result<(), ConfigError> {
        self.validate()?;
        let dir = path.parent().ok_or_else(|| io::Error::other("设置文件没有上级目录"))?;
        fs::DirBuilder::new().recursive(true).mode(0o700).create(dir)?;
        let temp = path.with_extension(format!("tmp.{}", std::process::id()));
        let written = write_private(&temp, &serde_json::to_vec_pretty(self)?)
            .and_then(|()| fs::rename(&temp, path))
            .and_then(|()| File::open(dir)?.sync_all());
        if written.is_err() {
            let _ = fs::remove_file(&temp);
        }
        Ok(written?)
    }
}

fn write_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(path)?;
    file.write_all(bytes)?;
    file.write_all(b"\n")?;
    file.sync_all()
}

fn merge(target: &mut Value, patch: &Value) {
    match (target, patch) {
        (Value::Object(target), Value::Object(patch)) => {
            for (key, value) in patch {
                merge(target.entry(key.clone()).or_insert(Value::Null), value);
            }
        }
        (target, patch) => *target = patch.clone(),
    }
}

/// 名称必须在系统时区库里。先限制字符，避免 `../` 之类的路径。
fn is_timezone(name: &str) -> bool {
    let clean = name.split('/').all(|part| {
        !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'+'))
    });
    clean && Path::new(ZONEINFO).join(name).is_file()
}

/// 语言标签，例如 `en`、`en-US`、`zh-Hant-TW`。
fn is_language(tag: &str) -> bool {
    let mut parts = tag.split('-');
    let primary = parts.next().unwrap_or_default();
    (2..=3).contains(&primary.len())
        && primary.bytes().all(|b| b.is_ascii_lowercase())
        && parts.all(|part| (2..=8).contains(&part.len()) && part.bytes().all(|b| b.is_ascii_alphanumeric()))
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;

    use serde_json::json;

    use super::*;

    struct Temp(PathBuf);
    impl Temp {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("islet-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            Self(dir)
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn defaults_match_the_prd() {
        let config = Config::default();
        assert!(config.terminal_command && !config.hide.git_user);
        assert!(config.hide.os_version && config.hide.telemetry && config.hide.gpu);
        assert!(!config.commands.use_locale && !config.commands.hide_device);
        assert_eq!(config.on_close, OnClose::Ask);
        config.validate().unwrap();
    }

    #[test]
    fn aliases_are_restricted_and_cannot_be_set_by_a_patch() {
        let original = Config { host_alias: "islet-ffeeddcc00112233".into(), ..Config::default() };
        assert!(original.has_host_alias());
        for value in [
            "my-mac",
            "Hazel123",
            "Alice\n",
            "islet-1234",
            "islet-ffeeddcc0011223g",
            "islet-ffeeddcc00112233\n",
        ] {
            let config = Config { host_alias: value.into(), ..original.clone() };
            assert!(matches!(config.validate(), Err(ConfigError::HostAlias)));
        }
        assert!(matches!(
            original.patched(&json!({"hostAlias":"islet-2233445566778899"})),
            Err(ConfigError::HostAlias)
        ));
        assert_eq!(
            original.patched(&json!({"hide":{"telemetry":false}})).unwrap().host_alias,
            original.host_alias
        );
    }

    #[test]
    fn rejects_bad_values_and_keeps_the_original() {
        let config = Config::default();
        for port in [json!(0), json!(65536), json!(-1), json!("80"), json!(null)] {
            let result = config.patched(&json!({ "proxy": { "port": port } }));
            assert!(matches!(result, Err(ConfigError::Port)), "{port}");
        }
        for zone in ["", "Mars/Base", "../../etc/passwd", "/etc/passwd", "Asia", "Asia/"] {
            let result = config.patched(&json!({ "timezone": zone }));
            assert!(matches!(result, Err(ConfigError::Timezone)), "{zone}");
        }
        for language in ["", "e", "EN-us", "en_US", "en-US;q=1", "en-"] {
            let result = config.patched(&json!({ "language": language }));
            assert!(matches!(result, Err(ConfigError::Language)), "{language}");
        }
        assert_eq!(config, Config::default());
    }

    #[test]
    fn patch_only_touches_given_fields() {
        let next = Config::default()
            .patched(
                &json!({ "proxy": { "kind": "socks5" }, "hide": { "gitUser": true }, "timezone": "system" }),
            )
            .unwrap();
        assert_eq!(next.proxy, Proxy { kind: ProxyKind::Socks5, port: 7890 });
        assert!(next.hide.git_user && next.hide.os_version);
        assert_eq!(next.timezone, SYSTEM_TIMEZONE);
    }

    #[test]
    fn saves_privately_and_keeps_unknown_fields() {
        let temp = Temp::new("save");
        let path = temp.0.join("config.json");
        let config = Config::default().patched(&json!({ "future": { "a": 1 } })).unwrap();
        config.save(&path).unwrap();
        assert_eq!(Config::load(&path).unwrap(), config);
        assert_eq!(config.extra["future"], json!({ "a": 1 }));
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(fs::read_dir(&temp.0).unwrap().count(), 1, "不留下临时文件");
    }

    #[test]
    fn missing_file_uses_defaults_but_broken_file_is_an_error() {
        let temp = Temp::new("broken");
        let path = temp.0.join("config.json");
        assert_eq!(Config::load(&path).unwrap(), Config::default());
        fs::create_dir_all(&temp.0).unwrap();
        fs::write(&path, "{\"proxy\":").unwrap();
        assert!(matches!(Config::load(&path), Err(ConfigError::Format(_))));
        assert_eq!(fs::read_to_string(&path).unwrap(), "{\"proxy\":", "损坏的文件不覆盖");
    }

    #[test]
    fn configured_profile_must_not_invent_a_proxy() {
        let temp = Temp::new("confirmed-proxy");
        let path = temp.0.join("config.json");
        fs::create_dir_all(&temp.0).unwrap();
        for broken in [
            r#"{"setupDone":true}"#,
            r#"{"setupDone":true,"proxy":{"port":6154}}"#,
            r#"{"setupDone":true,"proxy":{"kind":"other","port":6154}}"#,
        ] {
            fs::write(&path, broken).unwrap();
            assert!(Config::load(&path).is_err());
            assert_eq!(fs::read_to_string(&path).unwrap(), broken);
        }
    }

    #[test]
    fn interrupted_write_leaves_the_old_file() {
        let temp = Temp::new("interrupted");
        let path = temp.0.join("config.json");
        Config::default().save(&path).unwrap();
        fs::write(path.with_extension("tmp.1"), "{\"pro").unwrap();
        assert_eq!(Config::load(&path).unwrap(), Config::default());
    }
}
