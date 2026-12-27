//! 供测试使用：按参数加上限制，再输出每一类还能读到什么。
//! 限制无法撤销，所以每种组合都要用单独的进程。

use std::env;
use std::path::PathBuf;

use islet_core::config::Hide;
use islet_core::{probe, sandbox::Rules};

fn main() {
    let home = PathBuf::from(env::var_os("HOME").expect("需要 HOME"));
    let args: Vec<String> = env::args().skip(1).collect();
    let has = |name: &str| args.iter().any(|arg| arg == name);
    let hide = Hide { git_user: has("git"), os_version: !has("show-version"), ..Hide::default() };
    let rules = if has("command") {
        Rules::command()
    } else {
        Rules::claude(hide, if has("system-zone") { "system" } else { "Asia/Tokyo" })
    };
    if !has("none") {
        rules.apply(&home).expect("限制没有生效");
    }
    assert!(probe::models_readable(), "应允许读取机型和 CPU 型号");
    for (name, leaks) in [
        ("network", probe::network()),
        ("device", probe::device()),
        ("version", probe::os_version()),
        ("git", probe::git_user(&home)),
        ("locale", probe::locale(&home, rules)),
        ("identity", probe::outer_identity(&home)),
    ] {
        println!("{name}={}", leaks.join(","));
    }
}
