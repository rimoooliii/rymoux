#!/bin/bash
# A copy of the installed Rymoux for taking the pictures: the same app, name and look, with an identity, a port and an
# empty data folder of its own (~/.rymoux-shoot), so that no private conversation can appear. The installed app and its
# data are only read. Usage: bash promo/work/prepare.sh <empty folder>
set -euo pipefail
from=/Applications/Rymoux.app
to="${1:?用法：bash promo/work/prepare.sh <一个空文件夹>}"
mkdir -p "$to"
[[ -z "$(ls -A "$to")" ]] || { printf '%s 不是空的\n' "$to" >&2; exit 1; }
app="$to/Rymoux.app"
/usr/bin/ditto "$from" "$app"
plist() { /usr/libexec/PlistBuddy -c "$1" "$app/Contents/Info.plist"; }
plist 'Set :CFBundleIdentifier local.rymoux.shoot'
plist 'Set :CFBundleURLTypes:0:CFBundleURLName local.rymoux.shoot.message'
plist 'Set :CFBundleURLTypes:0:CFBundleURLSchemes:0 rymoux-shoot'
plist 'Add :RymouxURLScheme string rymoux-shoot'
plist 'Add :RymouxPort string 4337'
plist 'Add :RymouxDataFolder string .rymoux-shoot'
/usr/bin/codesign --force --sign - "$app"
/usr/bin/codesign --verify --strict "$app"
printf '好了：%s\n' "$app"
