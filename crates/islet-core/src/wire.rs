//! 本机通道的收发格式：4 字节长度加 JSON，第一帧可以附带文件描述符。
//!
//! 命令的输入输出直接传描述符，内容不经过后台，大量输出也不会变慢或丢失。

use std::io::{self, Read, Write};
use std::mem;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
use std::os::unix::net::UnixStream;
use std::ptr;

use serde::Serialize;
use serde::de::DeserializeOwned;

/// 环境变量和命令都在一帧里，正常远小于这个值。
const MAX_FRAME: usize = 16 * 1024 * 1024;
const MAX_FDS: usize = 3;
/// 对齐到 8 字节，足够放一个消息头和三个描述符。
type Control = [u64; 8];

pub fn send(mut stream: &UnixStream, message: &impl Serialize) -> io::Result<()> {
    stream.write_all(&frame(message)?)
}

/// 终端的输出不一定是完整的文字，所以原样发送，用开头的 0 和 JSON 区分。
pub fn send_bytes(mut stream: &UnixStream, bytes: &[u8]) -> io::Result<()> {
    if bytes.is_empty() {
        return Ok(());
    }
    let size = u32::try_from(bytes.len() + 1).map_err(io::Error::other)?;
    let mut frame = Vec::with_capacity(bytes.len() + 5);
    frame.extend_from_slice(&size.to_be_bytes());
    frame.push(0);
    frame.extend_from_slice(bytes);
    stream.write_all(&frame)
}

/// 描述符随第一个字节送达，其余内容照常写入。
pub fn send_with_fds(mut stream: &UnixStream, message: &impl Serialize, fds: &[RawFd]) -> io::Result<()> {
    assert!(!fds.is_empty() && fds.len() <= MAX_FDS, "一次传 1 到 3 个描述符");
    let bytes = frame(message)?;
    let size = mem::size_of_val(fds);
    let mut control: Control = [0; 8];
    let mut part = libc::iovec { iov_base: bytes.as_ptr().cast_mut().cast(), iov_len: 1 };
    // SAFETY: control 足够大且对齐；header 指向的内存在 sendmsg 返回前一直有效。
    let sent = unsafe {
        let mut header: libc::msghdr = mem::zeroed();
        header.msg_iov = &raw mut part;
        header.msg_iovlen = 1;
        header.msg_control = control.as_mut_ptr().cast();
        header.msg_controllen = libc::CMSG_SPACE(size as u32);
        let cmsg = libc::CMSG_FIRSTHDR(&raw const header);
        (*cmsg).cmsg_level = libc::SOL_SOCKET;
        (*cmsg).cmsg_type = libc::SCM_RIGHTS;
        (*cmsg).cmsg_len = libc::CMSG_LEN(size as u32);
        ptr::copy_nonoverlapping(fds.as_ptr().cast(), libc::CMSG_DATA(cmsg), size);
        libc::sendmsg(stream.as_raw_fd(), &raw const header, 0)
    };
    match sent {
        1 => stream.write_all(&bytes[1..]),
        _ => Err(io::Error::last_os_error()),
    }
}

/// 对方是否已经断开。不等待，也不取走内容。
pub fn is_closed(stream: &UnixStream) -> bool {
    let mut byte = 0_u8;
    let flags = libc::MSG_PEEK | libc::MSG_DONTWAIT;
    // SAFETY: 只写入一个字节的局部变量。
    unsafe { libc::recv(stream.as_raw_fd(), (&raw mut byte).cast(), 1, flags) == 0 }
}

/// 对方正常断开时返回 `None`。
pub fn receive<T: DeserializeOwned>(mut stream: &UnixStream) -> io::Result<Option<T>> {
    let mut first = [0];
    if stream.read(&mut first)? == 0 { Ok(None) } else { finish(stream, first[0]).map(Some) }
}

pub fn receive_with_fds<T: DeserializeOwned>(stream: &UnixStream) -> io::Result<Option<(T, Vec<OwnedFd>)>> {
    let mut first = [0_u8];
    let mut control: Control = [0; 8];
    let mut fds = Vec::new();
    let mut part = libc::iovec { iov_base: first.as_mut_ptr().cast(), iov_len: 1 };
    // SAFETY: 缓冲区在调用期间有效；收到的描述符立即交给 OwnedFd 管理，出错时也会关闭。
    let received = unsafe {
        let mut header: libc::msghdr = mem::zeroed();
        header.msg_iov = &raw mut part;
        header.msg_iovlen = 1;
        header.msg_control = control.as_mut_ptr().cast();
        header.msg_controllen = mem::size_of::<Control>() as u32;
        let received = libc::recvmsg(stream.as_raw_fd(), &raw mut header, 0);
        let cmsg = if received > 0 { libc::CMSG_FIRSTHDR(&raw const header) } else { ptr::null_mut() };
        if !cmsg.is_null() && (*cmsg).cmsg_level == libc::SOL_SOCKET && (*cmsg).cmsg_type == libc::SCM_RIGHTS
        {
            let count = ((*cmsg).cmsg_len - libc::CMSG_LEN(0)) as usize / mem::size_of::<RawFd>();
            let data = libc::CMSG_DATA(cmsg).cast::<RawFd>();
            for index in 0..count {
                let fd = ptr::read_unaligned(data.add(index));
                libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC);
                fds.push(OwnedFd::from_raw_fd(fd));
            }
        }
        received
    };
    match received {
        0 => Ok(None),
        1 => finish(stream, first[0]).map(|message| Some((message, fds))),
        _ => Err(io::Error::last_os_error()),
    }
}

fn frame(message: &impl Serialize) -> io::Result<Vec<u8>> {
    let mut bytes = vec![0; 4];
    serde_json::to_writer(&mut bytes, message)?;
    let size = bytes.len() - 4;
    if size > MAX_FRAME {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    bytes[..4].copy_from_slice(&(size as u32).to_be_bytes());
    Ok(bytes)
}

fn finish<T: DeserializeOwned>(mut stream: &UnixStream, first: u8) -> io::Result<T> {
    let mut size = [first, 0, 0, 0];
    stream.read_exact(&mut size[1..])?;
    let size = u32::from_be_bytes(size) as usize;
    if size > MAX_FRAME {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut body = vec![0; size];
    stream.read_exact(&mut body)?;
    Ok(serde_json::from_slice(&body)?)
}

#[cfg(test)]
mod tests {
    use std::fs::File;

    use serde_json::{Value, json};

    use super::*;

    #[test]
    fn carries_messages_and_descriptors() {
        let (left, right) = UnixStream::pair().unwrap();
        let (mut reader, writer) = io::pipe().unwrap();
        let big = "长".repeat(300_000);
        let expected = big.clone();
        let sender = std::thread::spawn(move || {
            send_with_fds(&left, &json!({ "text": big }), &[writer.as_raw_fd()]).unwrap();
            send(&left, &json!(2)).unwrap();
        });
        let (message, mut fds): (Value, _) = receive_with_fds(&right).unwrap().unwrap();
        assert_eq!(message["text"], expected);
        File::from(fds.remove(0)).write_all(b"ok").unwrap();
        assert_eq!(receive::<Value>(&right).unwrap(), Some(json!(2)));
        sender.join().unwrap();
        assert!(is_closed(&right));
        assert_eq!(receive::<Value>(&right).unwrap(), None, "断开后返回空");
        let mut text = String::new();
        reader.read_to_string(&mut text).unwrap();
        assert_eq!(text, "ok", "两边的描述符都已关闭");
    }

    #[test]
    fn rejects_oversized_frames() {
        let (left, right) = UnixStream::pair().unwrap();
        (&left).write_all(&u32::MAX.to_be_bytes()).unwrap();
        assert_eq!(receive::<Value>(&right).unwrap_err().kind(), io::ErrorKind::InvalidData);
    }
}
