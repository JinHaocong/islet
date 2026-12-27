#!/bin/zsh
# 管理对 Chromium 的修改。改过的文件各对应 chromium/patches 里的一个补丁，新增和整个换掉的文件放在 chromium/files。
# 用法：scripts/patch.sh apply   把补丁和新增文件放进刚下载的源码
#       scripts/patch.sh sync    只复制新增文件，编译前自动执行
#       scripts/patch.sh export  把源码里的修改存回补丁
#       scripts/patch.sh check   检查源码里的修改是否都已存回
set -euo pipefail
source "${0:A:h}/env.sh"
src="$CHROMIUM_ROOT/src" patches="$ISLET_ROOT/chromium/patches" files="$ISLET_ROOT/chromium/files"

# 只更新内容不同的文件，没改过的不会重新编译。
sync() { rsync -rc --exclude .DS_Store "$files/" "$src/"; }
name() { echo "${1//\//-}.patch"; }
export_to() {
  mkdir -p "$1"
  git -C "$src" diff --name-only | while read -r file; do
    [[ -e "$files/$file" ]] && continue  # 整个换掉的图片，不用补丁
    git -C "$src" diff --no-color --no-ext-diff --full-index -- "$file" > "$1/$(name "$file")"
  done
}

case "${1:-}" in
  sync) sync ;;
  apply)
    failed=0
    for patch in "$patches"/*.patch(N); do
      git -C "$src" apply --3way --whitespace=nowarn "$patch" 2>/dev/null || { failed=1; echo "套不上：$(git -C "$src" apply --numstat "$patch" | cut -f3)"; }
    done
    git -C "$src" reset -q
    (( failed )) && { echo "处理好以上文件后，运行 scripts/patch.sh export。"; exit 1; }
    sync ;;
  export)
    rm -rf "$patches.new"; export_to "$patches.new"
    rm -rf "$patches"; mv "$patches.new" "$patches"
    echo "共 $(ls "$patches" | wc -l | tr -d ' ') 个补丁" ;;
  check)
    now=$(mktemp -d); trap 'rm -rf "$now"' EXIT
    export_to "$now"; diff -rq "$now" "$patches"
    (cd "$files" && find . -type f ! -name .DS_Store | while read -r file; do cmp -s "$file" "$src/$file" || { echo "不同：$file"; exit 1; }; done) ;;
  *) sed -n '2,7p' "$0"; exit 2 ;;
esac
