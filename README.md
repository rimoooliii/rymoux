# Rymoux for Mac

Mac 0.1.3 · Apple silicon · macOS 13 or later

English · [中文](README.zh-CN.md) · [Download Mac 0.1.3](https://github.com/rimoooliii/rymoux/releases/tag/mac-v0.1.3) · [About Rymoux](https://github.com/rimoooliii/rymoux/blob/main/README.md) · [Design (Chinese)](docs/design.md) · [Licence](LICENSE)

Codex, Claude Code, Antigravity (Gemini) and DeepSeek Harness in one interface. For research, code, reading and writing.

This is the development branch of the Mac version. The Windows version is maintained in the [windows branch](https://github.com/rimoooliii/rymoux/tree/windows); each has its own version numbers.

![The list of conversations, a conversation, a solar system page in the code column and an independent check in the side panel, all open](https://rimoooliii.github.io/rymoux/img/workspace-en.jpg)

## Highlights

- **Switch agents without losing the thread.** Codex, Claude Code, Antigravity (Gemini) and DeepSeek Harness can take over from one another in the same conversation. The last few rounds, the files involved and the Git changes are handed over, and anything earlier can be looked up.
- **Select a passage, quote it or ask aside.** Wherever an answer raises a question, select that part: quote it in your reply, or take it to the side panel and leave the conversation as it is.
- **Speak instead of typing.** In Codex conversations, press the right ⌥ by itself and talk; the words appear at every pause. They are tidied lightly, or put the way you choose, such as a precise prompt, and one click brings back what you said. Select text first, and it is changed as you say.
- **Dictate in other apps, too.** Switch it on in Settings, and the right ⌥ works while Rymoux is in the background: the words go where the cursor is. Select text first, and it is changed as you say. A small capsule at the bottom of the screen lets you take the polishing back, copy the text or have it put another way, and goes by itself.
- **Break in at any time.** What you send during a reply reaches the agent at once: it stops and follows the new direction. A running command is left to finish first, unless you would rather not wait.
- **One answers, another checks.** A second agent reviews the result independently in the side panel, side by side with the first.
- **For research as well as engineering.** Formulas set like a book, figures inside the answer, PDFs beside it, and export to PDF and LaTeX. Code, terminal and web preview sit next to the conversation.
- **Files kept apart.** Every conversation has its own files, changes and results, even when several work in the same folder at once.
- **Light.** No Electron; the app is written in Swift. No model and no agent is bundled; the interface is all it brings.
- **Clear boundaries.** Login tokens are never extracted, and the service listens on your computer only. Deleting, installing, downloading and pushing always ask first.

## Install

1. Download `Rymoux_0.1.3_arm64.dmg` from the [release page](https://github.com/rimoooliii/rymoux/releases/tag/mac-v0.1.3). The `.sha256` file of the same name is there to check it against.
2. Open the disk image and drag Rymoux to Applications.
3. The app is not notarised by Apple. If macOS stops it the first time, go to System Settings → Privacy & Security and click Open Anyway.
4. The first start opens Settings → Runtime. Use the commands there to install and sign in to at least one agent.

To update, let running replies finish, quit Rymoux and replace it with the new version. Conversations and settings are in `~/.local-ai-client` and stay as they are.

The first time you dictate, macOS asks for the microphone. It is on only while you record. Recordings go to the Codex you are signed in to, and are deleted from your Mac once they are written down.

Dictation in other apps is off until you switch it on in Settings → General. It needs Codex, and your permission under System Settings → Privacy & Security → Accessibility, which is used to notice the key and to read and write the field with the cursor, nothing else. While it is on, Rymoux connects to your Codex as it starts, so that the first words do not wait. Text you select and ask to change is sent to Codex with your request. It does not work in password fields. Where an app does not let the text be replaced, the new version is on the clipboard.

If dictation in other apps stops responding after an update, remove Rymoux from the Accessibility list and allow it again. The app carries no Apple developer signature, so macOS takes every version for a new app.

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
| `desktop/macos/` | The Mac app (Swift): window, menus, notifications |
| `src/web/` | The interface (React) |
| `src/server/` | The local service (Node.js, Hono), on `127.0.0.1` only |
| `src/server/agents/` | The agents, one file each |
| `templates/` | Templates for new projects |
| `tests/` | Tests |
| `docs/` | Design, runtime capabilities and work log (Chinese) |

Before contributing, read [AGENTS.md](AGENTS.md) and [docs/design.md](docs/design.md).

## Licence

[PolyForm Noncommercial 1.0.0](LICENSE). Free to use, change and share for personal and other noncommercial purposes; commercial use is not permitted. The nebula images are from NASA, ESA, CSA and others under CC BY 4.0, credited in the app. The licences of third-party components are in `THIRD-PARTY-NOTICES.txt` inside the app.
