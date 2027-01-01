#!/bin/bash
set -euo pipefail

app=${1:-}
variant=${2:-}
if [[ "$app" != /*.app || -e "$app" || -L "$app" || ! "$variant" =~ ^(demo|release)?$ ]]; then
    printf '用法: bash scripts/build-macos.sh /绝对路径/rymoux.app（新路径） [demo|release]\n' >&2
    exit 1
fi
arch=$(uname -m)
# Both variants are for other people's Macs: "release" is Rymoux itself, "demo" has its own identity.
[[ -n "$variant" ]] && arch=arm64

cd "$(dirname "$0")/.."
node=$(command -v node)
resources="$app/Contents/Resources"
bin="$resources/bin"
mkdir -p "$bin" "$app/Contents/MacOS"

cp desktop/macos/Info.plist "$app/Contents/Info.plist"
plist() { /usr/libexec/PlistBuddy -c "$1" "$app/Contents/Info.plist"; }
if [[ -n "$variant" ]]; then
    # Agents may be anywhere on another Mac: the terminal's own PATH finds them.
    plist 'Add :RymouxLoginPath string true'
    plist "Add :RymouxBase string ${RYMOUX_BASE:-未记录}"
fi
if [[ "$variant" == demo ]]; then
    # Rymoux Demo: its own identity, data and port (desktop/macos/Variant.swift reads the Rymoux* keys).
    plist 'Set :CFBundleDisplayName Rymoux Demo'
    plist 'Set :CFBundleName Rymoux Demo'
    plist 'Set :CFBundleIdentifier local.rymoux.demo'
    plist 'Set :CFBundleURLTypes:0:CFBundleURLName local.rymoux.demo.message'
    plist 'Set :CFBundleURLTypes:0:CFBundleURLSchemes:0 rymoux-demo'
    plist "Set :CFBundleShortVersionString $(cat desktop/macos/demo-version | cut -d' ' -f1)"
    plist "Set :CFBundleVersion $(cat desktop/macos/demo-version | cut -d' ' -f2)"
    plist 'Add :RymouxURLScheme string rymoux-demo'
    plist 'Add :RymouxPort string 4327'
    plist 'Add :RymouxDataFolder string .rymoux-demo'
    plist "Add :RymouxContact string ${RYMOUX_CONTACT_MAIL:-}"
fi
cp desktop/macos/parent-lifetime.mjs "$resources/"
if [[ -n "$variant" ]]; then
    if /usr/bin/lipo -info "$node" | grep -q 'Non-fat'; then cp "$node" "$bin/node"; else /usr/bin/lipo "$node" -thin arm64 -output "$bin/node"; fi
    chmod 755 "$bin/node"
    # A Homebrew node links Homebrew's libraries, which other Macs do not have.
    if [[ $(/usr/bin/lipo -archs "$bin/node") != arm64 ]] || /usr/bin/otool -L "$bin/node" | tail -n +2 | grep -vE '^[[:space:]]+(/usr/lib/|/System/Library/)'; then
        printf '内置的 node 必须是 arm64 且只依赖系统库。请改用 nodejs.org 的官方版本：%s\n' "$node" >&2
        exit 1
    fi
else
    cp -p "$node" "$bin/node"
fi

icon_dir=$(/usr/bin/mktemp -d "${TMPDIR:-/tmp}/rymoux-icon.XXXXXXXX")
trap 'rm -rf "$icon_dir"' EXIT
iconset="$icon_dir/AppIcon.iconset"
mkdir "$iconset"
for size in 16 32 128 256 512; do
    /usr/bin/sips -s format png -z "$size" "$size" desktop/macos/AppIcon.png \
        --out "$iconset/icon_${size}x${size}.png" >/dev/null
    retina=$((size * 2))
    /usr/bin/sips -s format png -z "$retina" "$retina" desktop/macos/AppIcon.png \
        --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
done
/usr/bin/iconutil -c icns "$iconset" -o "$resources/AppIcon.icns"

./node_modules/.bin/vite build --outDir "$resources/dist" --emptyOutDir
"$node" --input-type=module - "$resources/src/server" <<'JS'
import { build } from "vite";

// The server, rx (long-output compression) and the MCP bridge the agents start for the delegate tool.
await build({
  configFile: false,
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: true,
    target: "node22",
    outDir: process.argv[2],
    emptyOutDir: true,
    rolldownOptions: {
      input: { index: "src/server/index.ts", rx: "src/server/rx.ts", mcpBridge: "src/server/mcpBridge.ts" },
      output: { entryFileNames: "[name].mjs", chunkFileNames: "chunks/[name]-[hash].mjs" },
    },
  },
});
JS
cat > "$bin/rx" <<'SH'
#!/bin/sh
# rx <command…>: run a command, keep its whole output in Rymoux's data folder, print a short summary.
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
exec "$here/node" "$here/../src/server/rx.mjs" "$@"
SH
[[ "$variant" == demo ]] && /usr/bin/sed -i '' 's|^exec |export RYMOUX_DATA_DIR="${RYMOUX_DATA_DIR:-$HOME/.rymoux-demo}"\
exec |' "$bin/rx"
chmod +x "$bin/rx"
# KaTeX style and fonts for HTML export: the server bundle carries no node_modules.
mkdir -p "$resources/katex/fonts"
cp node_modules/katex/dist/katex.min.css "$resources/katex/"
cp node_modules/katex/dist/fonts/*.woff2 "$resources/katex/fonts/"

# The terminal's native part: the few files this Mac needs. Its helper is published without the permission to run.
pty="prebuilds/darwin-${arch/x86_64/x64}"
mkdir -p "$resources/node-pty/prebuilds"
cp node_modules/node-pty/{package.json,LICENSE} "$resources/node-pty/"
/usr/bin/rsync -a --exclude='*.map' --exclude='*.test.js' node_modules/node-pty/lib "$resources/node-pty/"
cp -R "node_modules/node-pty/$pty" "$resources/node-pty/prebuilds/"
chmod 755 "$resources/node-pty/$pty/spawn-helper"

# No agent program comes with the app (they are several hundred MB, and agy and Anthropic's Agent SDK may not be passed
# on): the user's own copies are found on the PATH that Rymoux.swift sets; the runtime check shows how to install one.
if [[ -n "$variant" ]]; then
    cp LICENSE "$resources/LICENSE.txt"
    "$node" scripts/third-party-notices.mjs > "$resources/THIRD-PARTY-NOTICES.txt"
fi

/usr/bin/xcrun swiftc -target "$arch-apple-macos13.0" -parse-as-library -enable-bare-slash-regex -O \
    -framework AppKit -framework WebKit \
    desktop/macos/Rymoux.swift desktop/macos/Variant.swift desktop/macos/Language.swift desktop/macos/RightOption.swift desktop/macos/OtherField.swift desktop/macos/DictationFloat.swift desktop/macos/SVGPrint.swift desktop/macos/PDFPages.swift -o "$app/Contents/MacOS/rymoux"
if [[ -n "$variant" ]]; then
    # Ad-hoc, and every executable: Rymoux's own certificate stays out of it.
    /usr/bin/codesign --force --sign - "$bin/node" "$resources/node-pty/$pty/spawn-helper" "$resources/node-pty/$pty/pty.node"
    /usr/bin/codesign --force --sign - "$app"
    /usr/bin/codesign --verify --deep --strict "$app"
    printf '%s\n' "$app"
    exit 0
fi
# The user's own certificate, which keeps the permissions of macOS from one version to the next. Made by hand and not
# trusted by the system, so not among the "valid" ones (-v); signing does not need that.
identity=$(/usr/bin/security find-identity -p codesigning 2>/dev/null | /usr/bin/awk '$3 == "\"rymoux" && $4 == "local" && $5 == "signing\"" {print $2; exit}')
if [[ -z "$identity" ]]; then
    printf '未找到 rymoux local signing，使用临时签名。\n' >&2
    identity=-
fi
/usr/bin/codesign --force --sign "$identity" "$app"
/usr/bin/codesign --verify --strict "$app"
printf '%s\n' "$app"
