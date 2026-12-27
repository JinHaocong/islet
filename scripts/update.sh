#!/bin/zsh
# 只在独立目录合并、编译和检查。只有 install、rollback 会替换指定的应用。
set -euo pipefail
root=${0:A:h:h}
usage() {
  print -u2 '用法：scripts/update.sh build <四段版本号> [--resume]'
  print -u2 '      scripts/update.sh lite [已有的 Islet.app]'
  print -u2 '      scripts/update.sh check <候选应用>'
  print -u2 '      scripts/update.sh install <候选应用> <已安装的 Islet.app>'
  print -u2 '      scripts/rollback.sh <已安装的 Islet.app>'
  exit 2
}

build_candidate() {
  local version=$1 work="$root/out/update/$1" tools="${CHROMIUM_ROOT:-$HOME/chromium}/depot_tools"
  [[ $version =~ '^[0-9]+(\.[0-9]+){3}$' ]] || usage
  [[ -x $tools/gclient ]] || { echo "找不到 $tools/gclient" >&2; exit 1; }
  export ISLET_ROOT="$work/project" CHROMIUM_ROOT="$work/chromium" PATH="$tools:$HOME/.cargo/bin:$PATH"
  local src="$CHROMIUM_ROOT/src" candidate="$work/Islet.app"
  if [[ ${2:-} == --resume ]]; then
    [[ -f $work/.prepared && ! -L $work && $(<"$ISLET_ROOT/chromium/version") == $version ]] || {
      echo '没有此版本的独立构建目录' >&2; exit 1; }
  else
    mkdir -p "$root/out/update"
    mkdir "$work" || { echo '目录已存在。沿用原快照请加 --resume' >&2; exit 1; }
    mkdir "$ISLET_ROOT" "$CHROMIUM_ROOT"
    # bundle.sh 会重新生成界面绑定，只允许它写入这次的项目快照。
    (cd "$root" && cp -R Cargo.toml Cargo.lock rust-toolchain.toml rustfmt.toml chromium crates scripts tests ui "$ISLET_ROOT/")
    # 窗口中的附件测试需要两张原图。只复制这两项，不依赖日常项目目录。
    mkdir -p "$ISLET_ROOT/design/v8/frames"
    cp "$root/design/v8/frames/"{newtab,dark-newtab}.png "$ISLET_ROOT/design/v8/frames/"
    print -r -- "$version" > "$ISLET_ROOT/chromium/version"
    touch "$work/.prepared"
  fi
  [[ ! -e $candidate && ! -L $candidate ]] || { echo "已存在 $candidate，未覆盖" >&2; exit 1; }
  cd "$ISLET_ROOT"
  for file in design/v8/frames/{newtab,dark-newtab}.png; do
    [[ -s $file ]] || { echo "独立快照缺少 $file，请在快照内补齐后续跑" >&2; exit 1; }
  done
  node tests/test-program.mjs
  if [[ ! -f $work/.fetched ]]; then
    scripts/fetch.sh
    touch "$work/.fetched"
  fi
  [[ $(cut -d= -f2 "$src/chrome/VERSION" | paste -sd . -) == $version ]] || { echo '下载的版本不符' >&2; exit 1; }
  if [[ ! -f $work/.patched ]]; then
    # 一次检查整组补丁，冲突时列出源文件，保留现场，不动日常源码和暂存区。
    local -a patches=("$ISLET_ROOT"/chromium/patches/*.patch)
    git -C "$src" apply --check --whitespace=nowarn "${patches[@]}"
    git -C "$src" apply --whitespace=nowarn "${patches[@]}"
    touch "$work/.patched"
  fi
  scripts/build.sh
  scripts/test.sh
  export ISLET_CHROMIUM="$src/out/dev/Islet.app/Contents/MacOS/Islet"
  scripts/test-browser.sh
  local stage
  stage=$(mktemp -d "$work/stage.XXXXXX")
  /usr/bin/ditto "$src/out/dev/Islet.app" "$stage/Islet.app"
  scripts/bundle.sh "$stage/Islet.app" release
  /usr/bin/codesign --force --deep --timestamp=none --sign - "$stage/Islet.app"
  "$root/scripts/update.sh" check "$stage/Islet.app"
  ISLET_CHROMIUM="$stage/Islet.app/Contents/MacOS/Islet" node tests/browser/packaged.mjs
  [[ $(/usr/bin/plutil -extract CFBundleShortVersionString raw "$stage/Islet.app/Contents/Info.plist") == $version ]] || exit 1
  mv "$stage/Islet.app" "$candidate"
  rmdir "$stage"
  echo "候选应用已生成，尚未安装。位置为 $candidate"
}

case "${1:-}" in
  lite) (( $# <= 2 )) || usage; shift; exec "$root/scripts/bundle.sh" --lite "$@" ;;
  build) [[ $# == 2 || ( $# == 3 && $3 == --resume ) ]] || usage; build_candidate "${@:2}"; exit 0 ;;
  install) [[ $# == 3 ]] || usage ;;
  check|rollback) [[ $# == 2 ]] || usage ;;
  *) usage ;;
esac

# 用 macOS 的 RENAME_SWAP 在同一卷内原子交换目录，更新过程中启动路径始终存在。
exec /usr/bin/python3 -I - "$@" <<'PY'
import ctypes, fcntl, os, plistlib, re, shutil, subprocess, sys, tempfile, time
from pathlib import Path


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def bundle(path):
    p = Path(path).absolute()
    require(p.name == 'Islet.app' and not p.is_symlink(), f'需要真实的 Islet.app 文件夹，收到 {p}')
    return p.resolve(strict=True)


def verify(app, *, damaged=False):
    require(app.is_dir() and not app.is_symlink(), f'找不到应用或应用是链接 {app}')
    contents = app / 'Contents'
    with (contents / 'Info.plist').open('rb') as source:
        info = plistlib.load(source)
    require(info.get('CFBundleIdentifier') == 'app.islet.browser' and info.get('CFBundleExecutable') == 'Islet', f'应用标识不符 {app}')
    version = info.get('CFBundleShortVersionString', '')
    require(re.fullmatch(r'[0-9]+(?:\.[0-9]+){3}', version), f'内核版本格式不符 {app}')
    # 退回时允许当前版本资源损坏。要恢复的备份始终完整验证。
    if damaged:
        return version
    for path in app.rglob('*'):
        if path.is_symlink():
            require(app in path.resolve(strict=True).parents, f'应用内链接指向包外 {path}')
    for name in ('MacOS/Islet', 'Helpers/isletd', 'Helpers/islet-claude', 'Helpers/islet-exec',
                 'Frameworks/Islet Framework.framework/Islet Framework'):
        program = contents / name
        require(program.is_file() and os.access(program, os.X_OK), f'缺少可执行文件 {program}')
    for name in ('index.html', 'offline.html'):
        require((contents / 'Resources/ui' / name).is_file(), f'应用缺少 {name}')
    subprocess.run(['/usr/bin/codesign', '--verify', '--deep', '--strict', '-R=identifier "app.islet.browser"', app], check=True)
    return version


def only_notification_strings(app, files):
    # macOS 通知中心会在应用退出后长期映射本地化名称。只允许这个系统进程的
    # InfoPlist.strings 映射。打开的文件描述符、可执行文件和不明记录都要拦下。
    base = re.escape(os.fsencode(app))
    entry = rb'ftxt\nn' + base + rb'/[^\n]*/Resources/[^/\n]+\.lproj/InfoPlist\.strings\n'
    match = re.fullmatch(rb'p(\d+)\ncNotificationCenter\n(?:' + entry + rb')+', files)
    if not match:
        return False
    process = subprocess.run(['/bin/ps', '-p', match[1], '-o', 'comm='], capture_output=True)
    return process.returncode == 0 and process.stdout.strip() == b'/System/Library/CoreServices/NotificationCenter.app/Contents/MacOS/NotificationCenter'


def idle(app):
    # 刚复制完时 Spotlight 会短暂打开应用目录，等它释放后再确认。
    for delay in (0, .15, .35, .7):
        time.sleep(delay)
        result = subprocess.run(['/usr/sbin/lsof', '-nP', '-Fpcfn', '+D', app], capture_output=True)
        if result.returncode == 1 and not result.stderr and not result.stdout:
            return
        if result.returncode in (0, 1) and not result.stderr and only_notification_strings(app, result.stdout):
            return
    raise RuntimeError(f'应用仍在使用或无法确认已关闭，请先退出 Islet 和相关后台服务，见 docs/update.md。位置为 {app}')


rename = ctypes.CDLL(None, use_errno=True).renamex_np
rename.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
rename.restype = ctypes.c_int
SWAP, EXCLUSIVE = 2, 4  # macOS <sys/stdio.h>


def move(a, b, flags=SWAP):
    if rename(os.fsencode(a), os.fsencode(b), flags):
        code = ctypes.get_errno()
        raise OSError(code, os.strerror(code), str(b))


def main(action, *paths):
    current = bundle(paths[-1])
    if action == 'check':
        print('应用检查通过', verify(current))
        return
    previous = current.with_name('.Islet.previous.app')
    # 目标所在目录同时只允许一次替换。文件描述符随进程退出释放。
    lock = os.open(current.parent, os.O_RDONLY)
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    rollback = action == 'rollback'
    old = verify(current, damaged=rollback)
    saved = os.path.lexists(previous)
    if saved or rollback:
        prior = verify(previous)
        idle(previous)
    idle(current)
    if rollback:
        move(current, previous)
        print(f'已退回 {prior}，替换前的应用在 {previous}')
        return
    candidate = bundle(paths[0])
    require(candidate != current and not {current, previous}.intersection(candidate.parents), '候选应用和安装位置不能重叠')
    require(candidate not in current.parents, '安装位置不能在候选应用内')
    folder = Path(tempfile.mkdtemp(prefix='.Islet.stage.', dir=current.parent))
    stage = folder / 'Islet.app'
    try:
        subprocess.run(['/usr/bin/ditto', candidate, stage], check=True)
        new = verify(stage)
        require(tuple(map(int, new.split('.'))) >= tuple(map(int, old.split('.'))), '候选版本更旧，请使用退回命令')
        idle(current)
    except BaseException:
        shutil.rmtree(folder)
        raise
    # 先交换，再把原应用放到固定的备份位置。若第二步失败，立即换回。
    # 若磁盘故障使换回也失败，保留临时目录，避免丢失原应用。
    print('替换暂存目录', folder, flush=True)
    move(stage, current)
    try:
        move(stage, previous, SWAP if saved else EXCLUSIVE)
    except OSError:
        move(stage, current)
        raise
    print(f'已更新 {old} → {new}，上一版在 {previous}')
    shutil.rmtree(folder)


try:
    main(*sys.argv[1:])
except (RuntimeError, OSError, ValueError, plistlib.InvalidFileException, subprocess.CalledProcessError) as error:
    sys.exit(f'未完成操作，原因是 {error}')
PY
