# Rymoux for Windows

在一个窗口里和 AI 对话、编辑项目文件、阅读 PDF，再逐行核对这一轮改了什么。Rymoux 使用本机已登录的命令行工具，你可以在同一段对话里切换 Agent。

**[下载 Windows 0.0.2 · x64](https://github.com/rimoooliii/rymoux/releases/download/windows-v0.0.2/Rymoux_0.0.2_x64-setup.exe)** · [SHA-256](https://github.com/rimoooliii/rymoux/releases/download/windows-v0.0.2/Rymoux_0.0.2_x64-setup.exe.sha256) · [发布说明](https://github.com/rimoooliii/rymoux/releases/tag/windows-v0.0.2) · [反馈问题](https://github.com/rimoooliii/rymoux/issues)

## 功能

- **项目对话**　为会话选择工作目录，随时补充要求。回复中按 Enter 可排队发送下一条消息。本轮未正常结束时，消息保留为草稿。
- **文件与预览**　在对话旁编辑代码，切换 Markdown 源码和预览，缩放图片与 PDF。回到会话时恢复标签和阅读位置。
- **改动核对**　按轮查看文件差异。撤回时，后来手动编辑过的文件默认保留。保存遇到冲突时可比较两个版本。
- **协作侧栏**　让另一个 Agent 独立检查结果，主会话可以继续工作。

## 安装与更新

适用于 **Windows 10 1809 及以上版本**，包括 Windows 11。Intel 和 AMD 的 x64 电脑使用同一份安装包。

1. 在 [Windows 0.0.2 发布页](https://github.com/rimoooliii/rymoux/releases/tag/windows-v0.0.2) 下载安装程序和同名的 `.sha256` 文件，放在同一目录。
2. 安装程序未签名。在下载目录打开 PowerShell，执行下方命令。结果为 `True` 表示文件与发布的校验值一致。若为 `False`，请勿运行。
3. 确认来源可信后运行安装程序。更新前先等待回复完成并退出 Rymoux，安装后会保留会话和设置。

```powershell
$file = '.\Rymoux_0.0.2_x64-setup.exe'
$expected = ((Get-Content -LiteralPath "$file.sha256" -Raw).Trim() -split '\s+')[0]
(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -eq $expected
```

## 快速开始

Rymoux 不附带模型或第三方命令行工具。任选一种安装并登录即可，服务用量计入你自己的账号。

| Agent | 本机需要的命令 |
| --- | --- |
| Codex | `codex` |
| Claude Code | `claude` 和 `claude-agent-acp` |
| Antigravity（Gemini） | `agy` |
| DeepSeek Harness | `dsh` |

1. 打开 **设置 → 运行时**。按提示完成安装和登录，点 **重新检测**，确认至少一项显示 **已连接**。
2. 新建会话，选择项目文件夹和 Agent。首次试用可以选一个示例项目。
3. 试着发送「请读一下这个目录，告诉我程序从哪里启动，先不要修改文件。」需要编辑时，再说明希望改动的范围。

## 常用快捷键

| 按键 | 操作 |
| --- | --- |
| `Ctrl+N` | 新建会话 |
| `Ctrl+J` | 打开或收起代码栏 |
| `Ctrl+Shift+A` | 打开或收起协作侧栏 |
| `Ctrl+Shift+D` | 查看改动 |
| `Ctrl+Shift+B` | 在新会话中查看星云，按 Esc 返回 |
| `Ctrl+/` | 查看全部操作 |

## 数据与隐私

会话和设置保存在 `%LOCALAPPDATA%\Rymoux`，卸载程序会保留这个目录。项目文件仍在你选择的工作目录中。本地服务只监听 `127.0.0.1`。

所选 Agent 可能将消息、引用的文件内容和命令结果发送给对应的服务商。请在授权前核对操作范围，避免提交密钥或私人资料。

## 从源码构建

准备 Git、Node.js 22.15 或以上版本、Rust MSVC 工具链和 Visual Studio 生成工具，勾选“使用 C++ 的桌面开发”。导出测试另需 Pandoc。完整环境说明见 [Windows 开发文档](docs/windows.md)。

```powershell
git clone --branch windows --single-branch https://github.com/rimoooliii/rymoux.git
Set-Location rymoux
npm ci
npm run check
npm test
npm run build:windows
```

安装包和校验文件输出到 `dist/windows/`。按分支构建得到的是当前源码版本。要复现已发布的源码，请使用标签 [windows-v0.0.2](https://github.com/rimoooliii/rymoux/tree/windows-v0.0.2)。

[设计说明](docs/design.md) · [功能与已知限制](docs/windows.md#功能对照表) · [工作记录](docs/worklog.md)

## 许可

Rymoux 的自有部分采用 [PolyForm Noncommercial 1.0.0](LICENSE)。商业用途须另获授权。分发时请保留规定的声明。第三方组件、字体和天文图片适用各自的许可，星云图片的来源及署名见应用内。

<a href="https://github.com/claude"><img src="https://avatars.githubusercontent.com/u/81847?s=48&amp;v=4" width="24" height="24" align="middle" alt="@claude"></a> Claude 参与了 Windows 版的开发与测试。

<details>
<summary>English quick start</summary>

[Download Windows 0.0.2](https://github.com/rimoooliii/rymoux/releases/tag/windows-v0.0.2) for Windows 10 1809 or later (x64). Verify the SHA-256 checksum before running the unsigned installer.

Install and sign in to one of the command-line agents listed above. Open **Settings → Runtimes**, check your connection, then select a project folder and start a conversation. Use `Ctrl+J` for files and `Ctrl+/` for all actions.

Conversations and settings remain in `%LOCALAPPDATA%\Rymoux` after uninstalling. Your agent may send messages, file contents and command output to its provider.

Rymoux’s own work is licensed under [PolyForm Noncommercial 1.0.0](LICENSE). Commercial use requires separate permission. Retain the required notices when distributing copies. Third-party components, fonts and images keep their own licenses.

</details>
