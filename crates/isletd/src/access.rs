//! 同一用户下，按内核提供的对端身份区分应用、启动器和命令助手。
//! 会话编号可见于界面，不能把它当作授权凭证。
use crate::state::State;
use islet_core::protocol::Request;
use std::mem;
use std::os::unix::net::UnixStream;
#[cfg(debug_assertions)]
use std::path::Path;

#[derive(PartialEq, Eq, Debug)]
pub enum Peer {
    Browser,
    Launcher(i32),
    Bridge(i32),
    #[cfg(debug_assertions)]
    Driver,
}

fn descendant(mut child: i32, owner: i32) -> bool {
    for _ in 0..32 {
        if child == owner {
            return true;
        }
        if child <= 1 {
            return false;
        }
        let size = mem::size_of::<libc::proc_bsdinfo>() as i32;
        // SAFETY: 局部结构体的大小与系统接口一致，成功返回后才读取父进程编号。
        unsafe {
            let mut info: libc::proc_bsdinfo = mem::zeroed();
            if libc::proc_pidinfo(child, libc::PROC_PIDTBSDINFO, 0, (&raw mut info).cast(), size) != size {
                return false;
            }
            child = info.pbi_ppid as i32;
        }
    }
    false
}

impl Peer {
    pub fn identify(stream: &UnixStream, state: &State) -> Option<Self> {
        let (pid, path) = islet_core::peer::identity(stream)?;
        let helpers = state.launcher.parent()?;
        if path == state.launcher {
            return Some(Self::Launcher(pid));
        }
        if path == helpers.join("islet-exec") {
            return Some(Self::Bridge(pid));
        }
        if helpers.ends_with("Contents/Helpers")
            && crate::browser_origin::matches(pid, &path, &helpers.parent()?.join("MacOS/Islet"))
        {
            return Some(Self::Browser);
        }
        // 仅调试构建的临时测试目录可用测试驱动。正式包不存在这一分支。
        #[cfg(debug_assertions)]
        if fixture(&state.paths.root) {
            if path.file_name().is_some_and(|n| n == "node" || n == "Islet") {
                return Some(Self::Browser);
            }
            if std::env::var("ISLET_TEST_DRIVER").ok().and_then(|v| v.parse().ok()) == Some(pid) {
                return Some(Self::Driver);
            }
        }
        None
    }

    pub fn allows(&self, request: &Request, state: &State) -> bool {
        use Request as R;
        match request {
            R::Exec { session, .. } | R::ChatEvent { session, .. } | R::OpenPage { session, .. } => {
                let Self::Bridge(pid) = self else {
                    return false;
                };
                let Some(owner) = state.sessions.pid(session) else {
                    return false;
                };
                #[cfg(debug_assertions)]
                if fixture(&state.paths.root) && std::env::var_os("ISLET_TEST_DRIVER").is_some() {
                    return true;
                }
                descendant(*pid, owner)
            }
            R::Open(opening) => {
                #[cfg(debug_assertions)]
                if self == &Self::Driver {
                    return true;
                }
                self == &Self::Launcher(opening.pid)
            }
            R::Given { .. } | R::Report { .. } | R::VerifyLogin => {
                #[cfg(debug_assertions)]
                if self == &Self::Driver {
                    return matches!(request, R::Given { .. });
                }
                matches!(self, Self::Launcher(_))
            }
            R::SignIn { open: true } => matches!(self, Self::Launcher(_)),
            R::AddClaude { .. } => cfg!(debug_assertions) && self == &Self::Browser,
            R::ReadConfig
            | R::ChangeConfig { .. }
            | R::RegenerateHostAlias { .. }
            | R::Sessions
            | R::Watch
            | R::PeekChat { .. }
            | R::ReusePrompt { .. }
            | R::ProjectFiles { .. }
            | R::CheckProjectFiles { .. }
            | R::RevealProjectFile { .. }
            | R::NewChat { .. }
            | R::StartChat { .. }
            | R::CheckChat { .. }
            | R::OpenChat { .. }
            | R::EndChat { .. }
            | R::Attach { .. }
            | R::SignIn { open: false }
            | R::TestProxy
            | R::SignOut
            | R::Reveal { .. }
            | R::LastCheck
            | R::Check
            | R::BrowserVersions { .. }
            | R::ClaudeVersions
            | R::LatestClaude
            | R::InstallClaude { .. }
            | R::RollBackClaude
            | R::TerminalCommand
            | R::TestLaunch
            | R::Take { .. } => self == &Self::Browser,
        }
    }
}

#[cfg(debug_assertions)]
fn fixture(root: &Path) -> bool {
    root.strip_prefix("/private/tmp")
        .ok()
        .and_then(|p| p.iter().next())
        .and_then(|v| v.to_str())
        .is_some_and(|s| s.starts_with("islet-"))
}
