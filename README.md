# Rymoux for Windows

English · [中文](README.zh-CN.md)

Talk to AI, edit project files and read PDFs in one interface, then check line by line what each round has changed. Rymoux uses the command-line agents signed in on your computer, and you can switch between them within the same conversation.

**[Download Windows 0.1.0 · x64](https://github.com/rimoooliii/rymoux/releases/download/windows-v0.1.0/Rymoux_0.1.0_x64-setup.exe)** · [SHA-256](https://github.com/rimoooliii/rymoux/releases/download/windows-v0.1.0/Rymoux_0.1.0_x64-setup.exe.sha256) · [Release notes](https://github.com/rimoooliii/rymoux/releases/tag/windows-v0.1.0) · [Report a problem](https://github.com/rimoooliii/rymoux/issues)

![The list of conversations, a conversation, a solar system page in the code column and an independent check in the side panel, all open](https://rimoooliii.github.io/rymoux/img/workspace-win-en.jpg)

## Highlights

- **Switch agents without losing the thread.** Codex, Claude Code, Antigravity (Gemini) and DeepSeek Harness can take over from one another in the same conversation. The last few rounds, the files involved and the Git changes are handed over, and anything earlier can be looked up.
- **Select a passage, quote it or ask aside.** Wherever an answer raises a question, select that part: quote it in your reply, or take it to the side panel and leave the conversation as it is.
- **One answers, another checks.** A second agent reviews the result independently in the side panel, side by side with the first.
- **For research as well as engineering.** Formulas set like a book, figures inside the answer, PDFs beside it, and export to PDF and LaTeX. Code, terminal and web preview sit next to the conversation.
- **Light.** No Electron; the app is written in Rust with Tauri. No model and no agent is bundled; the interface is all it brings.
- **Clear boundaries.** Login tokens are never extracted, and the service listens on your computer only. Deleting, installing, downloading and pushing always ask first.

## Features

- **Project conversations**: choose a working folder for each conversation and add requirements at any time. With Codex and Antigravity, press Enter during a reply to change direction or ask a question. When a tool is running, you can wait for it to finish, interrupt it now or cancel the new message. Other agents keep the existing queue.
- **Dictation** in Codex conversations uses the microphone button or a tap of the right Ctrl key. Enter stops recording. Review the text before sending it. Choose a voice editing style under Guidelines. Unfinished audio stays in the local draft for retry or deletion. Successful transcription removes the audio from the draft.
- **Files and previews**: edit code beside the conversation, switch Markdown between source and preview, zoom pictures and PDFs. Tabs and reading positions come back with the conversation.
- **Checking changes**: see the differences round by round. Undoing keeps files you have edited by hand since. If saving meets a conflict, you can compare both versions.
- **Side panel**: let another agent check a result independently while the main conversation goes on.

## Install and update

For **Windows 10 1809 or later**, including Windows 11. Intel and AMD x64 computers use the same installer.

1. Download the installer and the `.sha256` file of the same name from the [Windows 0.1.0 release page](https://github.com/rimoooliii/rymoux/releases/tag/windows-v0.1.0) into the same folder.
2. The installer is not signed. Open PowerShell in that folder and run the commands below. `True` means that the file matches the published checksum. If the result is `False`, do not run it.
3. Run the installer once you trust its source. Before updating, let replies finish and quit Rymoux. Conversations and settings are kept.

```powershell
$file = '.\Rymoux_0.1.0_x64-setup.exe'
$expected = ((Get-Content -LiteralPath "$file.sha256" -Raw).Trim() -split '\s+')[0]
(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -eq $expected
```

## Quick start

Rymoux comes without models or third-party command-line tools. Install and sign in to any one of these; usage counts on your own account.

| Agent | Commands it needs |
| --- | --- |
| Codex | `codex` |
| Claude Code | `claude` and `claude-agent-acp` |
| Antigravity (Gemini) | `agy` |
| DeepSeek Harness | `dsh` |

1. Open **Settings → Runtimes**. Follow the instructions to install and sign in, check again, and make sure at least one shows **Connected**.
2. Start a conversation and choose a project folder and an agent. A sample project is fine for a first try.
3. Send, for example: "Please read this folder and tell me where the program starts. Don't change any files yet." When you want edits, say what may be changed.

## Shortcuts

| Keys | Action |
| --- | --- |
| `Ctrl+N` | New conversation |
| `Ctrl+J` | Open or close the code column |
| `Ctrl+Shift+A` | Open or close the side panel |
| `Ctrl+Shift+D` | See the changes |
| `Ctrl+Shift+B` | Only the nebula, in a new conversation; Esc to return |
| `Ctrl+/` | All commands |

## Data and privacy

Conversations and settings are in `%LOCALAPPDATA%\Rymoux`; uninstalling keeps this folder. Project files stay in the working folder you chose. The local service listens on `127.0.0.1` only.

The agent you choose may send messages, the contents of files and the output of commands to its provider. Check what you are allowing, and do not submit keys or private material.

## Building from source

You need Git, Node.js 22.15 or later, the Rust MSVC toolchain and the Visual Studio build tools with "Desktop development with C++". The export tests also need Pandoc. For the full setup see the [Windows developer guide](docs/windows.md) (Chinese).

```powershell
git clone --branch windows --single-branch https://github.com/rimoooliii/rymoux.git
Set-Location rymoux
npm ci
npm run check
npm test
npm run build:windows
```

The installer and its checksum go to `dist/windows/`. Building the branch gives you the current source. To reproduce the released version, use the tag [windows-v0.1.0](https://github.com/rimoooliii/rymoux/tree/windows-v0.1.0).

[Design](docs/design.md) · [Features and known limits](docs/windows.md#功能对照表) · [Work log](docs/worklog.md) (all in Chinese)

## Licence

Rymoux's own work is under [PolyForm Noncommercial 1.0.0](LICENSE). Commercial use needs separate permission. Keep the required notices when distributing copies. Third-party components, fonts and astronomical images keep their own licences; the sources and credits of the nebula images are shown in the app.
