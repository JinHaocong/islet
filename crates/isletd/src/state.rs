//! 后台服务共用的状态：设置、网络出口和会话。

use std::env;
use std::fs;
use std::io;
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::Duration;

use islet_core::config::{Config, ConfigError, Proxy};
use islet_core::host_alias;
use islet_core::paths::Paths;
use islet_core::protocol::EgressAddress;
use serde_json::Value;
use tokio::net::TcpListener;
use tokio::sync::watch;

use crate::account::SignIn;
use crate::checks::Checks;
use crate::egress::{self, Egress};
use crate::history::History;
use crate::server::random_id;
use crate::sessions::Sessions;
use crate::terminals::Terminals;
use crate::updates::Changes;

#[derive(Default)]
struct ProxyTest {
    revision: u64,
    last: Option<(bool, u64)>,
}

pub struct State {
    pub paths: Paths,
    pub sessions: Sessions,
    pub terminals: Terminals,
    pub sign_in: SignIn,
    pub verification: crate::account::Verification,
    proxy_test: Mutex<ProxyTest>,
    pub checks: Checks,
    pub saving: Mutex<()>,
    pub changing_command: Mutex<()>,
    /// 同一时间只安装或退回一个版本。
    pub changing_claude: Mutex<()>,
    pub egress: EgressAddress,
    pub changes: Changes,
    pub history: History,
    /// 应用内的 `islet-claude`，软链接已经解开。
    pub launcher: PathBuf,
    config: Mutex<Config>,
    proxy: watch::Sender<Proxy>,
}

impl State {
    pub fn start(paths: Paths) -> io::Result<Arc<Self>> {
        let mut config = Config::load(&paths.config())
            .map_err(|error| io::Error::other(format!("设置文件有错误，没有启动：{error:?}")))?;
        // 只有取得后台监听权的进程会走到这里。升级旧资料时只生成一次，落盘成功后才提供给会话。
        if config.host_alias.is_empty() {
            config.host_alias = host_alias::generate("");
            config.save(&paths.config()).map_err(|_| io::Error::other("无法保存主机别名"))?;
        }
        let (proxy, receiver) = watch::channel(config.proxy);
        let egress = start_egress(&paths.run().join("egress.json"), receiver)?;
        Ok(Arc::new(Self {
            paths,
            sessions: Sessions::default(),
            terminals: Terminals::default(),
            sign_in: SignIn::default(),
            verification: Default::default(),
            proxy_test: Mutex::default(),
            checks: Checks::default(),
            saving: Mutex::new(()),
            changing_command: Mutex::new(()),
            changing_claude: Mutex::new(()),
            egress,
            changes: Changes::default(),
            history: History::default(),
            launcher: fs::canonicalize(env::current_exe()?)?.with_file_name("islet-claude"),
            config: Mutex::new(config),
            proxy,
        }))
    }

    pub fn config(&self) -> Config {
        self.config.lock().unwrap_or_else(PoisonError::into_inner).clone()
    }

    pub fn launch_config(&self) -> (Config, crate::checks::Ticket) {
        let config = self.config.lock().unwrap_or_else(PoisonError::into_inner);
        (config.clone(), self.checks.ticket())
    }

    pub fn proxy_subscription(&self) -> watch::Receiver<Proxy> {
        self.proxy.subscribe()
    }

    pub fn proxy_check(&self, client: &std::os::unix::net::UnixStream) -> bool {
        let (target, request) = {
            let mut test = self.proxy_test.lock().unwrap_or_else(PoisonError::into_inner);
            test.revision += 1;
            (self.proxy_subscription(), test.revision)
        };
        let usable = egress::usable(&target, client);
        let mut test = self.proxy_test.lock().unwrap_or_else(PoisonError::into_inner);
        if target.has_changed().unwrap_or(true) || islet_core::wire::is_closed(client) {
            return false;
        }
        // 两个标签页可同时实测同一端口，各自接收真实结果，只有最新请求发布全局状态。
        if test.revision == request {
            let previous = test.last.map_or(0, |(_, at)| at);
            test.last = Some((usable, crate::sessions::now().max(previous + 1)));
        }
        usable
    }

    pub fn proxy_result(&self, proxy: Proxy, listening: bool) -> Option<(bool, u64)> {
        let config = self.config.lock().unwrap_or_else(PoisonError::into_inner);
        if config.proxy != proxy {
            return None;
        }
        let mut test = self.proxy_test.lock().unwrap_or_else(PoisonError::into_inner);
        if !listening && matches!(test.last, Some((true, _))) {
            test.last = None;
        }
        test.last
    }

    pub fn regenerate_host_alias(&self, previous: &str) -> Result<Config, ConfigError> {
        let mut config = self.config.lock().unwrap_or_else(PoisonError::into_inner);
        if previous != config.host_alias {
            return Err(ConfigError::HostAlias);
        }
        let next = Config { host_alias: host_alias::generate(previous), ..config.clone() };
        next.save(&self.paths.config())?;
        self.checks.invalidate();
        *config = next.clone();
        Ok(next)
    }

    /// 先保存成功，再让新设置生效；端口有变化时，旧端口上的连接随即断开。
    pub fn change_config(&self, patch: &Value) -> Result<Config, ConfigError> {
        let mut config = self.config.lock().unwrap_or_else(PoisonError::into_inner);
        let next = config.patched(patch)?;
        next.save(&self.paths.config())?;
        if config.proxy != next.proxy
            || config.timezone != next.timezone
            || config.language != next.language
            || config.hide != next.hide
            || config.commands != next.commands
        {
            self.checks.invalidate();
        }
        if config.proxy != next.proxy {
            let mut test = self.proxy_test.lock().unwrap_or_else(PoisonError::into_inner);
            test.revision += 1;
            test.last = None;
            self.proxy.send_replace(next.proxy);
        }
        *config = next.clone();
        Ok(next)
    }
}

/// 只看端口有没有程序在监听，不经过它访问任何网站。
pub fn reachable(proxy: Proxy) -> bool {
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, proxy.port));
    TcpStream::connect_timeout(&address, Duration::from_secs(1)).is_ok()
}

fn start_egress(file: &Path, proxy: watch::Receiver<Proxy>) -> io::Result<EgressAddress> {
    let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build()?;
    let saved = fs::read(file).ok().and_then(|text| serde_json::from_slice::<EgressAddress>(&text).ok());
    let bind = |port| runtime.block_on(TcpListener::bind((Ipv4Addr::LOCALHOST, port)));
    // 沿用上次的端口，这样后台重启后，还开着的会话能继续上网。被占用时才换新的。
    let (listener, token) = match saved.and_then(|saved| Some((bind(saved.port).ok()?, saved.token))) {
        Some(reused) => reused,
        None => (bind(0)?, random_id()?),
    };
    let address = EgressAddress { port: listener.local_addr()?.port(), token };
    let options = fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(file)?;
    serde_json::to_writer(options, &address)?;

    let authorization = egress::authorization(EgressAddress::USER, &address.token);
    thread::spawn(move || {
        runtime.block_on(egress::serve(listener, Arc::new(Egress { proxy, authorization })));
    });
    Ok(address)
}
