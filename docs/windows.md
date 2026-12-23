# Windows 版

一份代码，两个系统：界面（`src/web`）和服务端（`src/server`）共用，系统差异只在 `src/system` 和外壳（`desktop/macos`、`desktop/windows`）。同步规则见 `AGENTS.md` 第 10 节，设计见 `docs/design.md` 第 33 节。

- 系统要求：Windows 10 1809 或更高、64 位（x64）。
- 程序在 `%LOCALAPPDATA%\Programs\Rymoux`，数据在 `%LOCALAPPDATA%\Rymoux`，DeepSeek 密钥在 Windows 凭据管理器（`local.rymoux.desktop.deepseek`）。卸载不删数据。
- 安装包：打标签后由 GitHub Actions 生成，在仓库的 Releases 里下载 `Rymoux_<版本>_x64-setup.exe`。

## 功能对照表

“已自动测试”：在每个 PR 上跑（`npm test`），或每次打安装包时在 Windows 云主机上装好、启动、关闭、卸载（`tests/windows-app.ts`）。装好的应用里的界面操作没有自动测试，都在下面的真机清单里。

| 功能 | 状态 | 说明 |
|---|---|---|
| 安装、开始菜单、卸载后保留数据 | 已自动测试 | 静默安装；安装向导的界面只能在真机看 |
| 首次启动显示各家安装和登录命令 | 服务端已自动测试 / 界面只能在真机测 | 命令本身没有执行过 |
| 一轮对话、停止、权限确认 | 服务端已自动测试 / 界面只能在真机测 | 自动测试用假 agent |
| Codex、Antigravity 真实对话和编辑 | Windows 真机通过 | 通过 Rymoux 适配器在中文、空格临时路径中编辑并核对内容，未覆盖停止和恢复 |
| Codex 推理强度 | 页面测试通过 | 首次对话前从本机目录读取，切换模型后按支持的档次显示 |
| 星云背景 | Windows 页面测试通过 | 前台连续播放，按屏幕像素密度绘制。在新会话按 Ctrl+Alt+Shift+F9 只看星云，Esc 返回 |
| Markdown 文件 | Windows 页面测试通过 | 默认预览，点“源码”编辑，点“预览”查看最新内容 |
| PDF 阅读 | Windows 页面测试通过 | 本地 PDF.js，双指滚动、捏合或 Ctrl+滚轮缩放、按住拖动。实体触摸板手感待确认 |
| SVG 图表 | Windows 页面测试通过 | 画布留白过多时按内容调整预览，原文件保留 |
| Claude Code、DeepSeek Harness 真实对话 | 未测试 | 本轮只验证 Codex、Antigravity |
| DeepSeek API 对话、密钥存进凭据管理器 | 只能在真机测 | |
| 启动 npm 装的 CLI（`.cmd`） | 已自动测试 | 解析到真正的程序再启动，不经过 cmd |
| 结束 agent 时连同子进程 | 已自动测试 | |
| 关闭窗口、外壳崩溃后没有残留进程 | 已自动测试 | |
| 代码栏、文件列表、编辑、差异、撤回 | 服务端已自动测试 / 界面只能在真机测 | 含 CRLF、中文和空格、超过 260 个字符的路径 |
| 运行按钮、终端 | 服务端已自动测试 / 界面只能在真机测 | PowerShell 7 优先，没有就用系统自带的 5.1 |
| rx（长输出压缩） | 已自动测试 | 装好后的 `rx.exe`、在 Claude Code 里的自动压缩要在真机看 |
| worker 的命令审查 | 已自动测试 | 白名单，见 `src/system/powershell.ts` |
| 移到回收站 | 已自动测试 | 网络盘和可移动磁盘没有回收站，会拒绝，不会永久删除 |
| 打开文件、在资源管理器中显示、用其他软件打开 | 只能在真机测 | 列出软件已自动测试 |
| 选择文件夹、拖入文件 | 只能在真机测 | 系统对话框和真实拖放 |
| 导出 Markdown、HTML、JSONL、LaTeX | 已自动测试 | HTML、PDF、LaTeX 需要自己安装 Pandoc |
| 导出 PDF | 只能在真机测 | 还需要 XeLaTeX（TeX Live 或 MiKTeX）；中文用系统的宋体 |
| 通知，点通知回到会话 | 只能在真机测 | 云主机没有通知中心 |
| 只运行一个、链接已登记 | 已自动测试 | 点链接回到那条消息只能在真机看 |
| 窗口按钮不遮挡、拖动、缩放、最大化 | 只能在真机测 | 云主机截图里正常 |
| 托盘菜单 | 只能在真机测 | |
| Mya：显示、动作 | 只能在真机测 | 云主机截图里正常，背景透明 |
| Mya：拖动、滚轮缩放、右键菜单、置顶、鼠标穿透 | 只能在真机测 | |
| 快捷键（⌘ 换成 Ctrl）、中英文用词 | 已自动测试 | |
| 思源宋体正文 | 只能在真机测 | |
| 诊断信息 | 已自动测试 | |
| 在“Windows 11 的窗口布局”里选位置 | 暂不支持 | 窗口按钮是自己画的，鼠标停在最大化上不会弹出布局；可以用 Win + 方向键 |
| 导出时选择保存位置 | 暂不支持 | 直接存到“下载”，右上角显示下载提示；Mac 版会先问位置 |
| 自动更新 | 暂不支持 | 和 Mac 版一样，装新的安装包即可，数据保留 |
| Rymoux Demo | 暂不支持 | 这次只做自用版 |
| ARM 版 Windows | 暂不支持 | 只有 x64 安装包，ARM 电脑上靠系统转译运行，没有试过 |

## 真机检查清单

按顺序做，大约 30 分钟。每项先写怎么做，再写应该看到什么。不对的地方截图，并在“设置 → 高级”导出诊断信息。

### 1. 安装
<!-- 涉及：desktop/windows, scripts/build-windows.mjs, .github/workflows/installer.yml -->
双击 `Rymoux_<版本>_x64-setup.exe`。安装包没有代码签名，SmartScreen 会提示“Windows 已保护你的电脑”：点“更多信息 → 仍要运行”。
应该看到：中文安装向导，不要求管理员权限；装完能启动；开始菜单里有 Rymoux，图标正常。

### 2. 首次启动
<!-- 涉及：desktop/windows, src/system, src/web/SettingsPanel.tsx, src/server/index.ts -->
第一次打开 Rymoux。
应该看到：自动打开“设置 → 运行时”，没装的 CLI 标“未安装”，下面有 PowerShell 命令；Claude Code 一项写着这个系统上没有沙盒。

### 3. 装 CLI 并登录
<!-- 涉及：src/system, src/server/index.ts -->
Codex 可直接使用商店版桌面应用附带的 CLI。Antigravity 需要 agy 命令行，单独安装桌面端可能没有这条命令。按第 2 项里的命令，在 PowerShell 里安装并登录你要用的 CLI，然后点“重新检测”（不用重启 Rymoux）。Claude Code 还需要先装 Node.js（nodejs.org）。
应该看到：装好并登录的显示“已连接”。

### 4. 真实对话
<!-- 涉及：src/server, src/system -->
选一个本机文件夹作为工作目录（路径里最好有中文和空格），先选 Codex 模型，检查下方推理档次随模型切换，再对 Codex 和 Antigravity 各发一条“在这个文件夹里新建 test.md，写一行字”。
应该看到：弹出权限确认，允许后文件出现；回复下方列出 test.md，点开在代码栏显示；“撤回”能把它去掉。

### 5. 停止和关闭
<!-- 涉及：desktop/windows, src/system, src/server/acp.ts, src/server/codex.ts, src/server/runner.ts -->
让 agent 做一件长的事，中途点停止；再开始一次，直接关闭窗口。打开任务管理器的“详细信息”。
应该看到：停止后几秒内结束；关闭后没有 Rymoux.exe、node.exe（Rymoux 的）、codex.exe、claude.exe 等残留。

### 6. 窗口
<!-- 涉及：desktop/windows, src/system/page.css, src/web/styles.css, src/web/App.tsx -->
拖动顶部空白处移动窗口，双击最大化再还原，拖动窗口边缘缩放，把窗口缩到最小尺寸；打开代码栏和侧栏各看一遍；换一个缩放比例（设置 → 系统 → 屏幕 → 缩放）再看。
应该看到：右上角三个按钮始终在最上面，不挡住任何按钮；关掉再开，窗口大小和位置不变。

### 7. 字体和观感
<!-- 涉及：desktop/windows, src/system/page.css, src/web/styles.css -->
打开一段有中文、英文和公式的对话，浅色和深色各看一遍，正文字体“书籍风”和“界面风”都试。
应该看到：书籍风正文是思源宋体，笔画清楚，加粗是真的粗体；界面文字是微软雅黑；没有方块字。

### 8. 选择文件夹和拖入文件
<!-- 涉及：desktop/windows, src/web/CodePane.tsx, src/web/Composer.tsx -->
点“选择工作目录”；从资源管理器把一个图片拖到输入框，再把一个代码文件拖到代码栏。
应该看到：系统的选择文件夹对话框；图片成为附件；代码文件在代码栏打开，工作目录以外的文件也可以。

### 9. 打开和显示文件
<!-- 涉及：desktop/windows/src/platform, src/system, src/server/files.ts, src/web/FileMenu.tsx -->
在回复下方的文件上点右键，试“在资源管理器中显示”和“用其他软件打开”；在代码栏的文件上点右键，选“移到回收站”。
应该看到：资源管理器打开并选中文件；列出能打开它的软件，选一个后用它打开，关闭 Rymoux 后那个软件仍开着；文件进了回收站，可以还原。

### 10. 终端和运行
<!-- 涉及：src/system, src/server/run.ts, src/server/terminals.ts, src/web/TerminalView.tsx -->
按 Ctrl+` 打开终端，运行 `python --version`，选中文字按 Ctrl+C 再按 Ctrl+V；打开一个 .py 文件点“运行”，再运行一个死循环并点停止。
应该看到：PowerShell 在工作目录里；复制粘贴正常，没有选中时 Ctrl+C 中断程序；中文输出不是乱码；停止后程序结束。

### 11. 通知
<!-- 涉及：desktop/windows, src/server/index.ts -->
发一条消息后切到别的窗口，等回复完成。
应该看到：右下角弹出通知，标题是会话名；点它回到 Rymoux 的那个会话。

### 12. Mya
<!-- 涉及：desktop/windows/src/mya.rs, desktop/windows/shell/mya.js, companion -->
在任务栏和托盘查看图标，确认大小与相邻图标接近。看右下角的 Mya：拖动、滚轮缩放、点头发、点右键；在任务栏托盘的 Rymoux 图标上点右键，试“鼠标穿透”“窗口置顶”“移回右下角”。
应该看到：背景完全透明，没有黑底或白边；拖动跟手；连续滚动缩放以脚下为中心，无闪白或抖动，小尺寸清晰；不会抢走输入焦点；重启后位置和大小不变。

### 13. 托盘和快捷键
<!-- 涉及：desktop/windows, src/web/shortcuts.ts, src/system/page.ts -->
托盘图标左键、右键都试；按 Ctrl+/ 看快捷键列表，逐个试一遍，包括 Ctrl+加号、Ctrl+减号、F11。
应该看到：左键显示窗口；每个快捷键和列表一致，不会触发浏览器的打印、刷新、查找。

### 14. 下派
<!-- 涉及：src/system, src/server/delegate.ts, src/server/runner.ts, src/web/DelegationSettings.tsx -->
“设置 → 下派”里看 Claude Code 那一档；让主 agent 下派一项“看看这个项目的测试能不能跑过”。
应该看到：这一档默认不能改文件，有没有沙盒的说明；worker 能运行 `npm test` 一类的命令，其他命令被拒绝并写明原因。如果有正常的检查命令被误拒，请记下完整命令。

### 15. 导出
<!-- 涉及：src/server/export.ts, src/system -->
导出一段带图和公式的对话：Markdown、HTML、PDF（PDF 需要 Pandoc 和 XeLaTeX）。
应该看到：文件在“下载”里，文件名是会话名；压缩包里的中文文件名正常；PDF 的中文是宋体，图清楚。

### 16. 覆盖安装和卸载
<!-- 涉及：desktop/windows, scripts/build-windows.mjs -->
再运行一次安装包覆盖安装；最后在“设置 → 应用”里卸载。
应该看到：覆盖安装后会话都在；卸载后程序没有了，`%LOCALAPPDATA%\Rymoux` 里的数据还在。

## 在 Windows 上搭建开发环境

1. 安装 [Git](https://git-scm.com/download/win)、[Node.js 26](https://nodejs.org)（x64）、[Rust](https://rustup.rs)（默认的 MSVC 工具链）和 Visual Studio 生成工具里的“使用 C++ 的桌面开发”。WebView2 在 Windows 11 上自带。
2. 导出测试需要 [Pandoc](https://pandoc.org/installing.html)。
3. 取代码并安装依赖：

   ```powershell
   git clone https://github.com/rimoooliii/rymoux.git
   cd rymoux
   npm ci
   ```

4. 检查和测试：

   ```powershell
   npm run check
   npm test
   npm run build
   ```

5. 打安装包（在 `dist\windows`）：

   ```powershell
   npm run build:windows
   ```

6. 改外壳时不必每次打包：先 `node scripts/build-windows.mjs stage`，再在 `desktop\windows` 里运行 `cargo run`。用环境变量把它和你正在用的 Rymoux 分开：`RYMOUX_SHELL_APP`（`stage\app` 的完整路径）、`RYMOUX_SHELL_DATA`（另一个数据文件夹）、`RYMOUX_SHELL_PORT`（`4337`）。同一时间只能运行一个外壳，先退出正在用的 Rymoux。
7. 在 Windows 上修的问题一样走分支和 PR，两边测试都通过才合并。

**在 Mac 上试外壳：** 步骤 6 同样可用，不设置变量时自动用端口 4337 和临时数据文件夹。通知只打印在终端里，密钥只在内存里。Windows 专用的代码（`src/platform/windows.rs`）只能在 Windows 上运行。

## 已知问题

- **没有代码签名**：安装时 SmartScreen 会警告，少数杀毒软件可能误报。签名证书要付费，需要你决定。
- **Claude Code 没有沙盒**：原生 Windows 上它的命令能访问你能访问的一切（[官方说明](https://code.claude.com/docs/en/setup)）。所以它那一档的 worker 默认只读，设置里有说明。
- **命令审查偏严**：分不清一行命令是给 PowerShell、cmd 还是 Git Bash 的，所以变量、括号、反引号、重定向一律拒绝。worker 会被告知可以用哪些命令。
- **Git 自动转换换行符**（Git for Windows 默认打开）：撤回一个已经被删掉的文件时，换行符按 Git 的设置写成 CRLF，可能和原来的 LF 不同，内容不变。
- **运行按钮用系统自带的 PowerShell 5.1 时**不认识 `&&`，用 `;` 代替，或安装 PowerShell 7。
- **DeepSeek Harness**：它在 Windows 上的安装方式和沙盒没有验证过；按名字 `dsh` 在 PATH 里找。
- **Codex 的沙盒**：Windows 上由 Codex 自己实现，第一次用可能要求管理员权限做设置，没有验证过。
