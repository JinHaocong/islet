#!/bin/zsh
# 按稿件的场景给真实界面截图，与 design/v7/frames 左右拼在一起，左边是稿件。稿件顶部 90 像素是标签栏和地址栏，这里还没有，所以裁掉。
# 用法：compare.sh <输出文件夹>
set -uo pipefail
source "${0:A:h}/env.sh"
cd "$ISLET_ROOT" || exit 1
out=${1:?缺少输出文件夹}; mkdir -p "$out/real" "$out/pair"; out=${out:A}
export ISLET_SHOTS=$out/real
scripts/test-ui.sh frames & (sleep 4; ISLET_BUILT=1 scripts/test-ui.sh setup-frames) & wait
for real in "$out"/real/*.png; do
  frame=design/v7/frames/${real:t}
  [[ -f $frame ]] && ffmpeg -v error -y -i "$frame" -i "$real" -filter_complex '[0]crop=1280:710:0:90[a];[a][1]hstack' "$out/pair/${real:t}"
done
ls "$out/pair" | wc -l | xargs echo 对照图
# 一页看完全部对照。
{
  echo '<!doctype html><meta charset="utf-8"><title>Islet 实现对照</title><style>body{margin:24px;background:#222;color:#eee;font:14px/1.6 -apple-system}img{width:100%;display:block;margin:6px 0 28px}</style><h1>左：稿件 V7　右：实际界面</h1>'
  for pair in "$out"/pair/*.png; do echo "<h2>${pair:t:r}</h2><img src=\"pair/${pair:t}\">"; done
} > "$out/index.html"
