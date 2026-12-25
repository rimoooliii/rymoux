#!/bin/bash
# Package Rymoux Demo from a tag into release/ (dist/ is emptied by every build). Installs and starts nothing, and touches neither the installed Rymoux
# nor its data. Usage: [RYMOUX_CONTACT_MAIL=<the address the Demo shows>] bash scripts/release-demo.sh <tag>
set -euo pipefail
cd "$(dirname "$0")/.."
repo=$PWD
tag=${1:-}
if [[ -z "$tag" ]] || ! commit=$(git rev-parse --verify --quiet "refs/tags/$tag^{commit}"); then
    printf '用法: bash scripts/release-demo.sh <标签>\n' >&2
    exit 1
fi
PATH="$PATH:/opt/homebrew/bin:$HOME/.local/share/rymoux-t1/bin/tools/aarch64:$HOME/Library/TinyTeX/bin/universal-darwin"
for tool in node npm pandoc xelatex; do command -v "$tool" >/dev/null || { printf '找不到 %s\n' "$tool" >&2; exit 1; }; done

work=$(cd "$(mktemp -d "${TMPDIR:-/tmp}/rymoux-demo.XXXXXXXX")" && pwd -P)
mounted=""
cleanup() { [[ -n "$mounted" ]] && /usr/bin/hdiutil detach "$mounted" -quiet || true; rm -rf "$work"; }
trap cleanup EXIT

# Only what the tag holds, so no local file can get in.
source="$work/source" stage="$work/stage" app="$work/stage/Rymoux Demo.app"
mkdir "$source" "$stage"
git archive "$tag" | tar -x -C "$source"
read -r version build < "$source/desktop/macos/demo-version"
(cd "$source" && npm ci --no-audit --no-fund && RYMOUX_BASE="$tag ${commit:0:10}" bash scripts/build-macos.sh "$app" demo)
(cd "$source/docs/demo" && pandoc 使用说明.md --from=markdown --pdf-engine=xelatex -H header.tex \
    -V documentclass=article -V fontsize=11pt -V geometry:margin=25mm -V colorlinks=true -o "$stage/使用说明.pdf")
ln -s /Applications "$stage/应用程序"

# Nothing but the app itself: no source maps, notes, tests or logs, and every executable signed.
if find "$app" \( -name '*.map' -o -name '*.md' -o -name '*.ndjson' -o -name '*.jsonl' -o -name '.git*' -o -name docs -o -name tasks -o -name tests -o -name fixtures \) | grep . ||
    grep -rlE 'sourceMappingURL=' "$app/Contents/Resources/dist" "$app/Contents/Resources/src"; then
    printf '包里有不该带的文件（见上）。\n' >&2
    exit 1
fi
while IFS= read -r -d '' file; do
    if /usr/bin/file -b "$file" | grep -q Mach-O; then /usr/bin/codesign --verify --strict "$file"; fi
done < <(find "$app" -type f -print0)
node "$source/scripts/scan-private.mjs" "$stage"

dmg="$work/Rymoux-Demo-$version.dmg"
/usr/bin/hdiutil create -volname "Rymoux Demo" -srcfolder "$stage" -fs HFS+ -format UDZO -quiet "$dmg"
mkdir "$work/volume"
/usr/bin/hdiutil attach "$dmg" -readonly -nobrowse -noautoopen -mountpoint "$work/volume" -quiet
mounted="$work/volume"
/usr/bin/codesign --verify --deep --strict "$work/volume/Rymoux Demo.app"
# The volume's own system folders (.Trashes…) cannot be read; everything put into it can.
node "$source/scripts/scan-private.mjs" "$dmg" "$work/volume/Rymoux Demo.app" "$work/volume/使用说明.pdf" "$work/volume/应用程序"
/usr/bin/hdiutil detach "$work/volume" -quiet
mounted=""

mkdir -p "$repo/release"
mv "$dmg" "$repo/release/"
printf 'Rymoux Demo %s（build %s），基于 %s\n' "$version" "$build" "$tag"
(cd "$repo/release" && /usr/bin/shasum -a 256 "$(basename "$dmg")")
