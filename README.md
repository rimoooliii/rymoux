# Rymoux

**Codex、Claude Code、Gemini，一个窗口。**

Rymoux 是 Mac 和 Windows 上的 agent 工作台，用来做研究、写代码、读书写作。

[English](README.en.md) · [网站](https://rimoooliii.github.io/rymoux/) · [下载](https://github.com/rimoooliii/rymoux/releases) · [反馈问题](https://github.com/rimoooliii/rymoux/issues) · [许可证](LICENSE)

![深色界面：一个物理问题，和带公式、表格、图的回答](site/img/science-dark.webp)

## 目录

- [功能](#功能)
- [下载安装](#下载安装)
- [开始使用](#开始使用)
- [数据和隐私](#数据和隐私)
- [从源码构建](#从源码构建)
- [分支](#分支)
- [参与](#参与)
- [许可证](#许可证)
- [致谢](#致谢)

## 功能

- **换 agent，不换对话。** 四个 agent 和它们的模型在同一张菜单里。换过去时，最近的对话和涉及的文件一起交接，不用重讲。
- **对话旁边就是代码栏。** 看文件、编辑、运行、测试，预览网页和 PDF。
- **另一个 agent 独立核对。** 侧栏里可以再开一个会话，单独检查结果。
- **改动看得见，也能撤回。** 每一轮改了哪些文件，逐行列出。
- **有风险的才问你。** 只查看项目文件的命令直接放行；删除、安装、联网下载和推送，每次都由你决定。
- **适合长文和公式。** 数学公式、图表、折叠的论证，排版清楚；可以导出 Markdown、JSONL、HTML、PDF 和 LaTeX。
- **中文英文，深色浅色，** 随时切换。每个新会话的背景是一片真实的星云。

![对话旁边的代码栏里预览太阳系网页](site/img/solar.webp)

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
| Mac | macOS 13 或更高，Apple 芯片 | [Mac 0.0.1](https://github.com/rimoooliii/rymoux/releases/tag/mac-v0.0.1) |
| Windows | Windows 10 1809 或更高，64 位（x64） | [Windows 0.0.2](https://github.com/rimoooliii/rymoux/releases/tag/windows-v0.0.2) |

**Mac**：打开 dmg，把 Rymoux 拖进 Applications（应用程序）。安装包没有经过 Apple 公证，第一次打开被拦住时，到“系统设置 → 隐私与安全性”，点“仍要打开”。

**Windows**：运行安装程序，不需要管理员权限。安装包没有签名，出现 SmartScreen 提示时，点“更多信息 → 仍要运行”。

每个安装包都有同名的 `.sha256` 文件，可以用来核对。更新时先等正在进行的回复结束，退出 Rymoux，再装上新的安装包，对话和设置会保留。

## 开始使用

1. 第一次打开时，在“设置 → 运行时”确认至少一个 agent 显示“已连接”。
2. 选一个文件夹作为工作目录，agent 在里面读写文件。
3. 提问，可以一次写完，也可以边做边问。

| 操作 | Mac | Windows |
|---|---|---|
| 新会话 | <kbd>⌘</kbd> <kbd>N</kbd> | <kbd>Ctrl</kbd> <kbd>N</kbd> |
| 换 agent 和模型 | <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>I</kbd> | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>I</kbd> |
| 代码栏 | <kbd>⌘</kbd> <kbd>J</kbd> | <kbd>Ctrl</kbd> <kbd>J</kbd> |
| 协作侧栏 | <kbd>⌘</kbd> <kbd>.</kbd> | <kbd>Ctrl</kbd> <kbd>.</kbd> |
| 看改动 | <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>D</kbd> | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>D</kbd> |
| 搜索全部对话 | <kbd>⌘</kbd> <kbd>K</kbd> | <kbd>Ctrl</kbd> <kbd>K</kbd> |
| 全部操作 | <kbd>⌘</kbd> <kbd>/</kbd> | <kbd>Ctrl</kbd> <kbd>/</kbd> |

## 数据和隐私

- 对话和设置是你电脑上的文件：Mac 在 `~/.local-ai-client`，Windows 在 `%LOCALAPPDATA%\Rymoux`。没有 Rymoux 账号，也没有云端服务器。
- 你发出的内容会交给所选模型的服务商，按它们的条款处理。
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
| `main` | 项目介绍和网站（`site/`）。这里的代码是 Mac 0.0.1 时的一份存档，开发和构建请用上面两个分支 |

两个版本分开开发，版本号各自计算，主要功能相同，细节会有差别。

## 参与

发现问题或有建议，请到 [Issues](https://github.com/rimoooliii/rymoux/issues) 说明系统、Rymoux 版本和重现的步骤。“设置 → 高级”可以导出诊断信息，里面不含对话内容。

提交代码前，请先读对应分支的 `AGENTS.md` 和 `docs/design.md`，并把 Pull Request 指向 `mac` 或 `windows`。

## 许可证

[PolyForm Noncommercial 1.0.0](LICENSE)，源码公开，不可商用。

- 个人学习、研究和兴趣项目，以及学校、公共研究机构、公益组织和政府机构，可以免费使用、修改和分享。
- 商业用途不在许可范围内。
- 第三方组件按各自的许可证使用。

## 致谢

- <a href="https://github.com/claude"><img src="https://avatars.githubusercontent.com/u/81847?s=48&amp;v=4" width="24" height="24" align="middle" alt="@claude"></a> Claude 参与了 Mac 版和 Windows 版的开发与测试。
- <a href="https://github.com/codex"><img src="https://avatars.githubusercontent.com/u/267193182?s=48&amp;v=4" width="24" height="24" align="middle" alt="@codex"></a> OpenAI Codex 参与了 Windows 版的开发与测试。

星云影像来自 NASA、ESA、CSA、STScI 等机构，按 CC BY 4.0 使用，由 Rymoux 做粒子化处理，每张的署名见应用和网站。

Rymoux 是个人项目，与 OpenAI、Anthropic、Google、DeepSeek 没有隶属关系，产品名称归各自所有。
