//! 核对 Claude Code 是不是 Anthropic 签名的官方程序。

use std::ffi::{CStr, c_char, c_long, c_void};
use std::os::unix::ffi::OsStrExt;
use std::path::Path;
use std::ptr;

/// 苹果颁发的开发者证书、Anthropic 的团队编号和 Claude Code 的程序标识，三样都要对。
const OFFICIAL: &CStr = c"anchor apple generic and identifier \"com.anthropic.claude-code\" \
    and certificate leaf[subject.OU] = \"Q6L2SF6YDW\"";

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Depth {
    /// 启动前用，几毫秒。只核对签名本身；程序内容被改过时，由系统在运行时拦下。
    Quick,
    /// 安装时用，逐页核对全部内容，不到一秒。
    Full,
}

impl Depth {
    const fn flags(self) -> u32 {
        const SKIP_EXECUTABLE: u32 = 1 << 1;
        const SKIP_RESOURCES: u32 = 1 << 2;
        const STRICT: u32 = 1 << 4;
        match self {
            Self::Quick => SKIP_EXECUTABLE | SKIP_RESOURCES,
            Self::Full => STRICT,
        }
    }
}

type Object = *const c_void;

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFStringCreateWithCString(allocator: Object, text: *const c_char, encoding: u32) -> Object;
    fn CFURLCreateFromFileSystemRepresentation(
        allocator: Object,
        path: *const u8,
        length: c_long,
        directory: bool,
    ) -> Object;
    fn CFRelease(object: Object);
}

#[link(name = "Security", kind = "framework")]
unsafe extern "C" {
    fn SecStaticCodeCreateWithPath(path: Object, flags: u32, code: *mut Object) -> i32;
    fn SecRequirementCreateWithString(text: Object, flags: u32, requirement: *mut Object) -> i32;
    fn SecStaticCodeCheckValidity(code: Object, flags: u32, requirement: Object) -> i32;
}

/// 系统创建的对象，用完释放。
struct Owned(Object);

impl Owned {
    fn new(object: Object) -> Option<Self> {
        (!object.is_null()).then_some(Self(object))
    }

    fn create(make: impl FnOnce(*mut Object) -> i32) -> Option<Self> {
        let mut object = ptr::null();
        if make(&raw mut object) == 0 { Self::new(object) } else { None }
    }
}

impl Drop for Owned {
    fn drop(&mut self) {
        // SAFETY: 只在创建成功后保存，且只释放一次。
        unsafe { CFRelease(self.0) };
    }
}

pub fn is_official(program: &Path, depth: Depth) -> bool {
    check(program, depth).unwrap_or(false)
}

fn check(program: &Path, depth: Depth) -> Option<bool> {
    const UTF8: u32 = 0x0800_0100;
    let path = program.as_os_str().as_bytes();
    let length = c_long::try_from(path.len()).ok()?;
    // SAFETY: 传入的文字和路径在调用期间有效，创建的对象由 Owned 释放。
    unsafe {
        let text = Owned::new(CFStringCreateWithCString(ptr::null(), OFFICIAL.as_ptr(), UTF8))?;
        let requirement = Owned::create(|out| SecRequirementCreateWithString(text.0, 0, out))?;
        let url =
            Owned::new(CFURLCreateFromFileSystemRepresentation(ptr::null(), path.as_ptr(), length, false))?;
        let code = Owned::create(|out| SecStaticCodeCreateWithPath(url.0, 0, out))?;
        Some(SecStaticCodeCheckValidity(code.0, depth.flags(), requirement.0) == 0)
    }
}
