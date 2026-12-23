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
- DLG2：Codex 的第三方 MCP 审批（mcpServer/elicitation/request）还没有显示成权限卡片，也就没有“以后都允许”。
- DLG2：Codex 的网页搜索不进活动列表（只映射命令、文件改动和 MCP 调用），worker 的工具数对 Codex 偏少。
- FIX1：DeepSeek Harness 0.3.0-rc.2 没有“每条命令都先问”的选项，worker 改用它的只读沙盒；只读沙盒里写 rx 日志可能失败，dsh worker 的 done_when 可能标为未检查。
- FIX1：非 Git 目录没有恢复点，活动面板不显示“恢复到开工前”。
- DEMO1：`npm run build` 会清空 dist/，连同 dist/demo/ 里打好的 dmg；可以把 Demo 的输出目录移到 dist/ 之外。
- UX19：docs/demo/使用说明.md 里的“知识库”下次打包 Demo 时改成“收藏”。
- CODE1：文件列表里新建、重命名文件；在整个项目里搜索文字。
- CODE1：预览本机开发服务器的网页（如 localhost:3000），现在只能预览工作目录里的网页文件。
- CODE2：重启后立刻发送带附件的草稿，电脑很忙时偶尔报“Load failed”（fix1-webkit 在 0.5.25 和 0.5.26 上各 12 次出现 1 次，更早的版本没有比较），草稿不丢，再发一次即可。原因未查明。
- WIN1：Windows 11 的窗口布局（鼠标停在最大化按钮上）要让系统认出自己画的按钮；目前用 Win + 方向键代替。
- WIN1：Windows 上导出时先问保存位置，与 Mac 一致；目前直接存到“下载”。
- WIN1：Mya 的图和应用图标给别人用之前，确认来源和授权。
