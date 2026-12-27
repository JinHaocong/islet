//! 查看和等待任意进程，不要求它是自己的子进程。

use std::mem;
use std::ptr;

/// 进程已经不在时立即返回。
pub fn wait_for_exit(pid: i32) {
    let Ok(ident) = usize::try_from(pid) else { return };
    // SAFETY: 事件结构体按系统要求填写，队列在返回前关闭。
    unsafe {
        let queue = libc::kqueue();
        if queue < 0 {
            return;
        }
        let mut change: libc::kevent = mem::zeroed();
        change.ident = ident;
        change.filter = libc::EVFILT_PROC;
        change.flags = libc::EV_ADD | libc::EV_ONESHOT;
        change.fflags = libc::NOTE_EXIT;
        let mut event: libc::kevent = mem::zeroed();
        loop {
            let count = libc::kevent(queue, &raw const change, 1, &raw mut event, 1, ptr::null());
            let interrupted = count < 0 && *libc::__error() == libc::EINTR;
            if !interrupted {
                break;
            }
        }
        libc::close(queue);
    }
}

/// 进程的启动时间，单位微秒。进程不在时返回 `None`。
pub fn began(pid: i32) -> Option<u64> {
    let size = i32::try_from(mem::size_of::<libc::proc_bsdinfo>()).ok()?;
    // SAFETY: 全零是有效的初始值，传入的大小与结构体一致。
    unsafe {
        let mut info: libc::proc_bsdinfo = mem::zeroed();
        let read = libc::proc_pidinfo(pid, libc::PROC_PIDTBSDINFO, 0, (&raw mut info).cast(), size);
        (read == size).then_some(info.pbi_start_tvsec * 1_000_000 + info.pbi_start_tvusec)
    }
}
