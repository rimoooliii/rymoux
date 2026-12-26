# Rymoux for Mac

Mac 0.0.1 · Apple 芯片 · macOS 13 及以上

[下载 Mac 0.0.1](https://github.com/rimoooliii/rymoux/releases/tag/mac-v0.0.1) · [项目介绍](https://github.com/rimoooliii/rymoux/blob/main/README.md) · [设计说明](docs/design.md) · [许可证](LICENSE)

Rymoux 是一个 agent 工作台：在一个窗口里使用 Codex、Claude Code、Antigravity（Gemini）和 DeepSeek Harness，做研究、写代码、读书写作。

这是 Mac 版的开发分支。Windows 版在 [windows 分支](https://github.com/rimoooliii/rymoux/tree/windows) 单独维护，两边的版本号各自计算。

- <a href="https://github.com/claude"><img src="https://avatars.githubusercontent.com/u/81847?s=48&amp;v=4" width="24" height="24" align="middle" alt="@claude"></a> Claude 参与了 Mac 版和 Windows 版的开发与测试。
- <a href="https://github.com/codex"><img src="https://avatars.githubusercontent.com/u/267193182?s=48&amp;v=4" width="24" height="24" align="middle" alt="@codex"></a> OpenAI Codex 参与了 Windows 版的开发与测试。

## 安装

1. 从 [发布页](https://github.com/rimoooliii/rymoux/releases/tag/mac-v0.0.1) 下载 `Rymoux_0.0.1_arm64.dmg`，可以用同名的 `.sha256` 文件核对。
2. 打开 dmg，把 Rymoux 拖进 Applications（应用程序）。
3. 安装包没有经过 Apple 公证。第一次打开被拦住时，到“系统设置 → 隐私与安全性”，点“仍要打开”。
4. 第一次启动会打开“设置 → 运行时”，按那里的命令安装并登录至少一个 agent。

更新时先等正在进行的回复结束，退出 Rymoux，再用新的安装包替换。对话和设置存在 `~/.local-ai-client`，替换应用不会动它们。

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
| `desktop/macos/` | Mac 外壳（Swift）：窗口、菜单、通知、Mya |
| `src/web/` | 界面（React） |
| `src/server/` | 本地服务（Node.js、Hono），只在 `127.0.0.1` 上监听 |
| `src/server/agents/` | 各家 agent，每家一个文件 |
| `companion/` | 桌面伴随 Mya |
| `templates/` | 新项目模板 |
| `tests/` | 测试 |
| `docs/` | 设计、运行时能力和工作日志 |

参与开发前请先读 [AGENTS.md](AGENTS.md) 和 [docs/design.md](docs/design.md)。

## 许可证

[PolyForm Noncommercial 1.0.0](LICENSE)。个人和其他非商业用途可以免费使用、修改和分享，不可商用。星云影像来自 NASA、ESA、CSA 等机构，按 CC BY 4.0 使用，署名见应用内；第三方组件的许可证在应用包的 `THIRD-PARTY-NOTICES.txt` 里。
