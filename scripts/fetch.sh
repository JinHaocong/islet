#!/bin/zsh
# 下载 chromium/version 里指定的版本，不带历史。中断后重新运行即可继续。
set -euo pipefail
source "${0:A:h}/env.sh"
cd "$CHROMIUM_ROOT"
tag="refs/tags/$CHROMIUM_VERSION"
cat > .gclient <<EOG
solutions = [{
  "name": "src",
  "url": "https://chromium.googlesource.com/chromium/src.git",
  "managed": False,
  "custom_deps": {},
  "custom_vars": {},
}]
target_os = ["mac"]
target_cpu = ["arm64"]
EOG
if [[ ! -d src/.git ]]; then
  mkdir -p src && git -C src init -q
  git -C src remote add origin https://chromium.googlesource.com/chromium/src.git
fi
cd src
if [[ "$(git rev-parse -q --verify "$tag^{commit}" 2>/dev/null)" == "" ]]; then
  for try in 1 2 3; do git fetch --depth 1 --no-tags origin "+$tag:$tag" && break; echo "第 $try 次下载失败"; sleep 5; done
fi
[[ -z "$(git status --porcelain --untracked-files=no 2>/dev/null | head -1)" || ! -f chrome/VERSION ]] || { echo "源码有未保存的改动，先处理再切换版本"; exit 1; }
git checkout -q --detach "$tag"
echo "== 源码完成 $(date +%T)"
gclient sync --no-history --nohooks -D --jobs 12
echo "== 依赖完成 $(date +%T)"
gclient runhooks
echo "== 全部完成 $(date +%T)"
du -sh "$CHROMIUM_ROOT/src"
