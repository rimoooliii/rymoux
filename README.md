# Rymoux

**Codex, Claude Code, Gemini. One interface.**

A workbench for agents on Mac and Windows. For research, code, reading and writing.

English · [中文](README.zh-CN.md) · [Website](https://rimoooliii.github.io/rymoux/) · [Download](https://github.com/rimoooliii/rymoux/releases) · [Report a problem](https://github.com/rimoooliii/rymoux/issues) · [Licence](LICENSE)

![The list of conversations, a conversation, a solar system page in the code column and an independent check in the side panel, all open](https://rimoooliii.github.io/rymoux/img/workspace-en.jpg)

## Contents

- [Highlights](#highlights)
- [Features](#features)
- [Download and install](#download-and-install)
- [Getting started](#getting-started)
- [Data and privacy](#data-and-privacy)
- [Building from source](#building-from-source)
- [Branches](#branches)
- [Contributing](#contributing)
- [Licence](#licence)
- [Image credits](#image-credits)

## Highlights

- **Switch agents without losing the thread.** Codex, Claude Code, Antigravity (Gemini) and DeepSeek Harness can take over from one another in the same conversation. The last few rounds, the files involved and the Git changes are handed over, and anything earlier can be looked up.
- **Select a passage, quote it or ask aside.** Wherever an answer raises a question, select that part: quote it in your reply, or take it to the side panel and leave the conversation as it is.
- **Speak instead of typing.** In Codex conversations, tap right ⌥ on Mac or right Ctrl on Windows and talk. The words appear at every pause. They are tidied lightly, or put the way you choose, such as a precise prompt, and one click brings back what you said.
- **Dictate in other apps, too.** On the Mac, switch it on in Settings, and the words go where the cursor is in the app you are working in. Select text first, and it is changed as you say. A small capsule at the bottom of the screen offers to take it back, copy it or put it another way.
- **Break in at any time.** On Mac, and in Codex and Antigravity on Windows, press Enter during a reply to change direction or ask a question. A running command is left to finish first, unless you would rather not wait.
- **One answers, another checks.** A second agent reviews the result independently in the side panel, side by side with the first.
- **For research as well as engineering.** Formulas set like a book, figures inside the answer, PDFs beside it, and export to PDF and LaTeX. Code, terminal and web preview sit next to the conversation.
- **Light.** No Electron: Swift on the Mac, Rust with Tauri on Windows. No model and no agent is bundled; the interface is all it brings.
- **Clear boundaries.** Login tokens are never extracted, and the service listens on your computer only. Deleting, installing, downloading and pushing always ask first.

![An answer with formulas, a table and figures](https://rimoooliii.github.io/rymoux/img/science-dark.webp)

## Features

- **Code column**: read, edit, run and test files, open a terminal, preview web pages and PDFs.
- **Changes**: every round lists its changes line by line. Undo what you don't want. On the Mac, every conversation keeps its own files, changes and results, even when several work in one folder.
- **Side by side**: split a large task among several agents; they take turns when they need the same file.
- **Permissions**: commands that only read the project go through. You are asked when it matters.
- **Export**: Markdown, JSONL, HTML, PDF and LaTeX. The last three need Pandoc or Quarto.
- **Appearance**: Chinese or English, dark or light, at any time. Behind every new conversation is a real nebula.

![A new conversation, the Orion Nebula behind it](https://rimoooliii.github.io/rymoux/img/home-en.webp)

### Agents

Rymoux brings no model. It runs the agents installed and signed in on your computer, and usage counts on your own accounts.

| Agent | Commands it needs |
|---|---|
| Codex | `codex` |
| Claude Code | `claude` and `claude-agent-acp` |
| Antigravity (Gemini) | `agy` |
| DeepSeek Harness | `dsh` |

The commands to install and sign in are in Rymoux under Settings → Runtime.

## Download and install

| System | Requirements | Download |
|---|---|---|
| Mac | macOS 13 or later, Apple silicon | [Mac 0.1.3](https://github.com/rimoooliii/rymoux/releases/tag/mac-v0.1.3) |
| Windows | Windows 10 1809 or later, 64-bit (x64) | [Windows 0.1.0](https://github.com/rimoooliii/rymoux/releases/tag/windows-v0.1.0) |

**Mac**: open the disk image and drag Rymoux to Applications. The app is not notarised by Apple. If macOS stops it the first time, go to System Settings → Privacy & Security and click Open Anyway.

**Windows**: run the installer; it needs no administrator rights. The installer is not signed. If SmartScreen appears, choose More info → Run anyway.

Each download has a `.sha256` file of the same name to check it against. To update, let running replies finish, quit Rymoux and install the new version. Conversations and settings stay. If dictation in other apps stops responding on a Mac afterwards, remove Rymoux from the Accessibility list and allow it again.

## Getting started

1. The first time, look at Settings → Runtime and make sure at least one agent is connected.
2. Choose a working folder. The agent reads and writes files in it.
3. Ask, all at once or step by step.

| Action | Mac | Windows |
|---|---|---|
| New conversation | <kbd>⌘</kbd> <kbd>N</kbd> | <kbd>Ctrl</kbd> <kbd>N</kbd> |
| Switch agent and model | <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>I</kbd> | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>I</kbd> |
| Code column | <kbd>⌘</kbd> <kbd>J</kbd> | <kbd>Ctrl</kbd> <kbd>J</kbd> |
| Dictate, in Codex conversations | the right <kbd>⌥</kbd> by itself | Tap right <kbd>Ctrl</kbd> |
| Dictate in other apps, once switched on in Settings → General | the right <kbd>⌥</kbd> by itself | not yet |
| Side panel | <kbd>⌘</kbd> <kbd>.</kbd> | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>A</kbd> |
| Changes | <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>D</kbd> | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>D</kbd> |
| Search every conversation | <kbd>⌘</kbd> <kbd>K</kbd> | <kbd>Ctrl</kbd> <kbd>K</kbd> |
| All commands | <kbd>⌘</kbd> <kbd>/</kbd> | <kbd>Ctrl</kbd> <kbd>/</kbd> |

## Data and privacy

- Conversations and settings are files on your computer: in `~/.local-ai-client` on the Mac, in `%LOCALAPPDATA%\Rymoux` on Windows. There is no Rymoux account and no cloud server.
- What you send goes to the provider of the model you choose, under its terms. Dictation is written down by the Codex you are signed in to; the microphone is on only while you record, and the recording is removed from your device after transcription. On Windows, unfinished recordings stay in the local draft until you retry or discard them.
- Dictation in other apps is off until you switch it on, and needs your permission under Privacy & Security → Accessibility. It is used to notice the key and to read and write the field with the cursor, nothing else. While it is on, Rymoux connects to your Codex as it starts. Text you select and ask to change is sent to Codex with your request. It does not work in password fields.
- Rymoux never extracts login tokens and writes nothing to `~/.claude` or `~/.codex`.
- The local service listens on `127.0.0.1` only.

## Building from source

You need Node.js 22.15 or later. Each system has its own branch, so name the branch when cloning.

**Mac**, with the Xcode command line tools (`xcode-select --install`):

```bash
git clone -b mac https://github.com/rimoooliii/rymoux.git
cd rymoux
npm run install:mac
```

**Windows**, with Rust (MSVC) and the Visual Studio C++ build tools; see the [Windows guide](https://github.com/rimoooliii/rymoux/blob/windows/docs/windows.md) (in Chinese):

```powershell
git clone -b windows https://github.com/rimoooliii/rymoux.git
cd rymoux
npm ci
npm run build:windows
```

The Mac app is written in Swift, the Windows app in Rust with Tauri. The interface is React, the local service Node.js with Hono.

## Branches

| Branch | Contents |
|---|---|
| [`mac`](https://github.com/rimoooliii/rymoux/tree/mac) | Development of the Mac version, tags `mac-v*` |
| [`windows`](https://github.com/rimoooliii/rymoux/tree/windows) | Development of the Windows version, tags `windows-v*` |
| `main` | This introduction and the website (`site/`). The code here is a snapshot from Mac 0.0.2; to develop or build, use the branches above |

The two versions are developed separately and numbered separately. The main features are the same; some details differ.

## Contributing

For problems and suggestions, open an [issue](https://github.com/rimoooliii/rymoux/issues) with your system, the Rymoux version and the steps to reproduce it. Settings → Advanced exports diagnostics, which contain no conversations.

Before sending code, read `AGENTS.md` and `docs/design.md` in the branch concerned (in Chinese), and open the pull request against `mac` or `windows`.

## Licence

[PolyForm Noncommercial 1.0.0](LICENSE). The source is available; commercial use is not permitted.

- Personal study, research and hobby projects, as well as schools, public research organisations, charities and government institutions, may use, change and share it free of charge.
- Commercial use is not covered.
- Third-party components are under their own licences.

Rymoux is a personal project. It is not affiliated with OpenAI, Anthropic, Google or DeepSeek. Product names belong to their owners.

## Image credits

The nebula images are from NASA, ESA, CSA, STScI and others, used under CC BY 4.0 and rendered as particles by Rymoux. The credit for each is shown in the app and on the website.
