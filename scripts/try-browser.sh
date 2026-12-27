#!/bin/zsh
# 打开还没改界面的测试浏览器，用来试谷歌登录（步骤 1.7）。资料存在 out/try-profile，不碰 Chrome 和系统钥匙串，删掉这个文件夹就清空。
# 用法：try-browser.sh [代理地址] [其他参数…]，默认走 socks5://127.0.0.1:6154。
set -euo pipefail
source "${0:A:h}/env.sh"
proxy=${1:-socks5://127.0.0.1:6154}; (( $# )) && shift
exec "$CHROMIUM_ROOT/src/out/dev/Chromium.app/Contents/MacOS/Chromium" --user-data-dir="$ISLET_ROOT/out/try-profile" --proxy-server="$proxy" \
  --use-mock-keychain --no-first-run --no-default-browser-check "${@:-https://accounts.google.com/}" 2>/dev/null
