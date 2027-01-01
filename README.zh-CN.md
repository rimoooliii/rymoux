# Rymoux for Mac

Mac 0.1.3 · Apple 芯片 · macOS 13 及以上

[English](README.md) · 中文 · [下载 Mac 0.1.3](https://github.com/rimoooliii/rymoux/releases/tag/mac-v0.1.3) · [项目介绍](https://github.com/rimoooliii/rymoux/blob/main/README.zh-CN.md) · [设计说明](docs/design.md) · [许可证](LICENSE)

Codex、Claude Code、Antigravity（Gemini）和 DeepSeek Harness，一个界面。做研究，写代码，读书写作。

这是 Mac 版的开发分支。Windows 版在 [windows 分支](https://github.com/rimoooliii/rymoux/tree/windows) 单独维护，两边的版本号各自计算。

![会话列表、对话、代码栏里的太阳系网页和独立核对的侧栏，同时打开](https://rimoooliii.github.io/rymoux/img/workspace-zh.jpg)

## 亮点

- **换 agent，上下文不断。** Codex、Claude Code、Antigravity（Gemini）和 DeepSeek Harness 可以在同一个会话里接力。最近几轮原文、涉及的文件和 Git 变动会一起交接，更早的内容随时能查回。
- **选中一段，引用，或问侧栏。** 回答里哪里有疑问，就选中哪里：引用到输入框，或者拿到侧栏去问，主对话不受打扰。
- **开口就能写。** 在 Codex 会话里单按右边的 ⌥，边说边出字。口头禅和口误会轻轻理掉，也可以选一种润色，比如写成专业提示词；不满意，一键还原成原话。先选中一段再说，就按你说的改。
- **在其他软件里也能说。** 在设置里打开后，Rymoux 在后台时单按右边的 ⌥，字直接出在光标处；先选中一段再说，就按你说的改。屏幕下方只有一枚小胶囊，说完可以还原、复制，或换一种润色，几秒后自己消失。
- **随时打断。** 回复途中发出的消息马上送到，agent 停下来，照新的方向接着做。正在跑的命令会先跑完，不想等也可以立刻打断。
- **一个作答，另一个核对。** 侧栏里让第二个 agent 独立检查，两份结果并排看。
- **为科研，也为工程。** 公式排得像书，图画在回答里，PDF 在旁边看，写完可以导出 PDF 和 LaTeX。代码、终端和网页预览，就在对话旁边。
- **文件各归各的会话。** 几个会话同时在一个文件夹里工作，各自的文件、改动和结果也分得清楚。
- **轻巧。** 不用 Electron，外壳用 Swift 写成。它不带模型，也不捆绑任何 agent，只做好界面这一件事。
- **边界清楚。** 不提取登录令牌，服务只在本机监听。删除、安装、下载和推送，每次先问你。

## 安装

1. 从 [发布页](https://github.com/rimoooliii/rymoux/releases/tag/mac-v0.1.3) 下载 `Rymoux_0.1.3_arm64.dmg`，可以用同名的 `.sha256` 文件核对。
2. 打开 dmg，把 Rymoux 拖进 Applications（应用程序）。
3. 安装包没有经过 Apple 公证。第一次打开被拦住时，到“系统设置 → 隐私与安全性”，点“仍要打开”。
4. 第一次启动会打开“设置 → 运行时”，按那里的命令安装并登录至少一个 agent。

更新时先等正在进行的回复结束，退出 Rymoux，再用新的安装包替换。对话和设置存在 `~/.local-ai-client`，替换应用不会动它们。

第一次用语音输入时，macOS 会询问麦克风权限。只有录音时麦克风才打开。录音交给你登录的 Codex 转成文字，转完就从本机删除。

在其他软件里语音输入默认关闭，到“设置 → 常规”打开。它需要 Codex，也需要你在“系统设置 → 隐私与安全性 → 辅助功能”里允许 Rymoux：只用来听这个键、读写光标所在的输入框，不读其他内容。打开后，Rymoux 启动时就会先连好你的 Codex，第一句话不用等。你选中并要求修改的文字，会和要求一起发给 Codex。密码框里不工作。有的软件不让替换文字，这时新的版本会放进剪贴板。

更新后如果在其他软件里没有反应，到“辅助功能”里移除 Rymoux，再重新允许。安装包没有 Apple 开发者签名，macOS 会把每个版本当成新的应用。

## 从源码构建

需要 Node.js 22.15 或更高，以及 Xcode 命令行工具（`xcode-select --install`）。

```bash
git clone -b mac https://github.com/rimoooliii/rymoux.git
cd rymoux
npm run install:mac
```

脚本会安装依赖、检查、备份已有的数据、构建，再把应用放进“应用程序”并打开。

| 命令 | 作用 |
|---|---|
| `npm ci` | 安装依赖 |
| `npm run check` | 类型检查，并确认界面文字中英文齐全 |
| `npm test` | 运行测试；导出测试需要 Pandoc 和 XeLaTeX |
| `npm run build` | 构建网页 |
| `npm run install:mac` | 构建并安装到本机 |
| `bash scripts/release-macos.sh <标签>` | 打包 dmg 和校验文件到 `release/` |

## 目录

| 位置 | 内容 |
|---|---|
| `desktop/macos/` | Mac 外壳（Swift）：窗口、菜单、通知 |
| `src/web/` | 界面（React） |
| `src/server/` | 本地服务（Node.js、Hono），只在 `127.0.0.1` 上监听 |
| `src/server/agents/` | 各家 agent，每家一个文件 |
| `templates/` | 新项目模板 |
| `tests/` | 测试 |
| `docs/` | 设计、运行时能力和工作日志 |

参与开发前请先读 [AGENTS.md](AGENTS.md) 和 [docs/design.md](docs/design.md)。

## 许可证

[PolyForm Noncommercial 1.0.0](LICENSE)。个人和其他非商业用途可以免费使用、修改和分享，不可商用。星云影像来自 NASA、ESA、CSA 等机构，按 CC BY 4.0 使用，署名见应用内；第三方组件的许可证在应用包的 `THIRD-PARTY-NOTICES.txt` 里。
