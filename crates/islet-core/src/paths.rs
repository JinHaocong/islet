//! 所有文件位置只在这里定义。

use std::env;
use std::path::PathBuf;

/// `root` 是 Islet 自己的目录，`home` 是用户目录。测试时两者都可以换成临时目录。
#[derive(Clone, Debug)]
pub struct Paths {
    pub home: PathBuf,
    pub root: PathBuf,
}

impl Paths {
    pub fn from_env() -> Option<Self> {
        let home = PathBuf::from(env::var_os("HOME")?);
        let root = env::var_os("ISLET_HOME").map_or_else(|| home.join(".islet"), PathBuf::from);
        Some(Self { home, root })
    }

    pub fn config(&self) -> PathBuf {
        self.root.join("config.json")
    }

    /// 只放套接字、端口等运行状态，退出后可以删除。
    pub fn run(&self) -> PathBuf {
        self.root.join("run")
    }

    pub fn socket(&self) -> PathBuf {
        self.run().join("isletd.sock")
    }

    /// 正在使用的会话，后台意外退出后靠它认回。不含环境变量。
    pub fn sessions(&self) -> PathBuf {
        self.run().join("sessions.json")
    }

    /// 会话启动时合并好的设置，含出口口令，会话结束后删除。
    pub fn session_settings(&self, session: &str) -> PathBuf {
        self.run().join(format!("settings-{session}.json"))
    }

    /// Islet 专用的 Claude 配置目录：设备标识和偏好在这里，与 `~/.claude` 分开。
    pub fn claude(&self) -> PathBuf {
        self.root.join("claude")
    }

    pub fn versions(&self) -> PathBuf {
        self.root.join("versions")
    }

    pub fn logs(&self) -> PathBuf {
        self.root.join("logs")
    }

    /// Mac 上原来的 Claude 目录。技能、说明、记忆和聊天记录直接用这里的。
    pub fn shared_claude(&self) -> PathBuf {
        self.home.join(".claude")
    }
}
