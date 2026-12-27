use std::env;
use std::path::PathBuf;
use std::process::Command;

// 让系统 SDK 处理 Objective-C 的方法签名和对象生命周期。
fn main() {
    let object = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("browser_origin.o");
    let arch = env::var("CARGO_CFG_TARGET_ARCH").unwrap();
    let arch = if arch == "aarch64" { "arm64" } else { &arch };
    println!("cargo::rerun-if-changed=src/browser_origin.m");
    let status = Command::new("/usr/bin/clang")
        .args(["-arch", arch, "-fobjc-arc", "-O2", "-c", "src/browser_origin.m", "-o"])
        .arg(&object)
        .status()
        .expect("找不到 macOS 编译工具");
    assert!(status.success(), "编译浏览器启动路径检查失败");
    println!("cargo::rustc-link-arg={}", object.display());
    println!("cargo::rustc-link-lib=framework=AppKit");
    println!("cargo::rustc-link-lib=framework=Foundation");
    println!("cargo::rustc-link-lib=objc");
}
