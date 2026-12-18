#!/bin/zsh
set -eu
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
if ! command -v node >/dev/null; then
  print -u2 '请先安装 Apple Silicon 版 Node.js 22.14 或更高版本，再重新打开。'
  exit 1
fi
exec node "$(dirname "$0")/launch.cjs" "$@"
