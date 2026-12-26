#!/bin/bash
# Package Rymoux for other Macs (Apple silicon) into release/: a disk image and its checksum. Installs and starts nothing,
# and touches neither the installed Rymoux nor its data. Usage: bash scripts/release-macos.sh <tag, branch or commit>
set -euo pipefail
cd "$(dirname "$0")/.."
repo=$PWD
if [[ -z "${1:-}" ]] || ! commit=$(git rev-parse --verify --quiet "$1^{commit}"); then
    printf '用法: bash scripts/release-macos.sh <标签、分支或提交>\n' >&2
    exit 1
fi

work=$(cd "$(mktemp -d "${TMPDIR:-/tmp}/rymoux-release.XXXXXXXX")" && pwd -P)
mounted=""
cleanup() { [[ -n "$mounted" ]] && /usr/bin/hdiutil detach "$mounted" -quiet || true; rm -rf "$work"; }
trap cleanup EXIT

# Only what the commit holds, so no local file can get in.
source="$work/source" stage="$work/stage" app="$work/stage/Rymoux.app"
mkdir "$source" "$stage"
git archive "$commit" | tar -x -C "$source"
version=$(node -p 'require(process.argv[1]).version' "$source/package.json")
(cd "$source" && npm ci --no-audit --no-fund && RYMOUX_BASE="$version ${commit:0:10}" bash scripts/build-macos.sh "$app" release)
ln -s /Applications "$stage/Applications"

# Nothing but the app itself: no source maps, notes, tests or logs, and every executable signed.
if find "$app" \( -name '*.map' -o -name '*.md' -o -name '*.ndjson' -o -name '*.jsonl' -o -name '.git*' -o -name docs -o -name tests -o -name fixtures \) | grep . ||
    grep -rlE 'sourceMappingURL=' "$app/Contents/Resources/dist" "$app/Contents/Resources/src"; then
    printf '包里有不该带的文件（见上）。\n' >&2
    exit 1
fi
while IFS= read -r -d '' file; do
    if /usr/bin/file -b "$file" | grep -q Mach-O; then /usr/bin/codesign --verify --strict "$file"; fi
done < <(find "$app" -type f -print0)
node scripts/scan-private.mjs "$stage"

name="Rymoux_${version}_arm64.dmg"
/usr/bin/hdiutil create -volname Rymoux -srcfolder "$stage" -fs HFS+ -format UDZO -quiet "$work/$name"
mkdir "$work/volume"
/usr/bin/hdiutil attach "$work/$name" -readonly -nobrowse -noautoopen -mountpoint "$work/volume" -quiet
mounted="$work/volume"
/usr/bin/codesign --verify --deep --strict "$mounted/Rymoux.app"
/usr/bin/hdiutil detach "$mounted" -quiet
mounted=""

mkdir -p "$repo/release"
mv -f "$work/$name" "$repo/release/"
cd "$repo/release"
/usr/bin/shasum -a 256 "$name" | tee "$name.sha256"
