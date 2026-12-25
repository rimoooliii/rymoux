# Rymoux 设计

这里记录当前规则。修改时直接更新对应主题，缘由写进 [工作记录](worklog.md)。[此前的设计原文](archive/design-before-WIN3.md) 供追溯。

## 本地应用

桌面外壳管理窗口、托盘、通知、系统对话框和子进程。页面和本地服务共用，系统差异放在 `src/system` 和各自外壳。启动时使用本机已有的 Agent 登录，安装包不带第三方 CLI。外壳退出后关闭本地服务和本次启动的子进程。用户数据与应用程序分开保存。

## 阅读和操作

- 从左到右是会话列表、主会话、代码栏和协作侧栏。按需展开，拖动边界调宽。正文居中，公式、图表和长代码在各自的栏内阅读。输入框自动增高到窗口的 40%，手动可拉到 75%，双击恢复自动。消息区给输入框让位。
- Windows 采用明暗暖色主题。界面用 Inter 和思源黑体，正文用 Source Serif 4 和思源宋体，代码用 Cascadia Mono。舒适排版给长文留白，紧凑排版增加可用宽度并保留公式间距。窗口按钮有独立位置。
- 新会话从 24 张有来源署名的星云中优先选未看过的。Windows 按真实像素渲染，前台最多每秒 30 帧，失焦或系统要求减少动画时停住。进入对话后释放场景。Ctrl+Shift+B 只看星云，此时 Ctrl+N 换图，Esc 返回。
- Windows 用 Ctrl+/ 查找操作和按键，按焦点区分关闭标签的目标。输入法组合输入和终端按键优先。再次启动恢复上次打开的会话、栏和文件标签，不重复运行命令。快捷键清单在 `src/system/commands.ts`。
- 代码栏支持空白标签、新建、打开、拖入、编辑、改动对比、按轮撤回与恢复。新建遇到同名文件只打开。Markdown 默认预览，可切换源码。图片和 PDF 支持拖动及以指针为中心缩放。终端和运行使用当前工作目录。

## 会话、历史和记忆

- Windows 0.0.1 按会话保留阅读位置、相对文件路径和侧栏标签。只存定位信息，不重放终端命令。
- 主会话的“当前要求”由用户在标题菜单填写、修改或清空。作为本轮用户请求的一部分传递，不占历史摘录预算，不改变角色和权限。切换模型后仍适用。清空后，已恢复的会话收到原清单不再生效的说明。
- 回复中按 Enter 可以排一条消息。只有同一轮正常完成才发送。编辑草稿、停止或取消排队会取消自动发送。重启后只恢复草稿。
- 项目授权提示列出操作、目录、适用的 Agent 和时间。命令记录依据工具报告的数字退出码，同轮后续显式文件编辑会标出编辑前的结果。退出码无法证明所有验收要求都已满足。

- 本地存储保留消息原文、状态、引用、附件相对路径和工具摘要。会话可分项目、搜索、收藏和改名。角色、项目规范、会话规范和用户明确保存的约定分别管理。用户确认后才写入约定。
- 每个会话按运行时保留原生绑定。恢复时核对工作目录和在途状态。换模型或恢复失败需要交接时，保留当前请求、角色和固定消息，在预算内加入完整的近期轮次。历史按需查询，引用内容不当作新指令。
- 侧栏可以共享主会话上下文，也可以独立阅读。下派只提供任务要求和授权范围，限制写入路径、联网和再次下派。并发写入同一文件要提示冲突，撤回不能静默覆盖后续修改。
- Windows 支持 Claude Code、Codex、Antigravity 和 DeepSeek Harness。配置见 `src/server/agents/`。Codex 根据模型提供推理档次，过程说明归入工具行。Antigravity 的 Gemini 模型按实际选择附加行文要求。旧的直连聊天仍可阅读，旧凭据保留。

## 文件和权限

- Windows 新会话按需使用 `rymoux-files/YYYY-MM-DD-前六位ID/`。上传放 uploads，讲解图与脚本放 figures，交付物放 output，中间文件放 tmp。侧栏沿用主会话目录。共享资料放 `rymoux-files/shared/`。项目本身要用的文件和用户指定的路径优先。旧会话不迁移。
- 同名且内容相同的上传复用已有文件，否则从 -2 开始编号。项目级搜索忽略会话目录，允许明确指定目录搜索。Git 忽略生成目录和两份忽略文件。对话原文不再另存到 Windows 项目里。
- 跨项目移动时先复制并核对清单与摘要，再保存记录、把原目录送进回收站。失败回退。删除会话默认保留文件，明确勾选才回收。拒绝跨越目录边界和链接。
- 对 Agent 提交的 Windows 命令授权请求，用 PowerShell 规则取各段最严结果。明确的项目内只读操作直接通过，已知项目测试、构建和检查可长期允许，其他识别出的低风险命令和第三方 MCP 工具可允许 24 小时。删除、移动、安装、联网、推送、修改 Git 状态、外部路径、敏感文件和未识别命令每次确认。
- 授权按项目和具体命令或工具保存，跨 Agent 生效，可在设置撤销。下派的只读、写入范围和命令限制仍然生效。

## 状态语义

| 轮次结束方式 | 消息状态 | 绑定 | Agent 进程 |
|---|---|---|---|
| 正常结束（含权限被拒后正常结束） | `complete` | 保留 | 保留 |
| 用户停止，Agent 在 10 秒内以 `cancelled` 结束 | `cancelled` | **保留** | 保留 |
| 用户停止，10 秒内未确认 → 强杀 | `cancelled`，注明“已强制终止，文件可能已被修改” | 作废 | 终止 |
| 子进程异常退出 | `failed` | 作废 | 下次使用时重启 |
| 协议或调用错误（进程仍在） | `failed` | 作废 | 保留 |
| 服务重启时有轮次在跑（`inFlight=true`） | `interrupted` | 作废 | 新进程 |
| 原生会话恢复失败 | — | 作废，转文本交接 | 保留 |

`inFlight`：轮次开始时写 `true`，按上表结束时写回 `false` 或清除绑定。

**ACP 事件映射**（ACP 类型只在 `AcpRuntime` 内部出现）：

| ACP | 内部事件 |
|---|---|
| `agent_message_chunk` | `text` |
| `tool_call` / `tool_call_update` | `tool` |
| `config_option_update` | `config` |
| `session/request_permission` | `permission` |
| `session/prompt` 的 `stopReason` | `done` |
| 进程退出 / JSON-RPC 错误 | `error` |
| 其他 | 忽略 |

**断线**：SSE 自动重连后，前端重新 GET 会话，服务端附带当前轮次的半成品文本和挂起的权限请求。

## 安全底线

1. 只监听 `127.0.0.1`。
2. 随机 token → `SameSite=Strict; HttpOnly` cookie，所有 API 校验；`Host` 头只能是 `127.0.0.1:<port>` 或 `localhost:<port>`。
3. `spawn`/`execFile` 一律 `shell: false`。启动 Agent 时从 `env` 中删除 `ANTHROPIC_API_KEY`、`ANTHROPIC_AUTH_TOKEN`、`ANTHROPIC_BASE_URL`、`OPENAI_API_KEY`、`CODEX_API_KEY`、`GEMINI_API_KEY`、`GOOGLE_API_KEY`、`DEEPSEEK_API_KEY`。
4. 客户端从不自动选择 bypass 类模式；当前模式始终可见。
5. Markdown 不渲染原始 HTML；KaTeX `trust: false`；外部图片不加载。
6. 凭据不进前端、JSONL 和日志。保留直连的系统只从系统凭据库、环境变量或 0600 文件读取密钥。Windows 不向模型传旧的直连密钥。
7. **文件访问**：`/api/files` 和“打开文件”只接受相对路径；用 `fs.realpath` 解析后，必须位于该会话 cwd（或会话附件目录）的 realpath 之内；扩展名走白名单。打开用 `execFile` 和固定命令（macOS `open`、Linux `xdg-open`、Windows `explorer`）；不在白名单内的类型改为“在文件夹中显示”。SVG 只通过 `<img>` 显示。
8. **附件上传**：目标路径和最终文件名由服务端决定，绝不使用客户端提供的路径。Windows 新会话只保留清理后的基本文件名和扩展名，独占创建；请求体大小上限 50 MB（框架配置一行）。
9. **原始协议日志默认关闭**，只在 `debugProtocolLog` 打开时写入（会含文件内容）；写日志前去掉 `Authorization`。协议样本只在临时目录中产生，提交前 grep 检查有无密钥字样。

## 界面语言

界面可跟随系统或选择简体中文、英文，切换时保留草稿和在途回复。页面使用中文原文作为键，英文维护在 `src/i18n/english.ts` 和 `src/i18n/fromServer.ts`。外壳文案中英文并列。模型提示词、用户内容和用户自定义名称不翻译。新会话跟随用户消息的语言。

**英文用词**（全局统一，句首字母大写，不用感叹号，拼写用英式）：New conversation；Search conversations；Collection / Add to collection；Guidelines；Conventions；Roles；Second opinion；Independent review；Aside / Ask aside；Delegate；Tier；Principal；Associate；Changes；Undo turn；Resume；Working folder；Handover。问候语 Good morning / Good afternoon / Good evening / The small hours；输入框 Where shall we begin?；加载用语见 `src/web/Musing.tsx`。
