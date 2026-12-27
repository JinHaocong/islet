//! 自检：真的去读、去连，确认限制已经生效。必须在进入受限区之后调用。

use std::ffi::{CStr, c_char, c_int, c_void};
use std::fs;
use std::io;
use std::mem;
use std::net::Ipv4Addr;
use std::path::Path;
use std::ptr;

use crate::sandbox::Rules;

/// 保留给文档示例的地址，不属于任何人。限制失效时也不会打扰到真实的服务器。
const OUTSIDE: Ipv4Addr = Ipv4Addr::new(192, 0, 2, 1);
const RESOLVER: &str = "/private/var/run/mDNSResponder";

const DEVICE_KEYS: &[&CStr] = &[c"kern.hostname", c"kern.hostid", c"kern.uuid", c"kern.bootsessionuuid"];
const VERSION_KEYS: &[&CStr] =
    &[c"kern.osrelease", c"kern.osversion", c"kern.version", c"kern.osproductversion"];

/// 返回仍能绕过限制的项目；空列表表示这一类已经生效。
pub type Leaks = Vec<&'static str>;

pub fn network() -> Leaks {
    let mut leaks = Vec::new();
    if !blocked(connect_ip(libc::SOCK_STREAM)) {
        leaks.push("tcp");
    }
    if !blocked(connect_ip(libc::SOCK_DGRAM)) {
        leaks.push("udp");
    }
    if !blocked(connect_v6(libc::SOCK_STREAM)) {
        leaks.push("tcp6");
    }
    if !blocked(connect_v6(libc::SOCK_DGRAM)) {
        leaks.push("udp6");
    }
    if !blocked(connect_unix(RESOLVER)) {
        leaks.push("dns");
    }
    leaks
}

pub fn device() -> Leaks {
    let mut leaks = Vec::new();
    if DEVICE_KEYS.iter().any(|key| readable_sysctl(key)) {
        leaks.push("sysctl");
    }
    if host_name().is_some_and(|name| !name.is_empty()) {
        leaks.push("hostname");
    }
    if has_platform_property(c"IOPlatformSerialNumber") {
        leaks.push("serial");
    }
    if has_platform_property(c"IOPlatformUUID") {
        leaks.push("uuid");
    }
    if has_interfaces() {
        leaks.push("interfaces");
    }
    leaks
}

/// 只读取字段长度，确认型号查询可用，不记录设备型号。
pub fn models_readable() -> bool {
    readable_sysctl(c"hw.model") && readable_sysctl(c"machdep.cpu.brand_string")
}

pub fn os_version() -> Leaks {
    let mut leaks = Vec::new();
    if VERSION_KEYS.iter().any(|key| readable_sysctl(key)) {
        leaks.push("sysctl");
    }
    if fs::read("/System/Library/CoreServices/SystemVersion.plist").is_ok() {
        leaks.push("file");
    }
    leaks
}

/// 文件不存在也算读不到。
pub fn git_user(home: &Path) -> Leaks {
    let files = [home.join(".gitconfig"), home.join(".config/git/config")];
    if files.iter().any(|file| fs::read(file).is_ok()) { vec!["file"] } else { Vec::new() }
}

pub fn locale(home: &Path, rules: Rules) -> Leaks {
    let mut leaks = Vec::new();
    if rules.timezone && fs::read("/etc/localtime").is_ok() {
        leaks.push("timezone");
    }
    if fs::read(home.join("Library/Preferences/.GlobalPreferences.plist")).is_ok() {
        leaks.push("language");
    }
    leaks
}

pub fn outer_identity(home: &Path) -> Leaks {
    // 只尝试打开，不读取任何凭证内容。
    if [".claude.json", ".claude/.credentials.json"]
        .iter()
        .any(|file| fs::File::open(home.join(file)).is_ok())
    {
        vec!["file"]
    } else {
        Vec::new()
    }
}

/// 只认“不允许”。超时、网络不通等其他失败说明请求已经发出去了，不能算生效。
fn blocked(result: io::Result<()>) -> bool {
    result.is_err_and(|error| error.raw_os_error() == Some(libc::EPERM))
}

fn connect(domain: c_int, kind: c_int, address: *const libc::sockaddr, size: usize) -> io::Result<()> {
    // SAFETY: 地址由调用方按对应类型构造，大小一致；描述符在返回前关闭。
    unsafe {
        let socket = libc::socket(domain, kind, 0);
        if socket < 0 {
            return Err(io::Error::last_os_error());
        }
        // 不等待连接结果，限制失效时也能立即返回。
        libc::fcntl(socket, libc::F_SETFL, libc::O_NONBLOCK);
        let status = libc::connect(socket, address, u32::try_from(size).unwrap_or(0));
        let result = if status == 0 { Ok(()) } else { Err(io::Error::last_os_error()) };
        libc::close(socket);
        result
    }
}

fn connect_ip(kind: c_int) -> io::Result<()> {
    // SAFETY: 全零是 sockaddr_in 的有效初始值。
    let mut address: libc::sockaddr_in = unsafe { mem::zeroed() };
    address.sin_family = libc::AF_INET as libc::sa_family_t;
    address.sin_port = 443_u16.to_be();
    address.sin_addr.s_addr = u32::from(OUTSIDE).to_be();
    connect(libc::AF_INET, kind, (&raw const address).cast(), mem::size_of_val(&address))
}

/// RFC 3849 文档示例网段。与 IPv4 一样，只把系统明确拒绝当作通过。
fn connect_v6(kind: c_int) -> io::Result<()> {
    // SAFETY: 零初始化后填写 IPv6 地址和端口，结构体在 connect 返回前有效。
    let mut address: libc::sockaddr_in6 = unsafe { mem::zeroed() };
    address.sin6_len = mem::size_of_val(&address) as u8;
    address.sin6_family = libc::AF_INET6 as libc::sa_family_t;
    address.sin6_port = 443_u16.to_be();
    address.sin6_addr.s6_addr = std::net::Ipv6Addr::new(0x2001, 0xdb8, 0, 0, 0, 0, 0, 1).octets();
    connect(libc::AF_INET6, kind, (&raw const address).cast(), mem::size_of_val(&address))
}

fn connect_unix(path: &str) -> io::Result<()> {
    // SAFETY: 全零是 sockaddr_un 的有效初始值。
    let mut address: libc::sockaddr_un = unsafe { mem::zeroed() };
    address.sun_family = libc::AF_UNIX as libc::sa_family_t;
    for (slot, byte) in address.sun_path.iter_mut().zip(path.bytes()) {
        *slot = byte.cast_signed();
    }
    connect(libc::AF_UNIX, libc::SOCK_STREAM, (&raw const address).cast(), mem::size_of_val(&address))
}

fn readable_sysctl(name: &CStr) -> bool {
    let mut size = 0;
    // SAFETY: 只查询长度，不写入任何缓冲区。
    unsafe { libc::sysctlbyname(name.as_ptr(), ptr::null_mut(), &raw mut size, ptr::null_mut(), 0) == 0 }
}

fn host_name() -> Option<String> {
    let mut buffer = [0_u8; 256];
    // SAFETY: 传入的长度比缓冲区少 1，结尾始终是 0。
    let status = unsafe { libc::gethostname(buffer.as_mut_ptr().cast(), buffer.len() - 1) };
    let name = CStr::from_bytes_until_nul(&buffer).ok()?;
    (status == 0).then(|| name.to_string_lossy().into_owned())
}

fn has_interfaces() -> bool {
    let mut list = ptr::null_mut();
    // SAFETY: 成功时由系统分配链表，立即释放。
    unsafe {
        let readable = libc::getifaddrs(&raw mut list) == 0 && !list.is_null();
        if !list.is_null() {
            libc::freeifaddrs(list);
        }
        readable
    }
}

#[link(name = "IOKit", kind = "framework")]
unsafe extern "C" {
    fn IOServiceMatching(name: *const c_char) -> *mut c_void;
    fn IOServiceGetMatchingService(port: u32, matching: *mut c_void) -> u32;
    fn IORegistryEntryCreateCFProperty(
        entry: u32,
        key: *const c_void,
        allocator: *const c_void,
        options: u32,
    ) -> *const c_void;
    fn IOObjectRelease(object: u32) -> c_int;
}

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFStringCreateWithCString(
        allocator: *const c_void,
        text: *const c_char,
        encoding: u32,
    ) -> *const c_void;
    fn CFRelease(object: *const c_void);
}

/// 只测试属性是否存在，不转换、存储或输出任何硬件标识。
fn has_platform_property(property: &CStr) -> bool {
    const UTF8: u32 = 0x0800_0100;

    // SAFETY: 名称以 0 结尾；matching 由系统函数接管；其余创建的对象都在返回前释放。
    unsafe {
        let service = IOServiceGetMatchingService(0, IOServiceMatching(c"IOPlatformExpertDevice".as_ptr()));
        if service == 0 {
            return false;
        }
        let key = CFStringCreateWithCString(ptr::null(), property.as_ptr(), UTF8);
        let value = IORegistryEntryCreateCFProperty(service, key, ptr::null(), 0);
        CFRelease(key);
        IOObjectRelease(service);
        if !value.is_null() {
            CFRelease(value);
        }
        !value.is_null()
    }
}
