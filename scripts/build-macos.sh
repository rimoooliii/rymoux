#!/bin/bash
set -euo pipefail

app=${1:-}
variant=${2:-}
if [[ "$app" != /*.app || -e "$app" || -L "$app" || ( -n "$variant" && "$variant" != demo ) ]]; then
    printf '用法: bash scripts/build-macos.sh /绝对路径/rymoux.app（新路径） [demo]\n' >&2
    exit 1
fi
arch=$(uname -m)
[[ "$variant" == demo ]] && arch=arm64

cd "$(dirname "$0")/.."
node=$(command -v node)
resources="$app/Contents/Resources"
bin="$resources/bin"
mkdir -p "$bin" "$app/Contents/MacOS"

cp desktop/macos/Info.plist "$app/Contents/Info.plist"
if [[ "$variant" == demo ]]; then
    # Rymoux Demo: its own identity, data, port and Keychain entry (desktop/macos/Variant.swift reads the Rymoux* keys).
    plist() { /usr/libexec/PlistBuddy -c "$1" "$app/Contents/Info.plist"; }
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
    plist 'Add :RymouxKeychainService string local.rymoux.demo.deepseek'
    plist 'Add :RymouxLoginPath string true'
    plist "Add :RymouxContact string ${RYMOUX_CONTACT_MAIL:-}"
    plist "Add :RymouxBase string ${RYMOUX_BASE:-未记录}"
fi
cp desktop/macos/parent-lifetime.mjs "$resources/"
mkdir -p "$resources/companion"
cp companion/{desktop.html,desktop.js,original.js,eyes.js,rig.js,motion.js,performance.js,magic.js,dial.js} "$resources/companion/"
if [[ "$variant" == demo ]]; then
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

if [[ "$variant" == demo ]]; then
    # Demo ships no agent CLI: agy is Google's, and claude-agent-acp needs Anthropic's Agent SDK (all rights reserved).
    # Users install them; the runtime check shows the commands.
    "$node" scripts/third-party-notices.mjs > "$resources/THIRD-PARTY-NOTICES.txt"
else
# Agent CLIs. Codex and the user's terminal may have different PATHs, so look in the usual install places and,
# failing that, reuse the copies bundled in the currently installed (or just replaced) Rymoux.
claude_acp_version=0.116.0
find_tool() {
    local name=$1 dir
    if command -v "$name" >/dev/null 2>&1; then command -v "$name"; return 0; fi
    for dir in "$HOME/.local/bin" /opt/homebrew/bin /usr/local/bin "$HOME/.antigravity/antigravity/bin" "$HOME/.antigravity/bin" \
        "$HOME/.npm-global/bin" "$HOME"/.nvm/versions/node/*/bin "$HOME"/.local/node-*/bin \
        /Applications/rymoux.app/Contents/Resources/bin /Applications/Rymoux.app/Contents/Resources/bin \
        "${TMPDIR:-/tmp}"/rymoux-install.*/previous.app/Contents/Resources/bin /tmp/rymoux-install.*/previous.app/Contents/Resources/bin \
        /private/var/folders/*/*/T/rymoux-install.*/previous.app/Contents/Resources/bin; do
        if [[ -x "$dir/$name" ]]; then printf '%s\n' "$dir/$name"; return 0; fi
    done
    return 1
}

if agy=$(find_tool agy); then
    cp -pL "$agy" "$bin/agy"
    printf 'Antigravity：使用 %s\n' "$agy" >&2
else
    printf '警告：未找到 agy，Antigravity 将不可用。安装：curl -fsSL https://antigravity.google/cli/install.sh | bash\n' >&2
fi

suffix=/@agentclientprotocol/claude-agent-acp/dist/index.js
adapter=""
if found=$(find_tool claude-agent-acp); then adapter=$("$node" -p 'require("node:fs").realpathSync(process.argv[1])' "$found"); fi
mkdir -p "$resources/claude-acp/node_modules"
if [[ "$adapter" == */node_modules"$suffix" ]]; then
    /usr/bin/rsync -a --exclude='/@zed-industries' --exclude='/.bin' "${adapter%"$suffix"}/" "$resources/claude-acp/node_modules/"
    printf 'Claude Code ACP：使用 %s\n' "$adapter" >&2
elif npm install --prefix "$resources/claude-acp" --no-audit --no-fund --no-save --omit=dev \
        "@agentclientprotocol/claude-agent-acp@$claude_acp_version" >&2; then
    printf 'Claude Code ACP：已安装 %s 到应用内\n' "$claude_acp_version" >&2
else
    printf '警告：未找到 claude-agent-acp，也无法从 npm 安装，Claude Code 将不可用。\n' >&2
fi
if [[ -f "$resources/claude-acp/node_modules$suffix" ]]; then
    ln -sf "../claude-acp/node_modules$suffix" "$bin/claude-agent-acp"
    chmod +x "$resources/claude-acp/node_modules$suffix"
fi
fi

/usr/bin/xcrun swiftc -target "$arch-apple-macos13.0" -parse-as-library -enable-bare-slash-regex -O \
    -framework AppKit -framework WebKit -framework Security \
    desktop/macos/Rymoux.swift desktop/macos/Variant.swift desktop/macos/Language.swift desktop/macos/Companion.swift desktop/macos/DeepSeekKeychain.swift desktop/macos/SVGPrint.swift -o "$app/Contents/MacOS/rymoux"
if [[ "$variant" == demo ]]; then
    # Ad-hoc, and every executable: Rymoux's own certificate stays out of it.
    /usr/bin/codesign --force --sign - "$bin/node"
    /usr/bin/codesign --force --sign - "$app"
    /usr/bin/codesign --verify --deep --strict "$app"
    printf '%s\n' "$app"
    exit 0
fi
identity=$(/usr/bin/security find-identity -v -p codesigning 2>/dev/null | /usr/bin/awk '$3 == "\"rymoux" && $4 == "local" && $5 == "signing\"" {print $2; exit}')
if [[ -z "$identity" ]]; then
    printf '未找到 rymoux local signing，使用临时签名。\n' >&2
    identity=-
fi
/usr/bin/codesign --force --sign "$identity" "$app"
/usr/bin/codesign --verify --strict "$app"
printf '%s\n' "$app"
