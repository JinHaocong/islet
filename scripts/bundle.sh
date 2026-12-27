#!/bin/zsh
# 完整构建：scripts/bundle.sh [应用位置] [debug|release]
# 轻量打包：scripts/bundle.sh --lite [已签名的 Islet.app]，保留原包，输出到 dist/。
set -euo pipefail
root=${0:A:h:h}

# 两种构建共用页面、离线提示、字体和后台。轻量构建单独指定 Rust 目标和页面输出位置。
build_payload() {
  local app=$1 profile=$2 ui_out=$3 bin="$PWD/target/$2" program
  local -a flags=()
  if [[ $profile == release ]]; then flags+=(--release); fi
  if [[ ${4:-} == lite ]]; then
    flags+=(--locked --offline --target-dir "$PWD/target" --target aarch64-apple-darwin)
    bin="$PWD/target/aarch64-apple-darwin/release"
  fi
  cargo build --workspace --quiet "${flags[@]}"
  (cd ui && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vite build --logLevel warn --outDir "$ui_out" --emptyOutDir)
  mkdir -p "$app/Contents/Helpers" "$app/Contents/Resources/ui"
  for program in isletd islet-claude islet-exec; do
    # 先删再放，正在运行的旧程序不受影响。
    rm -f "$app/Contents/Helpers/$program"
    cp "$bin/$program" "$app/Contents/Helpers/"
  done
  cp ui/src/nfc/assets/manrope-latin.woff2 "$ui_out/"
  /usr/bin/python3 -I -c 'import base64, sys; page, font = sys.argv[1:]; print(open(page).read().replace("{{FONT}}", base64.b64encode(open(font, "rb").read()).decode()), end="")' \
    ui/src/offline.html ui/src/nfc/assets/manrope-latin.woff2 > "$ui_out/offline.html"
  rsync -a --delete "$ui_out/" "$app/Contents/Resources/ui/"
}

if [[ ${1:-} == --lite ]]; then
  (( $# <= 2 )) || { print -u2 '用法：scripts/bundle.sh --lite [已签名的 Islet.app]'; exit 2; }
  base=${2:-$root/out/v8-icon/Islet.app}
  if (( $# == 1 )) && [[ ! -e $base ]]; then base=/Applications/Islet.app; fi
  base=${base:a}
  cd "$root"
  export PATH="$HOME/.cargo/bin:$PATH"
  [[ -d $base ]] || { print -u2 '找不到底包。请用 scripts/update.sh lite /路径/Islet.app 指定已验收的应用'; exit 1; }
  [[ ! -L dist && ! -L target ]] || { print -u2 '轻量打包不写入链接目录 dist 或 target'; exit 1; }
  scripts/update.sh check "$base"
  node scripts/lite-kernel.mjs --check "$base"
  node tests/test-program.mjs
  version=$(<chromium/version)
  mkdir -p dist
  stage=$(mktemp -d "$root/dist/.islet-lite.XXXXXX")
  trap 'rm -rf -- "$stage"' EXIT
  app=$stage/Islet.app
  print '复制已验收的内核，使用项目内已有的 Mojo 绑定'
  /usr/bin/ditto "$base" "$app"
  scripts/update.sh check "$app"
  node scripts/lite-kernel.mjs --check "$app"
  print '编译 Rust 发布版和 UI'
  build_payload "$app" release "$stage/ui" lite
  rm -rf -- "$stage/ui"
  # 只重签三个助手和外层应用，保留原框架的签名和二进制。
  for program in isletd islet-claude islet-exec; do
    /usr/bin/codesign --force --timestamp=none --sign - "$app/Contents/Helpers/$program"
  done
  /usr/bin/codesign --force --timestamp=none --sign - "$app"
  scripts/update.sh check "$app"
  node scripts/lite-kernel.mjs --check "$app"
  # 访达会登记首次启动的副本。无论自检结果如何，都只注销这一份临时应用。
  lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
  {
    ISLET_CHROMIUM="$app/Contents/MacOS/Islet" node tests/browser/packaged.mjs
  } always {
    "$lsregister" -u "$app" >/dev/null 2>&1 || print -u2 '未能确认临时应用登记已移除'
  }
  print '生成并校验安装镜像'
  scripts/dmg.sh "$app" "$stage" > "$stage/dmg.log" 2>&1 || { cat "$stage/dmg.log" >&2; exit 1; }
  rm "$stage/dmg.log"
  image="Islet-$version-arm64.dmg"
  (cd "$stage" && /usr/bin/shasum -a 256 "$image" > SHA256SUMS)
  dest="$root/dist/Islet-$version-$(date +%Y%m%d-%H%M%S)-${stage##*.}"
  [[ ! -e $dest && ! -L $dest ]] || { print -u2 "已存在 $dest，未覆盖"; exit 1; }
  /bin/mv "$stage" "$dest"
  trap - EXIT
  print "轻量打包完成，未替换现有安装。"
  print -r -- "$dest/Islet.app"
  print -r -- "$dest/$image"
  print -r -- "$dest/SHA256SUMS"
  exit 0
fi

source "$root/scripts/env.sh"
app=${1:-$CHROMIUM_ROOT/src/out/dev/Islet.app} profile=${2:-debug}
cd "$ISLET_ROOT"
# 完整构建根据当前内核重新生成绑定。
bindings=ui/src/browser/page.mojom-webui.ts out=out/dev
[[ -x $CHROMIUM_ROOT/src/third_party/siso/cipd/siso ]] || {
  print -u2 '未找到 Chromium 编译环境。只改 UI 和 Rust 时请用 scripts/update.sh lite'
  exit 1
}
(cd "$CHROMIUM_ROOT/src" && third_party/siso/cipd/siso ninja -offline -C "$out" chrome/browser/islet:mojo_bindings_ts__generator > /dev/null)
{ echo '// @ts-nocheck'; cat "$CHROMIUM_ROOT/src/$out/gen/chrome/browser/islet/page.mojom-webui.ts"; } > "$bindings.new"
cmp -s "$bindings.new" "$bindings" && rm "$bindings.new" || mv "$bindings.new" "$bindings"
build_payload "$app" "$profile" "$PWD/out/ui"
echo "已放入 $app"
