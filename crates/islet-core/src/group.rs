//! 向一条命令的整个进程组发送信号。

use std::thread;
use std::time::Duration;

/// 停止命令时先通知，过了这段时间还没退出就强制结束。
const GRACE: Duration = Duration::from_secs(2);
const STEPS: u32 = 20;

pub fn signal(group: i32, signal: i32) {
    // SAFETY: 只传数值。组编号来自 isletd 自己创建的命令，始终大于 1。
    if group > 1 {
        unsafe { libc::killpg(group, signal) };
    }
}

/// 组里没有进程时立即返回，不会多等。
pub fn stop(group: i32) {
    signal(group, libc::SIGTERM);
    for _ in 0..STEPS {
        // SAFETY: 信号 0 只检查是否存在。
        if unsafe { libc::killpg(group, 0) } != 0 {
            return;
        }
        thread::sleep(GRACE / STEPS);
    }
    signal(group, libc::SIGKILL);
}
