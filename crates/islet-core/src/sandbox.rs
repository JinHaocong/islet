//! 受限区：用 macOS 系统沙箱限制 Claude 进程和它直接启动的子进程。
//!
//! 限制只能加上、不能撤销，`exec` 之后继续有效。这里防的是 Claude 程序读到或发出
//! 不该有的信息，不是用来关住恶意程序。

use std::ffi::{CStr, CString, c_char, c_int};
use std::fmt::Write;
use std::path::Path;
use std::ptr;

use crate::config::{Hide, SYSTEM_TIMEZONE};

unsafe extern "C" {
    // 苹果标为弃用但没有替代，Chromium 也在用。返回 0 表示生效。
    fn sandbox_init_with_parameters(
        profile: *const c_char,
        flags: u64,
        parameters: *const *const c_char,
        error: *mut *mut c_char,
    ) -> c_int;
    fn sandbox_free_error(error: *mut c_char);
}

/// 外网全部禁止，只留本机。域名服务单独禁止，否则查询会从 Mac 的网络发出。
const NETWORK: &str = r#"
(deny network-outbound)
(allow network-outbound (remote ip "localhost:*"))
(allow network-outbound (remote unix-socket))
(deny network-outbound (literal "/private/var/run/mDNSResponder"))
"#;

/// 隐藏主机名、序列号、硬件编号和网卡，保留标准机型与 CPU 名称查询。
/// `ByHost` 目录的文件名里带硬件编号，系统配置服务会返回电脑名称，所以一起禁止。
const DEVICE: &str = r#"
(deny sysctl-read
  (sysctl-name "kern.hostname") (sysctl-name "kern.hostid") (sysctl-name "kern.uuid")
  (sysctl-name "kern.bootuuid") (sysctl-name "kern.bootsessionuuid") (sysctl-name "kern.bootsignature")
  (sysctl-name "hw.targettype") (sysctl-name "hw.jetsam_properties_product_type")
  (sysctl-name "hw.cpufamily") (sysctl-name "hw.cpusubfamily")
  (sysctl-name-prefix "machdep.cpu") (sysctl-name-prefix "net.routetable"))
; 仅开放 CPU 型号字符串，其余 machdep.cpu 字段仍按原规则限制。
(allow sysctl-read (sysctl-name "machdep.cpu.brand_string"))
(deny iokit-get-properties)
(deny mach-lookup
  (global-name "com.apple.SystemConfiguration.configd")
  (global-name "com.apple.SystemConfiguration.DNSConfiguration")
  (global-name "com.apple.mobilegestalt.xpc"))
(deny file-read*
  (subpath "/Library/Preferences/SystemConfiguration")
  (subpath "/private/var/db/dhcpclient")
  (subpath (string-append (param "HOME") "/Library/Preferences/ByHost")))
(deny process-exec
  (literal "/bin/hostname") (literal "/usr/sbin/scutil") (literal "/usr/sbin/ioreg")
  (literal "/usr/sbin/system_profiler") (literal "/usr/sbin/networksetup")
  (literal "/usr/sbin/ipconfig") (literal "/usr/sbin/arp") (literal "/sbin/ifconfig"))
"#;

const OS_VERSION: &str = r#"
(deny sysctl-read
  (sysctl-name "kern.osrelease") (sysctl-name "kern.osversion") (sysctl-name "kern.version")
  (sysctl-name "kern.osproductversion") (sysctl-name "kern.osproductversioncompat")
  (sysctl-name "kern.iossupportversion"))
(deny file-read*
  (literal "/System/Library/CoreServices/SystemVersion.plist")
  (literal "/System/Library/CoreServices/SystemVersionCompat.plist"))
(deny process-exec (literal "/usr/bin/sw_vers"))
"#;

/// 系统语言。偏好服务不可用时系统会改读文件，两处都要禁止。
const LANGUAGE: &str = r#"
(deny mach-lookup (global-name "com.apple.cfprefsd.daemon") (global-name "com.apple.cfprefsd.agent"))
(deny file-read* (regex #"/Library/Preferences/\.GlobalPreferences.*"))
"#;

const TIMEZONE: &str = r#"
(deny file-read* (literal "/private/etc/localtime") (literal "/private/var/db/timezone/localtime"))
"#;

const GIT_USER: &str = r#"
(deny file-read*
  (literal (string-append (param "HOME") "/.gitconfig"))
  (subpath (string-append (param "HOME") "/.config/git")))
"#;

/// Mac 上原来的 Claude 的账号和设备标识。技能、记忆等共用内容不在其中。
/// 同时不让它向系统登记链接，避免抢走原来 Claude 的 claude-cli:// 链接。
const OUTER_IDENTITY: &str = r#"
(deny file-read* file-write*
  (literal (string-append (param "HOME") "/.claude.json"))
  (literal (string-append (param "HOME") "/.claude/.credentials.json"))
  (subpath (string-append (param "HOME") "/.claude/backups"))
  (subpath (string-append (param "HOME") "/.claude/statsig"))
  (subpath (string-append (param "HOME") "/.claude/telemetry")))
(deny process-exec
  (literal "/System/Library/Frameworks/CoreServices.framework/Versions/A/Frameworks/LaunchServices.framework/Versions/A/Support/lsregister"))
"#;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Rules {
    pub network: bool,
    pub device: bool,
    pub os_version: bool,
    pub language: bool,
    pub timezone: bool,
    pub git_user: bool,
    pub outer_identity: bool,
}

impl Rules {
    /// Claude 程序的规则。Git 用户名和系统版本由用户决定，其余始终开启。
    pub fn claude(hide: Hide, timezone: &str) -> Self {
        Self {
            network: true,
            device: true,
            os_version: hide.os_version,
            language: true,
            timezone: timezone != SYSTEM_TIMEZONE,
            git_user: hide.git_user,
            outer_identity: true,
        }
    }

    /// “对命令也隐藏设备信息”打开时用。命令仍使用 Mac 的网络。
    pub fn command() -> Self {
        Self {
            network: false,
            device: true,
            os_version: true,
            language: false,
            timezone: false,
            git_user: false,
            outer_identity: false,
        }
    }

    fn profile(self) -> String {
        let mut profile = String::from("(version 1)\n(allow default)\n");
        for (enabled, rule) in [
            (self.network, NETWORK),
            (self.device, DEVICE),
            (self.os_version, OS_VERSION),
            (self.language, LANGUAGE),
            (self.timezone, TIMEZONE),
            (self.git_user, GIT_USER),
            (self.outer_identity, OUTER_IDENTITY),
        ] {
            if enabled {
                let _ = profile.write_str(rule);
            }
        }
        profile
    }

    /// 对当前进程生效，无法撤销。失败时调用方必须停止，不能继续启动。
    pub fn apply(self, home: &Path) -> Result<(), String> {
        // 沙箱按真实路径匹配，软链接要先解开。
        let home = home.canonicalize().map_err(|error| error.to_string())?;
        let text = |value: &str| CString::new(value).map_err(|error| error.to_string());
        let profile = text(&self.profile())?;
        let (key, value) = (text("HOME")?, text(home.to_str().ok_or("用户目录不是有效的文字")?)?);
        let parameters = [key.as_ptr(), value.as_ptr(), ptr::null()];
        let mut error = ptr::null_mut();
        // SAFETY: 所有指针在调用期间有效，参数表以空指针结尾，错误信息由系统分配并在下面释放。
        unsafe {
            if sandbox_init_with_parameters(profile.as_ptr(), 0, parameters.as_ptr(), &raw mut error) == 0 {
                return Ok(());
            }
            if error.is_null() {
                return Err("系统没有说明原因".into());
            }
            let message = CStr::from_ptr(error).to_string_lossy().into_owned();
            sandbox_free_error(error);
            Err(message)
        }
    }
}
