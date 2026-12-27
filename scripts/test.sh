#!/bin/zsh
# 先编译全部程序，再并行跑所有测试。单独运行 `cargo test -p` 不会更新其他程序，结果可能是旧的。
set -uo pipefail
source "${0:A:h}/env.sh"
cd "$ISLET_ROOT" || exit 1
node tests/test-program.mjs || exit 1
cargo fmt --all --check || exit 1
cargo clippy --workspace --all-targets --quiet || exit 1
cargo build --workspace --quiet || exit 1
logs=$(mktemp -d) failed=0
names=() pids=()
start() {
  "${@:2}" > "$logs/$1.log" 2>&1 &
  names+=("$1") pids+=("$!")
}
start rust cargo test --workspace
for file in tests/*.test.mjs; do start "${file:t:r:r}" node --test "$file"; done
for name pid in ${names:^pids}; do
  if wait "$pid"; then
    count=$(grep -E '^(ok|test .* ok$)' "$logs/$name.log" | wc -l | tr -d ' ')
    echo "通过 $name（$count 项）"
  else
    failed=1; echo "未通过 $name"; grep -E -A25 '^not ok|FAILED|panicked|error' "$logs/$name.log" | head -60
  fi
done
rm -r "$logs"
exit $failed
