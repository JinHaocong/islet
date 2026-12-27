//! Claude 的网络出口。受限区里的 Claude 只能连到这里，这里只连用户指定的端口。
//!
//! 域名原样交给上游代理，本机不做任何解析。上游连不上时直接返回失败，没有其他线路。

use std::io;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::os::unix::net::UnixStream;
use std::sync::Arc;
use std::time::Duration;

use islet_core::config::{Proxy, ProxyKind};
use islet_core::wire;
use tokio::io::{AsyncReadExt, AsyncWriteExt, copy_bidirectional};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;
use tokio::time::timeout;

const MAX_HEAD: usize = 64 * 1024;
const HEAD_TIMEOUT: Duration = Duration::from_secs(15);
/// 端口在本机，正常情况下立即就能连上。
const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
/// 上游要先连到目标网站才会回应，所以放宽一些。
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(30);
/// 用户点了“测试连接”在等结果。
const TEST_TIMEOUT: Duration = Duration::from_secs(10);

pub struct Egress {
    pub proxy: watch::Receiver<Proxy>,
    /// `Proxy-Authorization` 的完整值。挡住本机其他程序和网页借用这个出口。
    pub authorization: String,
}

#[derive(Debug)]
enum Refusal {
    BadRequest,
    Unauthorized,
    /// 本机服务由 Claude 直接连接，不该绕到代理上。
    Loopback,
    Unreachable,
    Upstream,
}

impl Refusal {
    fn response(&self) -> String {
        let (status, code) = match self {
            Self::BadRequest => ("400 Bad Request", "bad-request"),
            Self::Unauthorized => ("407 Proxy Authentication Required", "unauthorized"),
            Self::Loopback => ("403 Forbidden", "loopback"),
            Self::Unreachable => ("502 Bad Gateway", "port-unreachable"),
            Self::Upstream => ("502 Bad Gateway", "upstream-failed"),
        };
        let challenge = match self {
            Self::Unauthorized => "Proxy-Authenticate: Basic realm=\"islet\"\r\n",
            _ => "",
        };
        format!(
            "HTTP/1.1 {status}\r\n{challenge}X-Islet-Error: {code}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        )
    }
}

struct Request {
    tunnel: bool,
    host: String,
    port: u16,
    /// 普通 HTTP 请求的方法、路径和请求头；隧道请求不用。
    method: String,
    path: String,
    headers: Vec<String>,
}

/// 经过代理连一次 Claude 的接口，只建立连接，不发送内容。
pub fn usable(target: &watch::Receiver<Proxy>, client: &UnixStream) -> bool {
    // 保持调用方的游标不变，返回后仍能辨别配置切换导致的取消。
    let mut observer = target.clone();
    let proxy = *target.borrow();
    let request = Request {
        tunnel: true,
        host: "api.anthropic.com".into(),
        port: 443,
        method: String::new(),
        path: String::new(),
        headers: Vec::new(),
    };
    let connect = async {
        let mut upstream = TcpStream::connect(SocketAddr::from((Ipv4Addr::LOCALHOST, proxy.port))).await?;
        match proxy.kind {
            ProxyKind::Http => http_connect(&mut upstream, &request).await.map(drop),
            ProxyKind::Socks5 => socks_connect(&mut upstream, &request).await,
        }
    };
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build();
    runtime.is_ok_and(|runtime| {
        runtime.block_on(async {
            // 每次测试独享一条通道。取消、改动参数或离开页面时同时释放等待中的代理连接。
            let cancelled = async {
                while !wire::is_closed(client) {
                    tokio::time::sleep(Duration::from_millis(80)).await;
                }
            };
            tokio::select! {
                biased;
                _ = observer.changed() => false,
                () = cancelled => false,
                result = timeout(TEST_TIMEOUT, connect) => result.is_ok_and(|response| response.is_ok()),
            }
        })
    })
}

/// `Proxy-Authorization` 的值。
pub fn authorization(user: &str, token: &str) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut text = String::from("Basic ");
    for part in format!("{user}:{token}").as_bytes().chunks(3) {
        let bits =
            part.iter().fold(0_u32, |bits, byte| bits << 8 | u32::from(*byte)) << (8 * (3 - part.len()));
        for index in 0..4 {
            let digit = ALPHABET[(bits >> (18 - 6 * index) & 63) as usize];
            text.push(if index <= part.len() { char::from(digit) } else { '=' });
        }
    }
    text
}

pub async fn serve(listener: TcpListener, egress: Arc<Egress>) {
    // 每次最多持有客户端和上游各一个描述符，为后台控制通道保留余量。
    let capacity = Arc::new(tokio::sync::Semaphore::new(64));
    loop {
        match listener.accept().await {
            Ok((client, _)) => {
                let Ok(slot) = capacity.clone().try_acquire_owned() else {
                    continue;
                };
                let egress = Arc::clone(&egress);
                tokio::spawn(async move {
                    let _slot = slot;
                    handle(client, &egress).await;
                });
            }
            // 多半是打开的文件太多，稍等再接，避免空转。
            Err(_) => tokio::time::sleep(Duration::from_millis(100)).await,
        }
    }
}

async fn handle(mut client: TcpStream, egress: &Egress) {
    let mut proxy = egress.proxy.clone();
    let target = *proxy.borrow_and_update();
    // 监听版本而非值。即使连续两次修改又换回原值，也要作废原连接。
    // 从读首部到双向转发均在同一次取消范围内，切换优先于同时就绪的写入。
    let original = proxy.clone();
    tokio::select! {
        biased;
        _ = proxy.changed() => {}
        () = async {
            match open(&mut client, egress, target, &original).await {
                Ok(mut upstream) => { let _ = copy_bidirectional(&mut client, &mut upstream).await; }
                Err(refusal) => {
                    let _ = client.write_all(refusal.response().as_bytes()).await;
                    let _ = client.shutdown().await;
                }
            }
        } => {}
    }
}

async fn open(
    client: &mut TcpStream,
    egress: &Egress,
    proxy: Proxy,
    original: &watch::Receiver<Proxy>,
) -> Result<TcpStream, Refusal> {
    let (head, rest) = timeout(HEAD_TIMEOUT, read_head(client))
        .await
        .ok()
        .and_then(Result::ok)
        .ok_or(Refusal::BadRequest)?;
    let request = parse(&head, &egress.authorization)?;
    if original.has_changed().unwrap_or(true) {
        return Err(Refusal::Unreachable);
    }
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, proxy.port));
    let mut upstream = timeout(CONNECT_TIMEOUT, TcpStream::connect(address))
        .await
        .ok()
        .and_then(Result::ok)
        .ok_or(Refusal::Unreachable)?;
    let _ = upstream.set_nodelay(true);
    let _ = client.set_nodelay(true);

    let via_tunnel = request.tunnel || proxy.kind == ProxyKind::Socks5;
    let early = if via_tunnel {
        let handshake = async {
            match proxy.kind {
                ProxyKind::Http => http_connect(&mut upstream, &request).await,
                ProxyKind::Socks5 => socks_connect(&mut upstream, &request).await.map(|()| Vec::new()),
            }
        };
        timeout(HANDSHAKE_TIMEOUT, handshake).await.ok().and_then(Result::ok).ok_or(Refusal::Upstream)?
    } else {
        Vec::new()
    };

    if original.has_changed().unwrap_or(true) {
        return Err(Refusal::Unreachable);
    }
    let sent = async {
        if request.tunnel {
            client.write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n").await?;
        } else {
            upstream.write_all(plain_head(&request, !via_tunnel).as_bytes()).await?;
        }
        client.write_all(&early).await?;
        upstream.write_all(&rest).await
    };
    timeout(HANDSHAKE_TIMEOUT, sent).await.ok().and_then(Result::ok).ok_or(Refusal::Upstream)?;
    Ok(upstream)
}

/// 读到空行为止，返回请求头和已经多读到的内容。
async fn read_head(stream: &mut TcpStream) -> io::Result<(String, Vec<u8>)> {
    let mut buffer = Vec::with_capacity(2048);
    loop {
        if let Some(end) = buffer.windows(4).position(|part| part == b"\r\n\r\n") {
            let rest = buffer.split_off(end + 4);
            buffer.truncate(end);
            let head = String::from_utf8(buffer).map_err(io::Error::other)?;
            return Ok((head, rest));
        }
        if buffer.len() > MAX_HEAD || stream.read_buf(&mut buffer).await? == 0 {
            return Err(io::ErrorKind::InvalidData.into());
        }
    }
}

fn parse(head: &str, authorization: &str) -> Result<Request, Refusal> {
    let mut lines = head.split("\r\n");
    let mut first = lines.next().unwrap_or_default().split(' ');
    let (Some(method), Some(target), Some(_), None) =
        (first.next(), first.next(), first.next(), first.next())
    else {
        return Err(Refusal::BadRequest);
    };
    let headers: Vec<&str> = lines.collect();
    let authorized = headers.iter().any(|line| {
        line.split_once(':').is_some_and(|(name, value)| {
            name.eq_ignore_ascii_case("proxy-authorization") && value.trim() == authorization
        })
    });
    if !authorized {
        return Err(Refusal::Unauthorized);
    }
    let tunnel = method == "CONNECT";
    let (authority, path) = if tunnel {
        (target, "")
    } else {
        let rest = target.strip_prefix("http://").ok_or(Refusal::BadRequest)?;
        rest.find(['/', '?']).map_or((rest, "/"), |at| rest.split_at(at))
    };
    let (host, port) = split_authority(authority, (!tunnel).then_some(80)).ok_or(Refusal::BadRequest)?;
    if is_loopback(&host) {
        return Err(Refusal::Loopback);
    }
    let kept = headers.iter().filter(|line| {
        let name = line.split(':').next().unwrap_or_default().to_ascii_lowercase();
        !matches!(name.as_str(), "proxy-authorization" | "proxy-connection" | "connection" | "keep-alive")
    });
    Ok(Request {
        tunnel,
        host,
        port,
        method: method.into(),
        path: if path.starts_with('?') { format!("/{path}") } else { path.into() },
        headers: kept.map(|line| (*line).to_owned()).collect(),
    })
}

fn split_authority(authority: &str, default_port: Option<u16>) -> Option<(String, u16)> {
    let (host, port) = if let Some(rest) = authority.strip_prefix('[') {
        let (host, tail) = rest.split_once(']')?;
        host.parse::<std::net::Ipv6Addr>().ok()?;
        (host, tail.strip_prefix(':'))
    } else {
        authority.split_once(':').map_or((authority, None), |(host, port)| (host, Some(port)))
    };
    let valid =
        !host.is_empty() && host.len() <= 255 && host.bytes().all(|b| b.is_ascii_graphic() && b != b'@');
    let port = match port {
        Some(port) => port.parse().ok().filter(|port| *port != 0)?,
        None => default_port?,
    };
    valid.then(|| (host.to_owned(), port))
}

fn is_loopback(host: &str) -> bool {
    let name = host.trim_end_matches('.').to_ascii_lowercase();
    name == "localhost"
        || name.ends_with(".localhost")
        || name.parse::<IpAddr>().is_ok_and(|ip| {
            let ip = ip.to_canonical();
            ip.is_loopback() || ip.is_unspecified()
        })
}

fn authority(request: &Request) -> String {
    if request.host.contains(':') {
        format!("[{}]:{}", request.host, request.port)
    } else {
        format!("{}:{}", request.host, request.port)
    }
}

/// 普通 HTTP 请求每次只处理一个，用 `Connection: close` 让双方在结束后断开。
fn plain_head(request: &Request, absolute: bool) -> String {
    let target = if absolute {
        format!("http://{}{}", authority(request), request.path)
    } else {
        request.path.clone()
    };
    let mut head = format!("{} {target} HTTP/1.1\r\n", request.method);
    for line in &request.headers {
        head.push_str(line);
        head.push_str("\r\n");
    }
    head.push_str("Connection: close\r\n\r\n");
    head
}

async fn http_connect(upstream: &mut TcpStream, request: &Request) -> io::Result<Vec<u8>> {
    let authority = authority(request);
    upstream
        .write_all(format!("CONNECT {authority} HTTP/1.1\r\nHost: {authority}\r\n\r\n").as_bytes())
        .await?;
    let (head, early) = read_head(upstream).await?;
    let accepted = head.split(' ').nth(1).is_some_and(|status| status.len() == 3 && status.starts_with('2'));
    if accepted { Ok(early) } else { Err(io::ErrorKind::ConnectionRefused.into()) }
}

async fn socks_connect(upstream: &mut TcpStream, request: &Request) -> io::Result<()> {
    upstream.write_all(&[5, 1, 0]).await?;
    let mut reply = [0; 2];
    upstream.read_exact(&mut reply).await?;
    if reply != [5, 0] {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let mut message = vec![5, 1, 0];
    match request.host.parse::<IpAddr>() {
        Ok(IpAddr::V4(ip)) => {
            message.push(1);
            message.extend(ip.octets());
        }
        Ok(IpAddr::V6(ip)) => {
            message.push(4);
            message.extend(ip.octets());
        }
        Err(_) => {
            message.extend([3, u8::try_from(request.host.len()).map_err(io::Error::other)?]);
            message.extend(request.host.as_bytes());
        }
    }
    message.extend(request.port.to_be_bytes());
    upstream.write_all(&message).await?;

    let mut head = [0; 4];
    upstream.read_exact(&mut head).await?;
    if head[..2] != [5, 0] {
        return Err(io::ErrorKind::ConnectionRefused.into());
    }
    let address = match head[3] {
        1 => 4,
        4 => 16,
        3 => usize::from(upstream.read_u8().await?),
        _ => return Err(io::ErrorKind::InvalidData.into()),
    };
    let mut bound = vec![0; address + 2];
    upstream.read_exact(&mut bound).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;
    use std::time::Instant;

    use super::*;

    const AUTH: &str = "Basic dGVzdA==";
    type Seen = Arc<Mutex<Vec<String>>>;

    /// 假的上游代理：记下收到的目标，把后续内容加上前缀原样返回。
    async fn upstream(kind: ProxyKind, tag: &'static str) -> (Proxy, Seen) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let seen = Seen::default();
        let log = Arc::clone(&seen);
        tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let log = Arc::clone(&log);
                tokio::spawn(async move {
                    match kind {
                        ProxyKind::Http => {
                            let (head, _) = read_head(&mut stream).await?;
                            log.lock().unwrap().push(head.clone());
                            if head.contains("refuse.example") {
                                return stream.write_all(b"HTTP/1.1 503 No\r\n\r\n").await;
                            }
                            if head.starts_with("CONNECT") {
                                // 把首批数据和回应放在一起，检查多读的部分没有丢。
                                stream.write_all(b"HTTP/1.1 200 OK\r\n\r\nearly:").await?;
                            }
                        }
                        ProxyKind::Socks5 => {
                            let mut hello = [0; 3];
                            stream.read_exact(&mut hello).await?;
                            stream.write_all(&[5, 0]).await?;
                            let mut head = [0; 5];
                            stream.read_exact(&mut head).await?;
                            assert_eq!(head[3], 3, "域名要交给上游解析");
                            let mut rest = vec![0; usize::from(head[4]) + 2];
                            stream.read_exact(&mut rest).await?;
                            let port = rest.split_off(rest.len() - 2);
                            let host = String::from_utf8(rest).unwrap();
                            log.lock()
                                .unwrap()
                                .push(format!("{host}:{}", u16::from_be_bytes([port[0], port[1]])));
                            stream.write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0]).await?;
                        }
                    }
                    let mut buffer = [0; 1024];
                    loop {
                        let size = stream.read(&mut buffer).await?;
                        if size == 0 {
                            return Ok(());
                        }
                        stream.write_all(&[tag.as_bytes(), &buffer[..size]].concat()).await?;
                    }
                });
            }
        });
        (Proxy { kind, port }, seen)
    }

    async fn start(proxy: Proxy) -> (u16, watch::Sender<Proxy>) {
        let (sender, receiver) = watch::channel(proxy);
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(serve(listener, Arc::new(Egress { proxy: receiver, authorization: AUTH.into() })));
        (port, sender)
    }

    async fn send(port: u16, text: &str) -> TcpStream {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        stream.write_all(text.as_bytes()).await.unwrap();
        stream
    }

    fn connect(host: &str) -> String {
        format!("CONNECT {host} HTTP/1.1\r\nHost: {host}\r\nProxy-Authorization: {AUTH}\r\n\r\n")
    }

    async fn until(stream: &mut TcpStream, text: &str) -> String {
        let mut got = Vec::new();
        let read = async {
            while !String::from_utf8_lossy(&got).contains(text) {
                if stream.read_buf(&mut got).await.unwrap() == 0 {
                    break;
                }
            }
        };
        timeout(Duration::from_secs(5), read).await.expect("等待超时");
        let got = String::from_utf8(got).unwrap();
        assert!(got.contains(text), "{got}");
        got
    }

    #[test]
    fn encodes_credentials() {
        for (user, token, expected) in
            [("a", "", "YTo="), ("a", "b", "YTpi"), ("islet", "0f", "aXNsZXQ6MGY=")]
        {
            assert_eq!(authorization(user, token), format!("Basic {expected}"));
        }
    }

    #[tokio::test]
    async fn tunnels_through_both_kinds_without_resolving() {
        for kind in [ProxyKind::Http, ProxyKind::Socks5] {
            let (proxy, seen) = upstream(kind, "echo:").await;
            let (port, _sender) = start(proxy).await;
            let mut stream = send(port, &connect("name.invalid:443")).await;
            let early = if kind == ProxyKind::Http { "\r\n\r\nearly:" } else { "\r\n\r\n" };
            until(&mut stream, early).await;
            stream.write_all(b"hello").await.unwrap();
            until(&mut stream, "echo:hello").await;
            assert!(seen.lock().unwrap()[0].contains("name.invalid:443"));
        }
    }

    #[tokio::test]
    async fn forwards_plain_http_without_leaking_the_token() {
        let request = format!(
            "GET http://name.invalid/a?b=1 HTTP/1.1\r\nHost: name.invalid\r\nProxy-Authorization: {AUTH}\r\nProxy-Connection: keep-alive\r\n\r\n"
        );
        let (proxy, seen) = upstream(ProxyKind::Http, "").await;
        let (port, _sender) = start(proxy).await;
        let _stream = send(port, &request).await;
        for _ in 0..50 {
            if !seen.lock().unwrap().is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let head = seen.lock().unwrap()[0].clone();
        assert!(head.starts_with("GET http://name.invalid:80/a?b=1 HTTP/1.1\r\n"), "{head}");
        assert!(!head.to_lowercase().contains("proxy-"), "{head}");

        let (proxy, _) = upstream(ProxyKind::Socks5, "echo:").await;
        let (port, _sender) = start(proxy).await;
        let mut stream = send(port, &request).await;
        until(&mut stream, "echo:GET /a?b=1 HTTP/1.1\r\n").await;
    }

    #[tokio::test]
    async fn closed_port_fails_fast_and_never_goes_direct() {
        let target = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let unused = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap().port();
        let (port, _sender) = start(Proxy { kind: ProxyKind::Http, port: unused }).await;
        let began = Instant::now();
        // 192.0.2.1 是保留的示例地址；另一个请求用真实在监听的地址，确认没有人绕过去连它。
        let mut stream = send(port, &connect("192.0.2.1:443")).await;
        until(&mut stream, "X-Islet-Error: port-unreachable").await;
        assert!(began.elapsed() < Duration::from_secs(2));
        let local = format!("127.0.0.1:{}", target.local_addr().unwrap().port());
        until(&mut send(port, &connect(&local)).await, "X-Islet-Error: loopback").await;
        assert!(timeout(Duration::from_millis(300), target.accept()).await.is_err());
    }

    #[tokio::test]
    async fn changing_the_port_drops_old_connections_and_uses_the_new_one() {
        let (first, _) = upstream(ProxyKind::Http, "one:").await;
        let (second, _) = upstream(ProxyKind::Socks5, "two:").await;
        let (port, sender) = start(first).await;
        let mut old = send(port, &connect("name.invalid:443")).await;
        until(&mut old, "early:").await;
        sender.send(second).unwrap();
        let closed = timeout(Duration::from_secs(2), old.read(&mut [0; 16])).await.expect("旧连接没有断开");
        assert!(matches!(closed, Ok(0) | Err(_)));
        let mut new = send(port, &connect("name.invalid:443")).await;
        until(&mut new, "\r\n\r\n").await;
        new.write_all(b"x").await.unwrap();
        until(&mut new, "two:x").await;
    }

    #[tokio::test]
    async fn switching_cancels_pending_handshakes_even_when_switching_back() {
        for kind in [ProxyKind::Http, ProxyKind::Socks5] {
            let old = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let first = Proxy { kind, port: old.local_addr().unwrap().port() };
            let (second, _) = upstream(ProxyKind::Http, "new:").await;
            let (port, sender) = start(first).await;
            let _client = send(port, &connect("test.invalid:443")).await;
            let (mut waiting, _) = timeout(Duration::from_secs(2), old.accept()).await.unwrap().unwrap();
            if kind == ProxyKind::Http {
                read_head(&mut waiting).await.unwrap();
            } else {
                waiting.read_exact(&mut [0; 3]).await.unwrap();
            }
            sender.send(second).unwrap();
            sender.send(first).unwrap();
            let closed = timeout(Duration::from_secs(2), waiting.read(&mut [0; 16])).await;
            assert!(matches!(closed, Ok(Ok(0) | Err(_))), "切换后旧握手没有取消");
        }
    }

    #[tokio::test]
    async fn refuses_bad_or_unauthorized_requests() {
        let (proxy, seen) = upstream(ProxyKind::Http, "").await;
        let (port, _sender) = start(proxy).await;
        let auth = format!("Proxy-Authorization: {AUTH}\r\n\r\n");
        for (request, expected) in [
            ("CONNECT a.invalid:443 HTTP/1.1\r\n\r\n".to_owned(), "407"),
            ("CONNECT a.invalid:443 HTTP/1.1\r\nProxy-Authorization: Basic eA==\r\n\r\n".to_owned(), "407"),
            (format!("CONNECT a.invalid HTTP/1.1\r\n{auth}"), "400"),
            (format!("CONNECT a.invalid:0 HTTP/1.1\r\n{auth}"), "400"),
            (format!("GET /path HTTP/1.1\r\n{auth}"), "400"),
            (format!("CONNECT LOCALHOST.:443 HTTP/1.1\r\n{auth}"), "403"),
            (format!("CONNECT [::1]:443 HTTP/1.1\r\n{auth}"), "403"),
            (format!("CONNECT [::ffff:127.0.0.1]:443 HTTP/1.1\r\n{auth}"), "403"),
        ] {
            until(&mut send(port, &request).await, &format!("HTTP/1.1 {expected}")).await;
        }
        assert!(seen.lock().unwrap().is_empty(), "被拒绝的请求不应到达上游");
        until(&mut send(port, &connect("refuse.example:443")).await, "X-Islet-Error: upstream-failed").await;
    }
}
