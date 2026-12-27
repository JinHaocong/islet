#!/bin/zsh
# 在 ego lite 里点击真实界面。后台、账号和用户目录都是临时的假环境，结束后清理。
# <流程名>.shots.js 不检查，只截图，供 scripts/compare.sh 与稿件对照。
# 用法：test-ui.sh [流程名|all] [只运行名字里含这几个字的项目]，流程名对应 ui/tests/<流程名>.flow.js，all 同时运行全部流程。
set -uo pipefail
source "${0:A:h}/env.sh"
cd "$ISLET_ROOT" || exit 1
flow=${1:-all} only=${2:-}
if [[ -z ${ISLET_BUILT:-} ]]; then
  cargo build --workspace --quiet || exit 1
  (cd ui && node_modules/.bin/tsc --noEmit) || exit 1
fi
if [[ $flow == all ]]; then
  export ISLET_BUILT=1
  results=$(mktemp -d) failed=0
  for file in ui/tests/*.flow.js; do name=${${file:t}%.flow.js}; ("$0" "$name" > "$results/$name" 2>&1; echo $? > "$results/$name.code") & done
  wait
  for file in "$results"/*.code; do name=${${file:t}%.code}; echo "== $name"; cat "$results/$name"; [[ $(<"$file") == 0 ]] || failed=1; done
  rm -rf "$results"
  exit $failed
fi
file=ui/tests/$flow.flow.js
[[ -f $file ]] || file=ui/tests/$flow.shots.js
port=$(/usr/bin/python3 -I -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])') log=$(mktemp)
node tests/preview.mjs $port $flow > "$log" 2>&1 &
preview=$!
trap 'kill $preview 2>/dev/null; wait $preview 2>/dev/null; rm -f "$log"' EXIT
for _ in {1..200}; do grep -q 'ready in' "$log" && break; sleep 0.1; done
# 第一行是预览环境的信息。
field() { head -1 "$log" | /usr/bin/python3 -I -c 'import json,sys; value = json.load(sys.stdin)[sys.argv[1]]; print(value if isinstance(value, str) else json.dumps(value))' "$1"; }
home=$(field home)
[[ -n $home ]] || { cat "$log"; exit 1; }
result=$(cat ui/tests/common.js "$file" \
  | sed -e "s#{{HOME}}#$home#g; s#{{ROOT}}#$ISLET_ROOT#g; s#{{PORT}}#$port#g; s#{{ONLY}}#$only#g; s#{{FLOW}}#$flow#g; s#{{SHOTS}}#${ISLET_SHOTS:-}#g; s#{{PROXY}}#$(field proxy)#g; s#{{CHATS}}#$(field chats)#g" \
  | ego-browser nodejs 2>&1)
print -r -- "$result" | grep -v '^\['
ego-browser nodejs -e "await (await useTaskSpace('islet ui $flow $port')).finish({ keep: [] });" > /dev/null 2>&1
[[ $result != *未通过* && $result == *通过\ * ]]
