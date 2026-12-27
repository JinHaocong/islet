#!/bin/zsh
# 用开发版 Islet.app 检查真实窗口和浏览器内核。只用临时资料、模拟钥匙串和本机假接口。
# 先运行 scripts/build.sh 编译内核。此处打包当前页面和后台，不运行联网的扩展商店测试。
set -euo pipefail
source "${0:A:h}/env.sh"
cd "$ISLET_ROOT"
scripts/bundle.sh
out=$(mktemp -d "$ISLET_ROOT/out/browser.XXXXXX")
mkdir "$out/frame"
echo "验收记录保存在 $out"

run_case() {
  local name=$1
  shift
  if node "tests/browser/$1.mjs" "${@:2}" > "$out/$name.log" 2>&1; then
    if grep -q '^未验证 ' "$out/$name.log"; then
      echo "部分验证 $name"
      grep '^未验证 ' "$out/$name.log"
    else
      echo "通过 $name"
    fi
  else
    echo "未通过 $name"
    tail -20 "$out/$name.log"
    return 1
  fi
}

# 快捷键和截图按窗口逐个验证，避免几个窗口互相影响。
failed=0
run_case network-observation network-observation.test || failed=1
run_case pipe-load pipe-load || failed=1
run_case proxy-state proxy-state --shown || failed=1
run_case sea sea || failed=1
run_case v8 v8 "$out/v8" || failed=1
run_case interactions interactions "$out/interactions" || failed=1
run_case workflow workflow "$out/workflow" || failed=1
run_case details details "$out/details" || failed=1
run_case focus focus "$out/focus" || failed=1
run_case remember-width remember-width || failed=1
run_case frame frame '' "$out/frame" || failed=1
run_case quit quit "$out/frame/claude-orca.png" || failed=1
for name in site update image; do
  run_case "$name" "$name" "$out/frame" || failed=1
done
for name in web chat compose reminders commands signin access media identity; do
  run_case "$name" "$name" || failed=1
done
run_case identity-shown identity --shown || failed=1
for kind in http socks5; do
  run_case "$kind-headless" offline "$kind" --more || failed=1
  run_case "$kind-shown" offline "$kind" --shown --more || failed=1
done
exit "$failed"
