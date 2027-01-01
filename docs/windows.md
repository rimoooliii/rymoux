# Windows 版

Windows 发布分支包含界面（`src/web`）、服务端（`src/server`）、系统接口（`src/system`）和原生窗口（`desktop/windows`）。设计见 [现行设计](design.md)。

- 系统要求：Windows 10 1809 或更高、64 位（x64）。
- 程序在 `%LOCALAPPDATA%\Programs\Rymoux`，数据在 `%LOCALAPPDATA%\Rymoux`。早期版本在凭据管理器保存的直连密钥不再读取或改写。卸载不删数据。
- 正式版 [Windows 0.1.0](https://github.com/rimoooliii/rymoux/releases/tag/windows-v0.1.0) 使用独立标签 `windows-v0.1.0`。Intel 和 AMD 的 x64 电脑使用同一个安装包。下载后核对同名的 `.sha256` 文件。
- 升级后仅启动主窗口。旧版的语言、缩放和会话数据保留。托盘菜单提供打开窗口、新会话、设置、快捷键和退出。

## 功能对照表

“已自动测试”指仓库已有自动化覆盖，并不表示此发布跑完所有系统。测试入口包括（`npm test`），或每次使用旧版自动化流程时在 Windows 云主机上装好、启动、关闭、卸载（`tests/windows-app.ts`）。窗口检查使用独立数据目录和虚构项目。安装向导、实体触摸板和账号授权仍需分别验证。

| 功能 | 状态 | 说明 |
|---|---|---|
| 保存、切目录、退出 | 服务端、WebKit、Rust 及 Windows WebView2 实窗测试 | 退出等待代码、草稿及迁移完成。关闭按钮遇到冲突会保留窗口。系统关闭消息测试后重开能恢复代码、标签和主会话及侧栏草稿。实体 Alt+F4 和托盘菜单待实测 |
| 撤回、恢复和刷新差异 | 临时项目及 WebKit 测试 | 缺少完整版本时跳过。手动编辑过、归属不明或之后改过的文件默认保留。恢复只处理实际撤回的文件 |
| 保留会话并回收项目 | 模拟回收及 WebKit 测试 | 先保存会话文件夹，主会话和侧栏保持可读。解除关联保留项目原件 |
| 回复收尾与查询历史 | 模拟运行时 | 异常结束或保存失败不发送排队草稿。侧栏恢复失败时重新交接。长消息可分段续读，规范完整读回 |
| 会话要求、排队和阅读恢复 | 示例窗口及定向测试 | 切换会话时保留阅读位置、代码标签和侧栏。Codex 和 Antigravity 支持插话，其他运行时排队只在当前轮成功结束后发送 |
| 项目授权范围、命令结果 | 模拟数据 | 展示操作、项目和期限。Codex 提供退出码时显示数字，缺失时不推断执行成功 |
| 安装、开始菜单、卸载后保留数据 | 已自动测试 | 静默安装；安装向导的界面只能在真机看 |
| 首次启动显示各家安装和登录命令 | 服务端已自动测试 / 界面只能在真机测 | 命令本身没有执行过 |
| 一轮对话、停止、权限确认 | 服务端已自动测试 / 界面只能在真机测 | 自动测试用假 agent |
| Codex、Antigravity 真实对话和编辑 | Windows 真机通过 | 通过 Rymoux 适配器在中文、空格临时路径中编辑并核对内容，未覆盖停止和恢复 |
| Codex 推理强度 | 页面测试通过 | 首次对话前从本机目录读取，切换模型后按支持的档次显示 |
| 星云背景 | Windows 实窗已检查 | 24 张离线原图，按屏幕像素密度绘制，前台最多 30 帧。在新会话按 Ctrl+Shift+B 只看星云，Ctrl+N 换星云，Esc 返回 |
| Markdown 文件 | Windows 页面测试通过 | 默认预览，点“源码”编辑，点“预览”查看最新内容 |
| PDF 阅读 | Windows 页面测试通过 | 本地 PDF.js，双指滚动、捏合或 Ctrl+滚轮缩放、按住拖动。实体触摸板手感待确认 |
| SVG 图表 | Windows 页面测试通过 | 画布留白过多时按内容调整预览，原文件保留 |
| Claude Code、DeepSeek Harness 真实对话 | 未测试 | 本轮只验证 Codex、Antigravity |
| 四家 Agent 入口 | Windows 实窗已检查 | 缺少命令也显示入口。Claude Code 另需 claude-agent-acp，DeepSeek Harness 需要 dsh |
| 旧 DeepSeek 直连对话 | 保留历史 | 不再提供直连、密钥设置或读取。DeepSeek Harness 使用自身登录 |
| 新会话文件 | 临时项目测试通过 | 各会话独立，主侧栏共享。同名去重，核对后移动，默认删除会话保留文件 |
| 项目权限 | 分类已自动测试 | 识别只读、可长期允许、可允许 24 小时、每次询问。真实 Agent 的请求覆盖范围待验证 |
| 操作面板、标签与工作区恢复 | Windows 实窗已检查 | Ctrl+/，Ctrl+W，Ctrl+T。重新打开时不重跑终端任务 |
| 图片与 PDF | Windows 实窗已检查 | 适应可用空间，指针定位缩放和拖动，实体触摸板未验证 |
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
| 启动和重开 | 临时配置和 Windows 实窗检查 | 仅主窗口，旧配置保留语言和缩放 |
| 快捷键（⌘ 换成 Ctrl）、中英文用词 | 已自动测试 | |
| 界面与正文字体 | Windows 实窗已检查 | 安装包附带 Inter、Source Serif 4、思源黑体和思源宋体及许可证 |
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

### 12. 单窗口和旧设置
<!-- 涉及：desktop/windows/src/main.rs, desktop/windows/src/settings.rs, desktop/windows/build.rs, desktop/windows/capabilities, desktop/windows/shell, src/web/SettingsPanel.tsx, src/web/desktop.ts, scripts/build-windows.mjs -->
在全新配置和旧版临时配置下分别打开应用。检查桌面、任务栏、托盘右键菜单和设置页。更换语言和缩放，退出再重开。
应该看到：只有主窗口，托盘的五项操作可用，语言和缩放都已保存。退出后没有额外窗口或进程。

### 13. 托盘和快捷键
<!-- 涉及：desktop/windows, src/web/shortcuts.ts, src/system/page.ts -->
托盘图标左键、右键都试；按 Ctrl+/ 看快捷键列表，逐个试一遍，检查 Ctrl+O 切换文件列表、Ctrl+Shift+H 打开侧栏历史、Ctrl+W 关闭当前标签、Ctrl+Alt+W 和 Ctrl+Shift+W 分别关闭代码或侧栏标签。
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

### 17. 阅读与星云
<!-- 涉及：src/web/Nebula.tsx, src/web/nebulae, src/system/page.css, desktop/windows/sky, src/web/Reader.tsx -->
浅色、深色各看新会话、长对话、三栏、设置。拖动输入框后双击恢复，切换舒适与紧凑。新会话按 Ctrl+Shift+B，Ctrl+N 更换星云，Esc 返回。用触摸板捏合不规则图片与 PDF。
检查公式不拥挤，输入框不盖住末条消息，星云无灰雾、无黑边，阅读器缩放不丢失当前阅读位置。

### 18. 标签和恢复
<!-- 涉及：src/web/App.tsx, src/web/CodePane.tsx, src/system/commands.ts, src/server/index.ts -->
只在临时项目中按 Ctrl+T 新建一个已有的文件名，确认打开原文件、内容不变。展开侧栏与代码栏，正常关闭后重开，确认恢复会话与标签。

### 19. 文件目录与权限
<!-- 涉及：src/server/sessionArea.ts, src/server/files.ts, src/server/store.ts, src/server/runner.ts, src/server/delegate.ts, src/system/powershell.ts, src/web/DelegationSettings.tsx -->
在临时项目建两个会话，分别上传同名不同内容文件并生成同名图。检查主侧栏共享和两会话隔离。把其中一个移到另一临时项目，再删除会话，核对默认保留文件。用测试命令检查授权范围、到期和撤销。只模拟危险命令的权限请求。

### 20. 当前要求、排队和命令记录
<!-- 涉及：src/web/SessionPane.tsx, src/web/queued.ts, src/web/Composer.tsx, src/web/Message.tsx, src/web/PermissionCard.tsx, src/web/drafts.ts, src/server/runner.ts, src/server/codex.ts, src/server/index.ts -->
用模拟运行时。主会话标题菜单保存两行要求，恢复对话后检查请求，清空并再次核对。在 Claude Code 或 DeepSeek Harness 回复中按 Enter 排队，模拟完成、停止、出错和修改草稿。核对只发送一次。检查临时项目授权卡的目录、范围和期限，确认编辑前的命令记录与新的退出码区分显示。

### 21. 会话之间的布局和阅读位置
<!-- 涉及：src/web/App.tsx, src/web/places.ts, src/web/ReadingRail.tsx, src/web/SettingsPanel.tsx, desktop/windows/tauri.conf.json -->
用两个虚构会话打开不同标签，滚到长文中段，切换并重新打开。核对各自的文件、侧栏、滚动位置及设置页版本。确认不会自动运行上次的命令。

### 22. 保存冲突和退出
<!-- 涉及：desktop/windows/src/main.rs, desktop/windows/src/platform/windows.rs, desktop/windows/shell/page.js, src/web/desktop.ts, src/web/drafts.ts, src/web/places.ts, src/web/CodePane.tsx, src/web/codeDocs.ts, src/web/codeLink.ts, src/web/codeRuns.ts, src/server/code.ts, src/server/terminals.ts, src/server/index.ts -->
在两个临时项目里创建同名脚本。修改后立刻换目录，只有原项目应收到改动。用另一窗口改同一文件，确认未处理冲突时运行、发送和退出都受阻。处理冲突后，主会话和新侧栏各输入一份虚构草稿，分别用窗口关闭按钮、Alt+F4 和托盘退出，重新打开核对内容。测试终端和脚本仍开着时换目录的提示。

### 23. 受保护的撤回与会话文件
<!-- 涉及：src/server/versions.ts, src/server/workspace.ts, src/server/sessionArea.ts, src/server/folders.ts, src/server/runner.ts, src/server/index.ts, src/web/SessionPane.tsx, src/web/Changes.tsx, src/web/App.tsx -->
让模拟 Agent 修改一个普通文件和一个原先大于 8 MiB 的文件，另一会话同时修改第三个文件。核对撤回预览，按默认选择撤回再恢复，只应改变普通文件。展开 Git 差异后再编辑、刷新，核对补丁。只在临时项目测试解除关联、移动和回收，重新打开后核对主会话、侧栏的附件与交付物。

### 24. 异常回复、授权与续读
<!-- 涉及：src/server/delegate.ts, src/server/runner.ts, src/server/handoff.ts, src/server/historyTools.ts, src/server/specs.ts, src/server/store.ts, src/server/types.ts, src/web/queued.ts, src/web/DelegationSettings.tsx, src/web/SessionPane.tsx -->
用模拟 Agent 覆盖输出触顶、请求次数触顶、拒答、取消以及写入失败。检查通知、排队草稿与重开记录。并发记住两条示例授权，只撤销一条，重启后复查。在共享侧栏模拟恢复失败，核对背景。继续读取长回复并检查完整规范的末尾。

## 在 Windows 上搭建开发环境

1. 安装 [Git](https://git-scm.com/download/win)、[Node.js 26](https://nodejs.org)（x64）、[Rust](https://rustup.rs)（默认的 MSVC 工具链）和 Visual Studio 生成工具里的“使用 C++ 的桌面开发”。WebView2 在 Windows 11 上自带。
2. 导出测试需要 [Pandoc](https://pandoc.org/installing.html)。
3. 取代码并安装依赖：

   ```powershell
   git clone --branch windows --single-branch https://github.com/rimoooliii/rymoux.git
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

   本地试用运行 `npm run build:windows -- local`，输出到 `dist/windows-dev/<版本号>`，不触发上传。

   验收保存、撤回、项目切换和退出时，先构建页面，再依次运行以下三个测试。前两个需要本地已有 Playwright WebKit。最后一个使用外壳已允许的本机测试端口 4337，直接启动刚编译的程序，检测到正在运行的 Rymoux 或端口占用时停止。会话、窗口位置和 WebView2 数据均使用临时目录，截图保存在 `tasks/evidence/WIN6/`。

   ```powershell
   npm run build -- --mode windows --emptyOutDir false
   node --import tsx tests/windows-save-webkit.ts
   node --import tsx tests/windows-projects-webkit.ts
   node --import tsx tests/windows-local.ts
   ```

6. 改外壳时不必每次打包：先 `node scripts/build-windows.mjs stage`，再在 `desktop\windows` 里运行 `cargo run`。用环境变量把它和你正在用的 Rymoux 分开：`RYMOUX_SHELL_APP`（`stage\app` 的完整路径）、`RYMOUX_SHELL_DATA`（另一个数据文件夹）、`RYMOUX_SHELL_PORT`（`4337`）。同一时间只能运行一个外壳，先退出正在用的 Rymoux。

**在 Mac 上试外壳：** 步骤 6 同样可用，不设置变量时自动用端口 4337 和临时数据文件夹。通知只打印在终端里。Windows 专用的代码（`src/platform/windows.rs`）只能在 Windows 上运行。

## 已知问题

- 撤回前会再次核对文件。外部程序仍可能在最后一次核对和写入之间修改同一文件。
- 解除关联会保留原件并复制会话目录，占用额外空间。两份内容不同会阻止重新关联。缺少 Git 时仍可发送消息，但生成差异和按轮撤回需要 Git。
- **没有代码签名**：安装时 SmartScreen 会警告，少数杀毒软件可能误报。本版本未签名。
- **Claude Code 没有沙盒**：原生 Windows 上它的命令能访问你能访问的一切（[官方说明](https://code.claude.com/docs/en/setup)）。所以它那一档的 worker 默认只读，设置里有说明。
- **命令审查偏严**：分不清一行命令是给 PowerShell、cmd 还是 Git Bash 的，所以变量、括号、反引号、重定向一律拒绝。worker 会被告知可以用哪些命令。
- **Git 自动转换换行符**（Git for Windows 默认打开）：撤回一个已经被删掉的文件时，换行符按 Git 的设置写成 CRLF，可能和原来的 LF 不同，内容不变。
- **运行按钮用系统自带的 PowerShell 5.1 时**不认识 `&&`，用 `;` 代替，或安装 PowerShell 7。
- **DeepSeek Harness**：它在 Windows 上的安装方式和沙盒没有验证过；按名字 `dsh` 在 PATH 里找。
- **Codex 的沙盒**：Windows 上由 Codex 自己实现，第一次用可能要求管理员权限做设置，没有验证过。

### 0.0.2 同版本更新检查（src/server/index.ts、src/web/App.tsx）

退出旧版并覆盖安装。新建会话，发出首条消息后立即打开代码栏，确认聊天仍可见，关闭代码栏后草稿仍在。有、无工作目录各测一次。有目录时检查文件列表。启动入口不缓存，代码栏与主页面一起加载。

### 0.1.0 检查

- `src/web/Composer.tsx`、`useVoice.ts`、`Specs.tsx`、`src/server/voice.ts`　确认右 Ctrl 单按和麦克风按钮、自动关麦、输入法、转写重试、润色还原和自定义语音规范。
- `src/web/SessionPane.tsx`、`src/server/runner.ts`　两个运行时在输出、等待权限、执行命令时插话，核对取消、立即打断、附件和切换会话只发送一次。
- `src/server/folders.ts`、`run.ts`、`src/web/KnowledgePanel.tsx`、`PermissionCard.tsx`　检查同目录多会话的结果归属、收藏图片缩放、长公式和授权按钮。
