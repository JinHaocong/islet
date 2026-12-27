#!/bin/zsh
# 编译开发版 Chromium。中断后重新运行会接着编译。用法：[JOBS=6] scripts/build.sh [目标]
# 直接调用 siso 而不用 autoninja：外层脚本会向谷歌上报编译数据。-offline 保证只在本机编译。
set -uo pipefail
source "${0:A:h}/env.sh"
cd "$CHROMIUM_ROOT/src" || exit 1
out=out/dev log="$ISLET_ROOT/out/build.log" jobs=${JOBS:-6}
mkdir -p "$out" "$ISLET_ROOT/out"
"$ISLET_ROOT/scripts/patch.sh" sync || exit 1
cmp -s "$ISLET_ROOT/chromium/args.gn" "$out/args.gn" || cp "$ISLET_ROOT/chromium/args.gn" "$out/args.gn"
buildtools/mac/gn gen "$out" >> "$log" || exit 1
note() { echo "== $* $(date +%T)" | tee -a "$log"; }
# 从硬盘换回内存的总量，单位 MB。
swapped_in() { vm_stat | awk '/Swapins/ {gsub(/\./,"",$2); print int($2 * 16 / 1024)}'; }

caffeinate -i -w $$ &
began=$SECONDS
while true; do
  note "开始，并发 $jobs"
  # 优先级调低，编译时电脑仍可正常使用。
  nice -n 10 third_party/siso/cipd/siso ninja -offline -local_jobs "$jobs" -k 20 -C "$out" "${@:-chrome}" >> "$log" 2>&1 &
  build=$! strikes=0 crowded=0 before=$(swapped_in)
  trap 'kill -INT $build; wait $build; exit 130' INT TERM
  # 内存不够时系统会不停换页，编译和其他程序都会卡住。连续 30 秒每秒超过 100 MB 就降低并发再继续。
  while kill -0 $build 2>/dev/null; do
    sleep 10
    now=$(swapped_in)
    (( now - before > 1000 )) && (( strikes += 1 )) || strikes=0
    before=$now
    if (( strikes >= 3 && jobs > 2 )); then crowded=1; kill -INT $build; break; fi
  done
  wait $build; code=$?
  (( crowded )) || break
  (( jobs -= 1 )); note "内存不够，降低并发"; sleep 15
done
(( code == 0 )) && result=完成 || result="失败（$code）"
note "$result，用时 $(( (SECONDS - began) / 60 )) 分钟，产物 $(du -sh "$out" | cut -f1)，"
exit $code
