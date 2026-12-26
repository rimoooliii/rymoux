# Rymoux for Mac

Mac 0.0.1 · Apple silicon · macOS 13 or later

English · [中文](README.zh-CN.md) · [Download Mac 0.0.1](https://github.com/rimoooliii/rymoux/releases/tag/mac-v0.0.1) · [About Rymoux](https://github.com/rimoooliii/rymoux/blob/main/README.md) · [Design (Chinese)](docs/design.md) · [Licence](LICENSE)

Codex, Claude Code, Antigravity (Gemini) and DeepSeek Harness in one interface. For research, code, reading and writing.

This is the development branch of the Mac version. The Windows version is maintained in the [windows branch](https://github.com/rimoooliii/rymoux/tree/windows); each has its own version numbers.

## Install

1. Download `Rymoux_0.0.1_arm64.dmg` from the [release page](https://github.com/rimoooliii/rymoux/releases/tag/mac-v0.0.1). The `.sha256` file of the same name is there to check it against.
2. Open the disk image and drag Rymoux to Applications.
3. The app is not notarised by Apple. If macOS stops it the first time, go to System Settings → Privacy & Security and click Open Anyway.
4. The first start opens Settings → Runtimes. Use the commands there to install and sign in to at least one agent.

To update, let running replies finish, quit Rymoux and replace it with the new version. Conversations and settings are in `~/.local-ai-client` and stay as they are.

## Building from source

You need Node.js 22.15 or later and the Xcode command line tools (`xcode-select --install`).

```bash
git clone -b mac https://github.com/rimoooliii/rymoux.git
cd rymoux
npm run install:mac
```

The script installs the dependencies, checks, backs up existing data, builds, puts the app into Applications and opens it.

| Command | What it does |
|---|---|
| `npm ci` | Install the dependencies |
| `npm run check` | Check types, and that every text exists in Chinese and English |
| `npm test` | Run the tests; those for export need Pandoc and XeLaTeX |
| `npm run build` | Build the page |
| `npm run install:mac` | Build and install on this Mac |
| `bash scripts/release-macos.sh <tag>` | Package the disk image and its checksum into `release/` |

## Folders

| Folder | Contents |
|---|---|
| `desktop/macos/` | The Mac app (Swift): window, menus, notifications, Mya |
| `src/web/` | The interface (React) |
| `src/server/` | The local service (Node.js, Hono), on `127.0.0.1` only |
| `src/server/agents/` | The agents, one file each |
| `companion/` | Mya, the desktop companion |
| `templates/` | Templates for new projects |
| `tests/` | Tests |
| `docs/` | Design, runtime capabilities and work log (Chinese) |

Before contributing, read [AGENTS.md](AGENTS.md) and [docs/design.md](docs/design.md).

## Licence

[PolyForm Noncommercial 1.0.0](LICENSE). Free to use, change and share for personal and other noncommercial purposes; commercial use is not permitted. The nebula images are from NASA, ESA, CSA and others under CC BY 4.0, credited in the app. The licences of third-party components are in `THIRD-PARTY-NOTICES.txt` inside the app.
