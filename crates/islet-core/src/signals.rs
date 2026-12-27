//! 信号的处理方式会传给子进程。从后台脚本（`命令 &`、`nohup`）启动时，系统会让程序忽略
//! Ctrl+C，不恢复的话，之后所有会话里的命令都无法中断。

/// 启动时调用，恢复系统默认处理。SIGPIPE 除外，它由 Rust 自己设置。
pub fn restore_defaults() {
    for signal in [
        libc::SIGHUP,
        libc::SIGINT,
        libc::SIGQUIT,
        libc::SIGTERM,
        libc::SIGUSR1,
        libc::SIGUSR2,
        libc::SIGALRM,
        libc::SIGCHLD,
        libc::SIGTSTP,
        libc::SIGTTIN,
        libc::SIGTTOU,
    ] {
        // SAFETY: 只恢复默认处理，不安装处理函数。
        unsafe { libc::signal(signal, libc::SIG_DFL) };
    }
}
