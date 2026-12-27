#!/bin/zsh
# 封装已签名的完整 Islet.app。只操作临时副本，不重编译、不重新签名、不替换安装目录。
set -euo pipefail
root=${0:A:h:h}
if (( $# < 1 || $# > 2 )); then
  print -u2 '用法：scripts/dmg.sh /path/to/Islet.app [输出目录]'
  exit 2
fi
app=${1:a}
out=${2:-$root/dist}
"$root/scripts/update.sh" check "$app"
version=$(/usr/bin/plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")
arch=$(/usr/bin/lipo -archs "$app/Contents/MacOS/Islet")
[[ $arch == arm64 ]] || { print -u2 '此安装镜像仅适用于 Apple 芯片构建'; exit 1; }
mkdir -p "$out"
out=${out:A}
name="Islet-$version-$arch.dmg"
[[ ! -e $out/$name && ! -L $out/$name ]] || { print -u2 "已存在 $out/$name，未覆盖"; exit 1; }
work=$(mktemp -d /private/tmp/islet-dmg.XXXXXX)
folder=$work/Islet
cleanup() {
  if [[ -d $folder ]]; then
    /usr/bin/hdiutil detach -quiet "$folder" || { print -u2 "请检查临时挂载点 $folder"; return 1; }
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
# 先建空白卷，再由当前用户复制应用，不请求管理员代为保存原文件的所有者信息。
size=$(( $(/usr/bin/du -sk "$app" | /usr/bin/awk '{ print $1 }') / 1024 + 128 ))
/usr/bin/hdiutil create -fs HFS+ -size "${size}m" -volname Islet -type UDIF "$work/stage.dmg"
/usr/bin/hdiutil attach -nobrowse -noautoopen -mountpoint "$folder" "$work/stage.dmg"
mkdir "$folder/.background"
/usr/bin/ditto "$app" "$folder/Islet.app"
/bin/ln -s /Applications "$folder/应用程序"
/bin/cp "$app/Contents/Resources/app.icns" "$folder/.VolumeIcon.icns"
/usr/bin/xcrun SetFile -a C "$folder"
# Finder.layout 预置了两枚图标、窗口尺寸和卷内背景路径，无需 Chromium 源码或 Finder 自动化。
/bin/cp "$root/scripts/installer/Finder.layout" "$folder/.DS_Store"
/usr/bin/swift "$root/scripts/installer/background.swift" "$root/ui/src/assets/island.png" "$folder/.background/background.png"
"$root/scripts/update.sh" check "$folder/Islet.app"
/usr/bin/hdiutil detach -quiet "$folder"
/usr/bin/hdiutil convert "$work/stage.dmg" -format UDZO -imagekey zlib-level=9 -o "$work/$name"
/usr/bin/hdiutil verify -quiet "$work/$name"
/bin/mv -n "$work/$name" "$out/$name"
[[ ! -e $work/$name ]] || { print -u2 '另一个操作已创建同名镜像，未覆盖'; exit 1; }
print "已生成 $out/$name"
(cd "$out" && /usr/bin/shasum -a 256 "$name")
