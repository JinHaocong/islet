# 所有脚本先读这个文件。只在脚本内生效，不改终端配置。
export ISLET_ROOT="${ISLET_ROOT:-$HOME/MyProject/islet}"
export CHROMIUM_ROOT="${CHROMIUM_ROOT:-$HOME/chromium}"
export CHROMIUM_VERSION="$(cat "$ISLET_ROOT/chromium/version")"
export PATH="$CHROMIUM_ROOT/depot_tools:$HOME/.cargo/bin:$PATH"
# 固定下载工具的版本，并关闭使用统计。
export DEPOT_TOOLS_UPDATE=0 DEPOT_TOOLS_METRICS=0
