//! 本机通道双向核对。发送启动环境、命令、文件描述符之前先确认服务端属于本包。
use std::io;
use std::mem;
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::net::UnixStream;
use std::path::PathBuf;

fn same_user(stream: &UnixStream) -> bool {
    let (mut user, mut group) = (0, 0);
    // SAFETY: 两个指针都指向有效的局部变量。
    unsafe {
        libc::getpeereid(stream.as_raw_fd(), &raw mut user, &raw mut group) == 0 && user == libc::geteuid()
    }
}

pub fn identity(stream: &UnixStream) -> Option<(i32, PathBuf)> {
    if !same_user(stream) {
        return None;
    }
    let mut pid: i32 = 0;
    let mut len = mem::size_of_val(&pid) as libc::socklen_t;
    let mut path = [0u8; 4096];
    // SAFETY: getsockopt 和 proc_pidpath 的写入上限都是实际缓冲区长度。
    unsafe {
        if libc::getsockopt(
            stream.as_raw_fd(),
            libc::SOL_LOCAL,
            libc::LOCAL_PEERPID,
            (&raw mut pid).cast(),
            &raw mut len,
        ) != 0
            || pid <= 1
            || len as usize != mem::size_of_val(&pid)
        {
            return None;
        }
        if libc::proc_pidpath(pid, path.as_mut_ptr().cast(), path.len() as u32) <= 0 {
            return None;
        }
    }
    let path = std::ffi::OsStr::from_bytes(&path[..path.iter().position(|&x| x == 0)?]);
    Some((pid, PathBuf::from(path)))
}

pub fn daemon(stream: UnixStream) -> io::Result<UnixStream> {
    let expected = std::env::current_exe()?.canonicalize()?.with_file_name("isletd");
    if identity(&stream).is_some_and(|(_, path)| path == expected) {
        Ok(stream)
    } else {
        Err(io::Error::new(io::ErrorKind::PermissionDenied, "后台身份不匹配，请退出旧版后重新打开 Islet"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::net::UnixListener;

    #[test]
    fn rejects_an_unrelated_listener_even_for_the_same_user() {
        let path = PathBuf::from(format!("/private/tmp/islet-peer-{}.sock", std::process::id()));
        let listener = UnixListener::bind(&path).unwrap();
        let stream = UnixStream::connect(&path).unwrap();
        let (_other, _) = listener.accept().unwrap();
        std::fs::remove_file(path).unwrap();
        assert_eq!(identity(&stream).unwrap().0, std::process::id().cast_signed());
        assert_eq!(daemon(stream).unwrap_err().kind(), io::ErrorKind::PermissionDenied);
    }
}
