//! 隔离检查：PRD 里的 8 项，全部靠实际读取、连接和执行得出结论。
//! 启动 Claude 前和界面里的“重新检查”用的是同一段代码。

use crate::config::{Config, SYSTEM_TIMEZONE};
use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::Path;
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};

use crate::paths::Paths;
use crate::probe;
use crate::protocol::Env;
use crate::sandbox::Rules;

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Item {
    Network,
    Device,
    OsVersion,
    GitUser,
    Locale,
    Identity,
    Shared,
    Commands,
}

impl Item {
    pub const fn title(self) -> &'static str {
        match self {
            Self::Network => "只能通过指定端口上网",
            Self::Device => "读不到真实主机名、序列号、硬件 UUID 和网卡",
            Self::OsVersion => "看不到系统版本",
            Self::GitUser => "看不到 Git 用户名",
            Self::Locale => "时区和语言与设置一致",
            Self::Identity => "登录和设备标识是单独一份",
            Self::Shared => "能读取技能、说明和记忆",
            Self::Commands => "命令能在 Mac 上执行",
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    Pass,
    Fail,
    /// 设置里没有打开，不算失败。
    Off,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Checked {
    pub item: Item,
    pub outcome: Outcome,
}

pub const ITEMS: [Item; 8] = [
    Item::Network,
    Item::Device,
    Item::OsVersion,
    Item::GitUser,
    Item::Locale,
    Item::Identity,
    Item::Shared,
    Item::Commands,
];

pub fn complete(items: &[Checked]) -> bool {
    items.len() == ITEMS.len()
        && ITEMS.iter().all(|expected| {
            items.iter().any(|row| {
                row.item == *expected
                    && (row.outcome != Outcome::Off || matches!(row.item, Item::OsVersion | Item::GitUser))
            })
        })
}

// 既检查读不到外层偏好，也核对真正交给 exec 的时区和语言，不能让未知地区静默回落后亮绿灯。
fn locale_matches(config: &Config, env: &Env) -> bool {
    let expected = format!("{}.UTF-8", config.language.replace('-', "_"));
    let zone = if config.timezone == SYSTEM_TIMEZONE {
        crate::claude::mac_timezone()
    } else {
        Some(config.timezone.clone())
    };
    zone.is_some()
        && env.get("TZ") == zone.as_ref()
        && env.get("LANG") == Some(&expected)
        && env.get("LC_ALL") == Some(&expected)
}

fn independent(paths: &Paths, env: &Env) -> bool {
    let dir = paths.claude();
    env.get("CLAUDE_CONFIG_DIR").is_some_and(|value| Path::new(value) == dir)
        && dir.symlink_metadata().is_ok_and(|info| info.is_dir())
        && dir.join(".claude.json").symlink_metadata().is_ok_and(|info| info.is_file() && info.nlink() == 1)
        && dir.canonicalize().ok() != paths.shared_claude().canonicalize().ok()
}

/// 必须在进入受限区之后调用。`rules` 是设置要求的限制，不是实际加上的。
pub fn run(paths: &Paths, rules: Rules, exec: &Path, env: &Env, config: &Config) -> Vec<Checked> {
    let hidden = |on: bool, leaks: probe::Leaks| match (on, leaks.is_empty()) {
        (false, _) => Outcome::Off,
        (true, true) => Outcome::Pass,
        (true, false) => Outcome::Fail,
    };
    let works = |ok: bool| if ok { Outcome::Pass } else { Outcome::Fail };
    [
        (Item::Network, hidden(rules.network, probe::network())),
        (
            Item::Device,
            works(
                probe::device().is_empty()
                    && config.has_host_alias()
                    && env.get("HOSTNAME") == Some(&config.host_alias),
            ),
        ),
        (Item::OsVersion, hidden(rules.os_version, probe::os_version())),
        (Item::GitUser, hidden(rules.git_user, probe::git_user(&paths.home))),
        (Item::Locale, works(probe::locale(&paths.home, rules).is_empty() && locale_matches(config, env))),
        (Item::Identity, works(probe::outer_identity(&paths.home).is_empty() && independent(paths, env))),
        (Item::Shared, works(reads_shared(paths))),
        (Item::Commands, works(runs_commands(exec, env))),
    ]
    .map(|(item, outcome)| Checked { item, outcome })
    .into()
}

pub fn failed(report: &[Checked]) -> Vec<&'static str> {
    report.iter().filter(|line| line.outcome == Outcome::Fail).map(|line| line.item.title()).collect()
}

/// 从 Claude 的配置目录读取，确认得到的就是 `~/.claude` 里的那一份。没有全局说明时只看目录。
fn reads_shared(paths: &Paths) -> bool {
    let (own, shared) = (paths.claude(), paths.shared_claude());
    let same = |name: &str| {
        let place = own.join(name);
        fs::canonicalize(&place)
            .ok()
            .is_some_and(|real| fs::canonicalize(shared.join(name)).ok() == Some(real))
    };
    let folders =
        ["skills", "projects"].iter().all(|name| same(name) && fs::read_dir(own.join(name)).is_ok());
    let guide = "CLAUDE.md";
    folders && (!shared.join(guide).exists() || same(guide) && fs::read(own.join(guide)).is_ok())
}

/// 走一遍真实的执行路径。受限区里读不到系统的时区文件，读得到说明命令确实在外面执行。
fn runs_commands(exec: &Path, env: &Env) -> bool {
    let mut command = Command::new(exec);
    command.arg("test -r /etc/localtime && echo islet-ok").env_clear().envs(env);
    command.stdin(Stdio::null()).stderr(Stdio::null());
    command.output().is_ok_and(|output| output.status.success() && output.stdout == b"islet-ok\n")
}
