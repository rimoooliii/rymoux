# Backlog

- S1 权限探针发起写文件前没有把 Agent 切到 `default`（Manual），默认模式可能让操作绕过权限卡片。
- S1 取消测试在计数任务创建文件之前就已取消，尚需验证已产生部分文件时，同一会话能否准确续接。
# UX1

- Vite 的主包和少数按需加载的 Shiki 语法包仍超过 500 kB，后续按体积分析拆分。

- 同时打开多个协作侧栏或多个应用窗口留待后续任务。

# V1

- 对话内可交互的 HTML 小部件。
- 在浏览器直接渲染 TikZ 代码块。

- WT2 复核：41 轮、984 处公式的会话在 WebKit 切回用时 162–182 ms，建议 PM 检查隐藏会话恢复时的布局开销。
- X4：移除工作树 1.2 秒后标题栏仍显示原分支。ChangesPanel 只刷新列表，SessionPane 的 meta 未重取。请 PM 同步父会话和侧栏的目录、分支及改动数。
- X4：WebKit 切回 41 轮会话预热后 176–178 ms，未明显改善。请 PM 核对隐藏面板恢复时的布局和绘制。
- 文献核验后可导出带原文链接和核验日期的 BibTeX，单列未通过与待核验条目。
- ~~按会话在本机自动保存未发送的草稿，重启后恢复，发送成功后清除。~~ 已在 0.5.13（FIX1）实现。
- ~~DLG1：dsh 侧栏和 worker 会话的模型名显示为原始值（如 `[deepseek Official, deepseek v4 Flash]`），configCache 只缓存主会话的选项。~~ 活动面板已在 0.5.9（DLG2）显示模型名。
- ~~DLG1：Antigravity（每次）和 Claude Code（手动模式）调用 delegate 都会弹权限卡片；可考虑对 Rymoux 自己的只读 delegate 免确认（需 PM 决定，类似 §20 作图免确认）。~~ 已在 0.5.9（DLG2）实现。
- DLG1：Codex 的 mcpToolCall 条目不进活动列表（CodexRuntime 只映射命令和文件改动），目前只看得到 Rymoux 自己加的“下派 N 项”行。
- ~~DLG1：设置面板加“主力 / 经济”运行时和模型的选择；目前只能改 settings.json 的 delegation。~~ 已在 0.5.9（DLG2）实现。
- DLG2：Codex 的第三方 MCP 审批（mcpServer/elicitation/request）还没有显示成权限卡片，也就不能记住选择。
- DLG2：Codex 的网页搜索不进活动列表（只映射命令、文件改动和 MCP 调用），worker 的工具数对 Codex 偏少。
- FIX1：DeepSeek Harness 0.3.0-rc.2 没有“每条命令都先问”的选项，worker 改用它的只读沙盒；只读沙盒里写 rx 日志可能失败，dsh worker 的 done_when 可能标为未检查。
- FIX1：非 Git 目录没有恢复点，活动面板不显示“恢复到开工前”。
- CODE1：文件列表里新建、重命名文件；在整个项目里搜索文字。
- CODE1：预览本机开发服务器的网页（如 localhost:3000），现在只能预览工作目录里的网页文件。
- UX20：PDF 里查找文字、点击目录和链接；在 Markdown 的渲染视图里用 ⌘F 查找（现在 ⌘F 找的是对话）。
- UX20：并入 Windows 版时，PDF 需要那一边也能画页（或两边改用 PDF.js，那是新依赖）；⌘1–4、⌥⌘ 方向键要定 Windows 的按键。
- FILES1：会话文件夹里有文件时，会挡住工作树的移除（和以前的附件一样），要先把文件移走或移到废纸篓。
- FILES1：回复正文里已经用链接给出的文件（如 PDF），不会再列在“交付的文件”和工作空间面板的“文件”里，一直如此；可以考虑在面板里也列出来。
- **下派**（用户要求：下次做下派功能时主动提醒）：下派的 worker 没有收到会话文件夹的规则（`guidance.ts` 的规则不发给 worker），它生成的文件放哪里只看主 agent 怎么交代。要把规则也发给 worker，并让 `writes` 允许主会话的文件夹。
- DEMO：0.5.38 起没有 DeepSeek 直连聊天，没装命令行 agent 的 Demo 用户将无法聊天；下次打 Demo 前决定：要求装一个 agent，或在 Demo 里另给办法。
- 项目记忆：服务端的“删除记忆文件”“迁移到其他项目”没有界面入口，可以删掉。
- PROMO1：深色浅色、中文英文现在是瞬间切换，可以加一个很轻的淡入淡出（影片里先用两次拍摄叠化）。
- TRY1（试用时遇到）：发送后对话有时没滚到底，看不到新消息和进度；当时窗口在后台，原因未查。
- TRY1：工具记录里的多行命令没有换行，挤成一段；`completed`、`failed`、`inProgress` 是英文，已停止的命令仍显示 `inProgress`。
- TRY1：进行中的说明文字不渲染公式，直接显示 `$x\approx130$`。
- TRY1：放大看图时，工具条盖住图的标题；刚打开代码栏时，文件列表盖住“新建文件”的提示。
- TRY1：“交给 AI”点了就发出，没有机会补一句话。
- TRY1：旧回复里的图看起来会跟着文件变，之后重画会换掉当时的图。
- VOICE1：发布的安装包用临时签名，每次更新签名都变，麦克风和“辅助功能”权限要重新打开。要 Apple 的开发者签名才能避免。
- VOICE4：页面测试里代码栏偶尔报 “TypeError: The provided value is non-finite”（2026-12-31 出现过两轮，重跑不出现）。测试已改成记下出错位置，下次出现时按它查。
- STEER1：DeepSeek Harness 被打断后，紧接着的一轮断开过一次连接（ACP connection closed，6 次里 1 次，当时四家同时在跑），没能再现。再遇到时留意它的报错输出。
- FLOAT2：单元测试 code「runs a file with the confirmed command…」偶尔不过（2027-01-01 一次，重跑都通过）。
