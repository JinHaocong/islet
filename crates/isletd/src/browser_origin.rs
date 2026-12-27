//! Chromium 在 macOS 上给主程序建立签名硬链接。内核可能返回这个链接，而非启动路径。
use std::ffi::{CStr, CString, OsStr, c_char};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

unsafe extern "C" {
    fn islet_browser_launched_from(pid: i32, expected: *const c_char) -> bool;
}

fn clone_root() -> Option<PathBuf> {
    let mut buf = [0; libc::PATH_MAX as usize];
    // SAFETY: confstr 最多写入给定的字节数，截断时不使用结果。
    let len = unsafe { libc::confstr(libc::_CS_DARWIN_USER_DIR, buf.as_mut_ptr().cast(), buf.len()) };
    let bytes = CStr::from_bytes_with_nul(buf.get(..len)?).ok()?.to_bytes();
    let parent = Path::new(OsStr::from_bytes(bytes)).parent()?.canonicalize().ok()?;
    Some(parent.join("X/app.islet.browser.code_sign_clone"))
}

fn same_clone(root: &Path, path: &Path, expected: &Path) -> bool {
    let Ok(relative) = path.strip_prefix(root) else { return false };
    let mut parts = relative.iter();
    let Some(id) = parts.next().and_then(OsStr::to_str).and_then(|s| s.strip_prefix("code_sign_clone."))
    else {
        return false;
    };
    if id.len() != 6
        || !id.bytes().all(|b| b.is_ascii_alphanumeric())
        || !parts.eq(Path::new("Islet.app.bundle/Contents/MacOS/Islet"))
    {
        return false;
    }
    let regular = |p: &Path| {
        let info = p.symlink_metadata().ok()?;
        (info.is_file() && info.nlink() > 1 && p.canonicalize().ok()? == p)
            .then_some((info.dev(), info.ino()))
    };
    regular(path).is_some_and(|identity| regular(expected) == Some(identity))
}

/// 只在签名副本路径、文件身份、系统记录的原始启动位置三者都匹配时接受备用路径。
pub fn matches(pid: i32, path: &Path, expected: &Path) -> bool {
    if path == expected {
        return true;
    }
    let Some(root) = clone_root() else { return false };
    if !same_clone(&root, path, expected) {
        return false;
    }
    let Ok(expected) = CString::new(expected.as_os_str().as_bytes()) else { return false };
    // SAFETY: PID 已由本机套接字确认，NUL 结尾的路径在同步调用期间有效。
    unsafe { islet_browser_launched_from(pid, expected.as_ptr()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::symlink;

    #[test]
    fn requires_the_exact_signed_clone_and_original_file() {
        let dir =
            std::env::temp_dir().canonicalize().unwrap().join(format!("islet-origin-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let expected = dir.join("Islet.app/Contents/MacOS/Islet");
        let base = dir.join("app.islet.browser.code_sign_clone");
        let copy = base.join("code_sign_clone.Qa15Zc/Islet.app.bundle/Contents/MacOS/Islet");
        fs::create_dir_all(expected.parent().unwrap()).unwrap();
        fs::create_dir_all(copy.parent().unwrap()).unwrap();
        fs::write(&expected, "sample").unwrap();
        fs::hard_link(&expected, &copy).unwrap();
        assert!(same_clone(&base, &copy, &expected));
        assert!(!same_clone(&dir, &copy, &expected));
        assert!(!matches(std::process::id().cast_signed(), &copy, &expected));
        let other = dir.join("other");
        fs::copy(&expected, &other).unwrap();
        fs::hard_link(&other, dir.join("second-link")).unwrap();
        assert!(!same_clone(&base, &copy, &other));
        let unrelated = base.join("Islet");
        fs::hard_link(&expected, &unrelated).unwrap();
        assert!(!same_clone(&base, &unrelated, &expected));
        fs::remove_file(&copy).unwrap();
        assert!(!same_clone(&base, &copy, &expected));
        symlink(&expected, &copy).unwrap();
        assert!(!same_clone(&base, &copy, &expected));
        fs::remove_dir_all(dir).unwrap();
    }
}
