//! 终端命令：`~/.local/bin/islet-claude`，是指向应用内启动器的链接。
//! 只更新和删除自己建的链接，不改终端配置。

use std::env;
use std::ffi::{CString, OsStr};
use std::fs;
use std::io;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{MetadataExt, symlink};
use std::path::{Path, PathBuf};

use islet_core::config::Config;
use islet_core::paths::Paths;
use islet_core::protocol::TerminalCommand;

use crate::server::random_id;
use crate::user_shell::{login_shell, surroundings};

const NAME: &str = "islet-claude";
const FOLDER: &str = ".local/bin";

pub struct Link<'a> {
    pub paths: &'a Paths,
    /// 应用内启动器的真实位置。
    pub program: PathBuf,
}

impl<'a> Link<'a> {
    pub fn new(paths: &'a Paths) -> io::Result<Self> {
        let program = fs::canonicalize(env::current_exe()?)?.with_file_name(NAME);
        Ok(Self { paths, program })
    }

    fn place(&self) -> PathBuf {
        self.paths.home.join(FOLDER).join(NAME)
    }

    /// 记下自己建的链接指向哪里。应用换了位置后，靠它认出旧链接。
    fn record(&self) -> PathBuf {
        self.paths.root.join("command")
    }

    fn identity_record(&self) -> PathBuf {
        self.paths.root.join("command.identity")
    }

    // 相同的目标不一定是同一条链接。记录链接本身的身份，用户删除再手建后不能代管。
    fn identity(place: &Path) -> io::Result<String> {
        let meta = fs::symlink_metadata(place)?;
        Ok(format!("{}:{}:{}:{}", meta.dev(), meta.ino(), meta.ctime(), meta.ctime_nsec()))
    }

    fn ours(&self, place: &Path, target: &Path) -> bool {
        fs::read_to_string(self.record()).is_ok_and(|value| Path::new(&value) == target)
            && fs::read_to_string(self.identity_record())
                .is_ok_and(|saved| Self::identity(place).is_ok_and(|now| now == saved))
    }

    /// 只有成功建立过且身份未变的链接可以更新或删除。旧版仅有路径记录时也按外部链接处理。
    pub fn apply(&self, config: &Config) -> io::Result<TerminalCommand> {
        let place = self.place();
        let wanted = config.setup_done && config.terminal_command;
        let target = match fs::read_link(&place) {
            Ok(target) => target,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                if !wanted {
                    return Ok(TerminalCommand::Off);
                }
                fs::create_dir_all(self.paths.home.join(FOLDER))?;
                // 第一次建立必须排他创建，不能覆盖检查后新出现的同名文件。
                symlink(&self.program, &place)?;
                self.record_link(&place)?;
                return Ok(TerminalCommand::Ready);
            }
            Err(_) if !wanted => return Ok(TerminalCommand::Off),
            Err(_) => return Ok(TerminalCommand::Taken { file: place }),
        };
        if !self.ours(&place, &target) {
            return Ok(match (wanted, target == self.program) {
                (true, true) => TerminalCommand::Ready,
                (false, false) => TerminalCommand::Off,
                _ => TerminalCommand::Taken { file: place },
            });
        }
        if !wanted {
            fs::remove_file(&place)?;
            let _ = fs::remove_file(self.identity_record());
            let _ = fs::remove_file(self.record());
            return Ok(TerminalCommand::Off);
        }
        if target != self.program {
            let temporary = place.with_file_name(format!(".{NAME}.{}", random_id()?));
            symlink(&self.program, &temporary)?;
            if !self.ours(&place, &target) {
                let _ = fs::remove_file(temporary);
                return Ok(TerminalCommand::Taken { file: place });
            }
            fs::rename(&temporary, &place).inspect_err(|_| {
                let _ = fs::remove_file(&temporary);
            })?;
            self.record_link(&place)?;
        }
        Ok(TerminalCommand::Ready)
    }

    fn record_link(&self, place: &Path) -> io::Result<()> {
        let identity = Self::identity(place)?;
        fs::write(self.record(), self.program.as_os_str().as_bytes())?;
        fs::write(self.identity_record(), identity)
    }

    /// 在 `apply` 的基础上，再看新开的终端能不能找到它。
    pub fn inspect(&self, config: &Config) -> io::Result<TerminalCommand> {
        let state = self.apply(config)?;
        if state != TerminalCommand::Ready {
            return Ok(state);
        }
        let shell = login_shell();
        // 读不到搜索路径时不猜测，按可用处理；“测试启动”和实际使用仍会给出结果。
        let Some(found) = surroundings(&shell, &self.paths.home) else { return Ok(state) };
        let search = found.env.get("PATH").map(String::as_str).unwrap_or_default();
        let place = self.place();
        let found = env::split_paths(search).map(|folder| folder.join(NAME)).find(|file| executable(file));
        Ok(match found {
            Some(file) if same(&file, &place) => state,
            Some(file) => TerminalCommand::Taken { file },
            None => {
                let (file, line) = advice(&shell);
                TerminalCommand::NotFound { file: file.into(), line: line.into() }
            }
        })
    }
}

/// shell 会跳过 PATH 中不能执行的同名文件。安装位置本身仍由 `apply` 保护。
fn executable(file: &Path) -> bool {
    if !file.is_file() {
        return false;
    }
    let Ok(path) = CString::new(file.as_os_str().as_bytes()) else { return false };
    // SAFETY: path 是以 NUL 结尾的字符串，在 access 返回前始终有效。
    unsafe { libc::access(path.as_ptr(), libc::X_OK) == 0 }
}

fn same(a: &Path, b: &Path) -> bool {
    fs::canonicalize(a).is_ok_and(|a| fs::canonicalize(b).is_ok_and(|b| a == b))
}

/// 要加的那一行，以及加到哪个文件。
fn advice(shell: &Path) -> (&'static str, &'static str) {
    const EXPORT: &str = r#"export PATH="$HOME/.local/bin:$PATH""#;
    match shell.file_name().and_then(OsStr::to_str) {
        Some("fish") => ("~/.config/fish/config.fish", "fish_add_path ~/.local/bin"),
        Some("bash") => ("~/.bash_profile", EXPORT),
        _ => ("~/.zshrc", EXPORT),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with_home(name: &str, test: impl FnOnce(&Paths)) {
        let home = env::temp_dir().join(format!("islet-command-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&home);
        fs::create_dir_all(home.join(".islet")).unwrap();
        test(&Paths { root: home.join(".islet"), home: home.clone() });
        fs::remove_dir_all(home).unwrap();
    }

    fn config(on: bool) -> Config {
        Config { setup_done: true, terminal_command: on, ..Config::default() }
    }

    #[test]
    fn follows_the_setting_and_the_moved_application() {
        with_home("follow", |paths| {
            let old = Link { paths, program: "/old/Islet.app/Contents/MacOS/islet-claude".into() };
            let place = old.place();
            let before = Config { setup_done: false, ..config(true) };
            assert_eq!(old.apply(&before).unwrap(), TerminalCommand::Off);
            assert!(!paths.home.join(".local").exists(), "首次设置完成前不放东西");
            for _ in 0..2 {
                assert_eq!(old.apply(&config(true)).unwrap(), TerminalCommand::Ready);
                assert_eq!(fs::read_link(&place).unwrap(), old.program);
            }
            let new = Link { paths, program: "/new/islet-claude".into() };
            assert_eq!(new.apply(&config(true)).unwrap(), TerminalCommand::Ready);
            assert_eq!(fs::read_link(&place).unwrap(), new.program);
            assert_eq!(new.apply(&config(false)).unwrap(), TerminalCommand::Off);
            assert!(fs::symlink_metadata(&place).is_err() && !new.record().exists());
            assert_eq!(fs::read_dir(paths.home.join(FOLDER)).unwrap().count(), 0, "不留临时文件");
        });
    }

    #[test]
    fn same_target_does_not_grant_ownership() {
        with_home("unmanaged", |paths| {
            let link = Link { paths, program: "/new/islet-claude".into() };
            let place = link.place();
            fs::create_dir_all(place.parent().unwrap()).unwrap();
            let taken = TerminalCommand::Taken { file: place.clone() };
            symlink(&link.program, &place).unwrap();
            assert_eq!(link.apply(&Config { setup_done: false, ..config(true) }).unwrap(), taken);
            assert_eq!(link.apply(&config(true)).unwrap(), TerminalCommand::Ready);
            assert_eq!(link.apply(&config(false)).unwrap(), taken);
            fs::write(link.record(), link.program.as_os_str().as_bytes()).unwrap();
            assert_eq!(link.apply(&config(false)).unwrap(), taken, "仅有旧路径记录不能证明所有权");
            fs::remove_file(&place).unwrap();
            assert_eq!(link.apply(&config(true)).unwrap(), TerminalCommand::Ready);
            fs::rename(&place, place.with_extension("old")).unwrap();
            symlink(&link.program, &place).unwrap();
            assert_eq!(link.apply(&config(false)).unwrap(), taken, "用户替换了链接");
            let moved = Link { paths, program: "/another/islet-claude".into() };
            assert_eq!(moved.apply(&config(true)).unwrap(), taken);
            assert_eq!(fs::read_link(place).unwrap(), link.program);
        });
    }

    #[test]
    fn never_touches_files_made_by_others() {
        with_home("others", |paths| {
            let link = Link { paths, program: "/new/islet-claude".into() };
            let place = link.place();
            fs::create_dir_all(place.parent().unwrap()).unwrap();
            fs::write(&place, "别人的程序").unwrap();
            let taken = TerminalCommand::Taken { file: place.clone() };
            assert_eq!(link.apply(&config(true)).unwrap(), taken);
            assert_eq!(link.apply(&config(false)).unwrap(), TerminalCommand::Off);
            assert_eq!(fs::read_to_string(&place).unwrap(), "别人的程序");

            fs::remove_file(&place).unwrap();
            symlink("/somewhere/islet-claude", &place).unwrap();
            assert_eq!(link.apply(&config(true)).unwrap(), taken, "同名但不是自己建的链接");
            assert_eq!(link.apply(&config(false)).unwrap(), TerminalCommand::Off);
            assert_eq!(fs::read_link(&place).unwrap(), Path::new("/somewhere/islet-claude"));
        });
    }
}
