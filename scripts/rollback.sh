#!/bin/zsh
# 与同目录的 .Islet.previous.app 交换。不会自动结束后台或打开应用。
set -euo pipefail
exec "${0:A:h}/update.sh" rollback "$@"
