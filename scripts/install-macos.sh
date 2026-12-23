#!/bin/bash
# Build Rymoux on this Mac and replace the installed app. Usage: npm run install:mac
set -euo pipefail
cd "$(dirname "$0")/.."

# Only a finished version: a tag v1.2.3 (no candidate), with nothing changed since.
tag=$(git describe --exact-match --tags --match 'v*' --exclude '*-*' HEAD 2>/dev/null || true)
if [[ -z "$tag" || -n $(git status --porcelain) ]]; then
    printf '只从正式标签安装：先运行 git checkout v<版本号>，并确认没有未提交的改动。\n' >&2
    exit 1
fi

target=/Applications/rymoux.app
[[ -d /Applications/Rymoux.app && ! -d "$target" ]] && target=/Applications/Rymoux.app

npm install --no-audit --no-fund
npm run check

if [[ -d "$HOME/.local-ai-client" ]]; then
    backup="$HOME/.local-ai-client.backup-$(date +%Y%m%d-%H%M%S)"
    cp -R "$HOME/.local-ai-client" "$backup"
    printf '数据已备份到 %s\n' "$backup"
fi

work=$(mktemp -d "${TMPDIR:-/tmp}/rymoux-install.XXXXXX")
bash scripts/build-macos.sh "$work/rymoux.app"

osascript -e 'tell application id "local.rymoux.desktop" to quit' >/dev/null 2>&1 || true
for _ in 1 2 3 4 5 6 7 8 9 10; do pgrep -f "$target/Contents/MacOS/rymoux" >/dev/null || break; sleep 0.5; done
[[ -d "$target" ]] && mv "$target" "$work/previous.app"
ditto "$work/rymoux.app" "$target"
printf '已安装 %s（版本 %s）。旧版本暂存在 %s/previous.app\n' "$target" "$(node -p 'require("./package.json").version')" "$work"
bash scripts/prune-backups.sh "$HOME/.local-ai-client" "$target/Contents/MacOS/rymoux" || printf '警告：旧备份没有清理完，应用已正常安装。\n' >&2
open "$target"
