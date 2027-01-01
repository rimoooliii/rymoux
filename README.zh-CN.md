# Rymoux

**Codex、Claude Code、Gemini，一个界面。**

Mac 和 Windows 上的 agent 工作台。做研究，写代码，读书写作。

[English](README.md) · 中文 · [网站](https://rimoooliii.github.io/rymoux/) · [下载](https://github.com/rimoooliii/rymoux/releases) · [反馈问题](https://github.com/rimoooliii/rymoux/issues) · [许可证](LICENSE)

![会话列表、对话、代码栏里的太阳系网页和独立核对的侧栏，同时打开](https://rimoooliii.github.io/rymoux/img/workspace-zh.jpg)

## 目录

- [亮点](#亮点)
- [功能](#功能)
- [下载安装](#下载安装)
- [开始使用](#开始使用)
- [数据和隐私](#数据和隐私)
- [从源码构建](#从源码构建)
- [分支](#分支)
- [参与](#参与)
- [许可证](#许可证)
- [影像来源](#影像来源)

## 亮点

- **换 agent，上下文不断。** Codex、Claude Code、Antigravity（Gemini）和 DeepSeek Harness 可以在同一个会话里接力。最近几轮原文、涉及的文件和 Git 变动会一起交接，更早的内容随时能查回。
- **选中一段，引用，或问侧栏。** 回答里哪里有疑问，就选中哪里：引用到输入框，或者拿到侧栏去问，主对话不受打扰。
- **开口就能写。** 在 Codex 会话里，Mac 单按右 ⌥，Windows 单按右 Ctrl，边说边出字。口头禅和口误会轻轻理掉，也可以选一种润色，比如写成专业提示词；不满意，一键还原成原话。
- **在别的软件里也能说。** Mac 版在设置里打开后，字直接出在你正在用的软件里，光标在哪就出在哪；先选中一段再说，就按你说的改。屏幕下方一枚小胶囊，可以还原、复制，或换一种润色。
- **随时打断。** Mac 版和 Windows 版的 Codex、Antigravity 会话都支持在回复途中按 Enter 插话。正在跑的命令会先跑完，不想等也可以立刻打断。
- **一个作答，另一个核对。** 侧栏里让第二个 agent 独立检查，两份结果并排看。
- **为科研，也为工程。** 公式排得像书，图画在回答里，PDF 在旁边看，写完可以导出 PDF 和 LaTeX。代码、终端和网页预览，就在对话旁边。
- **轻巧。** 不用 Electron：Mac 版用 Swift，Windows 版用 Rust 和 Tauri。它不带模型，也不捆绑任何 agent，只做好界面这一件事。
- **边界清楚。** 不提取登录令牌，服务只在本机监听。删除、安装、下载和推送，每次先问你。

![一篇带公式、表格和图的回答](https://rimoooliii.github.io/rymoux/img/science-dark.webp)

## 功能

- **代码栏**　看文件、编辑、运行、测试、开终端，预览网页和 PDF。
- **改动**　每一轮改了哪些文件，逐行列出，不合意就撤回。Mac 版里，几个会话同在一个文件夹工作，文件、改动和结果也各归各的。
- **分头做**　大任务拆给几个 agent 同时做，要改同一个文件时自动排队。
- **权限**　只查看项目文件的命令直接放行，有风险的才问你。
- **导出**　Markdown、JSONL、HTML、PDF 和 LaTeX。后三种需要 Pandoc 或 Quarto。
- **外观**　中文英文，深色浅色，随时切换。每个新会话背后，是一片真实的星云。

![新会话，背后是猎户座星云](https://rimoooliii.github.io/rymoux/img/home-zh.webp)

### 支持的 agent

Rymoux 不带模型，它调用你电脑上装好并登录的 agent，用量算在你自己的账号里。

| Agent | 需要的命令 |
|---|---|
| Codex | `codex` |
| Claude Code | `claude` 和 `claude-agent-acp` |
| Antigravity（Gemini） | `agy` |
| DeepSeek Harness | `dsh` |

安装和登录的命令在 Rymoux 的“设置 → 运行时”里。

## 下载安装

| 系统 | 要求 | 下载 |
|---|---|---|
| Mac | macOS 13 或更高，Apple 芯片 | [Mac 0.1.3](https://github.com/rimoooliii/rymoux/releases/tag/mac-v0.1.3) |
| Windows | Windows 10 1809 或更高，64 位（x64） | [Windows 0.1.0](https://github.com/rimoooliii/rymoux/releases/tag/windows-v0.1.0) |

**Mac**：打开 dmg，把 Rymoux 拖进 Applications（应用程序）。安装包没有经过 Apple 公证，第一次打开被拦住时，到“系统设置 → 隐私与安全性”，点“仍要打开”。

**Windows**：运行安装程序，不需要管理员权限。安装包没有签名，出现 SmartScreen 提示时，点“更多信息 → 仍要运行”。

每个安装包都有同名的 `.sha256` 文件，可以用来核对。更新时先等正在进行的回复结束，退出 Rymoux，再装上新的安装包，对话和设置会保留。Mac 上更新后，如果在其他软件里语音输入没有反应，到“辅助功能”里移除 Rymoux，再重新允许。

## 开始使用

1. 第一次打开时，在“设置 → 运行时”确认至少一个 agent 显示“已连接”。
2. 选一个文件夹作为工作目录，agent 在里面读写文件。
3. 提问，可以一次写完，也可以边做边问。

| 操作 | Mac | Windows |
|---|---|---|
| 新会话 | <kbd>⌘</kbd> <kbd>N</kbd> | <kbd>Ctrl</kbd> <kbd>N</kbd> |
| 换 agent 和模型 | <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>I</kbd> | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>I</kbd> |
| 代码栏 | <kbd>⌘</kbd> <kbd>J</kbd> | <kbd>Ctrl</kbd> <kbd>J</kbd> |
| 语音输入，在 Codex 会话里 | 单按右边的 <kbd>⌥</kbd> | 单按右边的 <kbd>Ctrl</kbd> |
| 在其他软件里语音输入，先到“设置 → 常规”打开 | 单按右边的 <kbd>⌥</kbd> | 暂无 |
| 协作侧栏 | <kbd>⌘</kbd> <kbd>.</kbd> | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>A</kbd> |
| 看改动 | <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>D</kbd> | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>D</kbd> |
| 搜索全部对话 | <kbd>⌘</kbd> <kbd>K</kbd> | <kbd>Ctrl</kbd> <kbd>K</kbd> |
| 全部操作 | <kbd>⌘</kbd> <kbd>/</kbd> | <kbd>Ctrl</kbd> <kbd>/</kbd> |

## 数据和隐私

- 对话和设置是你电脑上的文件：Mac 在 `~/.local-ai-client`，Windows 在 `%LOCALAPPDATA%\Rymoux`。没有 Rymoux 账号，也没有云端服务器。
- 你发出的内容会交给所选模型的服务商，按它们的条款处理。语音输入由你登录的 Codex 转成文字；只有录音时麦克风才打开，录音转完就从本机删除。Windows 上未完成的录音保存在本地草稿里，可以重试或丢弃。
- 在其他软件里语音输入默认关闭，需要你在“隐私与安全性 → 辅助功能”里允许：只用来听这个键、读写光标所在的输入框，不读其他内容。打开后，Rymoux 启动时就会先连好你的 Codex。你选中并要求修改的文字，会和要求一起发给 Codex。密码框里不工作。
- Rymoux 不提取登录令牌，不改 `~/.claude` 和 `~/.codex`。
- 本地服务只在 `127.0.0.1` 上监听。

## 从源码构建

需要 Node.js 22.15 或更高。源码按系统分在两个分支里，克隆时要指定分支。

**Mac**，还需要 Xcode 命令行工具（`xcode-select --install`）：

```bash
git clone -b mac https://github.com/rimoooliii/rymoux.git
cd rymoux
npm run install:mac
```

**Windows**，还需要 Rust（MSVC）和 Visual Studio C++ 生成工具，详见 [Windows 说明](https://github.com/rimoooliii/rymoux/blob/windows/docs/windows.md)：

```powershell
git clone -b windows https://github.com/rimoooliii/rymoux.git
cd rymoux
npm ci
npm run build:windows
```

Mac 外壳用 Swift，Windows 外壳用 Rust 和 Tauri；界面用 React，本地服务用 Node.js 和 Hono。

## 分支

| 分支 | 内容 |
|---|---|
| [`mac`](https://github.com/rimoooliii/rymoux/tree/mac) | Mac 版的开发，标签 `mac-v*` |
| [`windows`](https://github.com/rimoooliii/rymoux/tree/windows) | Windows 版的开发，标签 `windows-v*` |
| `main` | 项目介绍和网站（`site/`）。这里的代码是 Mac 0.0.2 时的一份存档，开发和构建请用上面两个分支 |

两个版本分开开发，版本号各自计算，主要功能相同，细节会有差别。

## 参与

发现问题或有建议，请到 [Issues](https://github.com/rimoooliii/rymoux/issues) 说明系统、Rymoux 版本和重现的步骤。“设置 → 高级”可以导出诊断信息，里面不含对话内容。

提交代码前，请先读对应分支的 `AGENTS.md` 和 `docs/design.md`，并把 Pull Request 指向 `mac` 或 `windows`。

## 许可证

[PolyForm Noncommercial 1.0.0](LICENSE)，源码公开，不可商用。

- 个人学习、研究和兴趣项目，以及学校、公共研究机构、公益组织和政府机构，可以免费使用、修改和分享。
- 商业用途不在许可范围内。
- 第三方组件按各自的许可证使用。

Rymoux 是个人项目，与 OpenAI、Anthropic、Google、DeepSeek 没有隶属关系，产品名称归各自所有。

## 影像来源

星云影像来自 NASA、ESA、CSA、STScI 等机构，按 CC BY 4.0 使用，由 Rymoux 做粒子化处理，每张的署名见应用和网站。
