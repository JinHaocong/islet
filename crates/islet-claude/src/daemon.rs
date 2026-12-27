//! 与后台服务通信。

use std::io;
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::time::Duration;

use islet_core::paths::Paths;
use islet_core::protocol::{Reply, Request};
use islet_core::{peer, service, wire};

const REPLY_TIMEOUT: Duration = Duration::from_secs(5);

pub fn connect(paths: &Paths, program: &Path) -> io::Result<UnixStream> {
    let stream = peer::daemon(service::connect(paths, program)?)?;
    stream.set_read_timeout(Some(REPLY_TIMEOUT))?;
    Ok(stream)
}

pub fn ask(stream: &UnixStream, request: &Request) -> io::Result<Reply> {
    wire::send(stream, request)?;
    next(stream)
}

fn next(stream: &UnixStream) -> io::Result<Reply> {
    wire::receive(stream)?.ok_or_else(|| io::ErrorKind::UnexpectedEof.into())
}

/// 请后台打开登录页，打开后调用 `opened`，再等到登录有结果。
/// 可能要几分钟，所以单独用一条连接，也不限制等待时间。
pub fn sign_in(paths: &Paths, opened: impl FnOnce()) -> io::Result<Reply> {
    let stream = peer::daemon(UnixStream::connect(paths.socket())?)?;
    let reply = ask(&stream, &Request::SignIn { open: true })?;
    if matches!(reply, Reply::SignInPage { .. }) {
        opened();
        return next(&stream);
    }
    Ok(reply)
}
