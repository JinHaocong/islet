use std::fs;
use std::path::PathBuf;
use std::process::Command;

/// 用临时用户目录运行，里面放好假的 Git 设置、系统语言和原来的登录文件。
fn probe(args: &[&str]) -> Vec<String> {
    let home = std::env::temp_dir().join(format!("islet-probe-{}-{}", std::process::id(), args.join("_")));
    fs::create_dir_all(home.join("Library/Preferences")).unwrap();
    for file in [".gitconfig", ".claude.json", "Library/Preferences/.GlobalPreferences.plist"] {
        fs::write(home.join(file), "x").unwrap();
    }
    let program = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target/debug/examples/probe");
    let output = Command::new(program).args(args).env("HOME", &home).output().unwrap();
    fs::remove_dir_all(&home).unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    String::from_utf8(output.stdout).unwrap().lines().map(str::to_owned).collect()
}

#[test]
fn without_rules_every_probe_reports_a_leak() {
    // 对照组：证明每个探测都真的能发现问题。
    assert_eq!(
        probe(&["none"]),
        [
            "network=tcp,udp,tcp6,udp6,dns",
            "device=sysctl,hostname,serial,uuid,interfaces",
            "version=sysctl,file",
            "git=file",
            "locale=timezone,language",
            "identity=file"
        ]
    );
}

#[test]
fn identity_hidden_models_visible_git_user_optional() {
    assert_eq!(probe(&[]), ["network=", "device=", "version=", "git=file", "locale=", "identity="]);
}

#[test]
fn optional_rules_follow_the_settings() {
    assert_eq!(probe(&["git"])[3], "git=");
    assert_eq!(probe(&["show-version"])[2], "version=sysctl,file");
    assert_eq!(probe(&["system-zone"])[4], "locale=", "跟随 Mac 时不检查时区文件");
}

#[test]
fn command_rules_only_hide_the_device() {
    let result = probe(&["command"]);
    assert_eq!(result[0], "network=tcp,udp,tcp6,udp6,dns", "命令仍用 Mac 的网络");
    assert_eq!(
        (result[1].as_str(), result[2].as_str(), result[3].as_str()),
        ("device=", "version=", "git=file")
    );
}
