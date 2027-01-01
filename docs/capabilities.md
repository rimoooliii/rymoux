# Rymoux 运行时能力

> Windows 提供 Claude Code、Codex、Antigravity 和 DeepSeek Harness 入口，实际可用性取决于已安装的工具及登录状态。Codex 支持按模型选择推理档次。命令退出码只反映工具返回值。参见 [Windows 功能表](windows.md)。

## Windows 0.1.0

- Codex 在模型列表提供音频输入能力时支持听写。一次录音的转写和润色使用同一个临时 app-server 会话。未处理的片段不会在重启后自动上传。
- Codex 和 Antigravity 支持插话及随消息发送的附件。Claude Code 和 DeepSeek Harness 继续排队发送。
- 主会话各自跟踪手动修改和交付记录。侧栏与所属主会话共享记录。

## Windows 0.0.2

- ACP 和 Codex app-server 的回归使用模拟进程。没有对下表的真实账号能力重新评级。
- 保留运行时报告的结束原因。正常结束且回复与会话记录都写成功才自动发送排队消息。输出触顶、请求次数触顶、拒答、取消和保存失败都不续发。
- 共享侧栏恢复失败时重新附带主会话内容。停止共享不会清除原生会话已读内容。侧栏和下派任务仍可用已提供的历史工具。
- 续读历史时偏移从指定消息开始计算。规范完整读取上限为 40,000 个字符。缺少 Git 时，手动编辑提示要求模型重新读取文件，无法生成版本快照。

> 适用版本：2026-12-10 的 S1 实测（claude-agent-acp 0.116.0、codex-acp 0.16.0、Antigravity ACP 1.5.28），对应 rymoux 0.1.x。之后各运行时的能力结论见 [旧设计](archive/design-before-WIN3.md) §21（DLG1 探路）和 §23（0.5.13 现行规则）；Codex 已改用 app-server，DeepSeek Harness 已接入。

实测日期为 2026-12-10。原始样本没有随仓库发布，文中的行号只作记录。每项结论以对应 Runtime 的原始样本和步骤记录为依据。`*.trace.ndjson` 中的 `firstWireLine` 和 `lastWireLine` 指向同名原始样本的行号。恢复阶段仅保存协议方法、计数及比对结果。随机暗号和可能包含暗号的回显由探针留在内存；Agent 自己的会话持久化由 Runtime 管理。

| Runtime | 版本 | 认证方式及确认依据 | 金丝雀 | `configOptions` 摘要 | 模型 / 强度切换 | 权限选项结构 | 拒绝后行为 | 取消 `stopReason` / 耗时 | 取消后续接 | resume / load | `promptCapabilities` | 图片块 | TXT / PDF / PNG 文件链接 | 原生工具读图 | 大图 | 异常 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Claude | Claude Agent ACP 0.116.0 | M1 第 0 步在沙盒外复测，握手返回 `authMethods: []`，首轮 prompt 仍返回 `-32000 Authentication required`。订阅认证和计费未确认。 | 未确认，prompt 要求认证 | `model` 5 项、`effort` 6 项、`fast` 2 项、`ultracode` 2 项、`mode` 5 项（默认 `auto`） | 配置响应接受 `default → opus`、`default → low`。未见 `config_option_update`，实际推理未确认，prompt 要求认证。 | 未确认，prompt 要求认证，探针未先切到 Manual | 未确认，prompt 要求认证 | 未确认，prompt 在发送取消前要求认证 | 未确认，取消前认证失败 | 声明 resume 和 load。恢复未确认，暗号 prompt 失败。 | `image: true`、`embeddedContext: true` | 未确认，prompt 要求认证 | TXT、PDF、PNG 均未确认，prompt 要求认证 | 未确认，prompt 要求认证 | 未确认，prompt 要求认证 | 建会话成功，模型调用在沙盒外仍要求认证 |
| Codex | codex-acp 0.16.0 | M1 第 0 步用原生数据目录在沙盒外握手、建会话成功。首轮模型请求的服务端报错明确提到 ChatGPT 账号。推理和计费未确认。 | 未确认，默认模型返回 `model_not_found` | 建会话返回 `mode` 3 项（默认 `read-only`）、`model` 6 项（默认 `gpt-6.2-sol`）。换模型后可设置 `thought_level`。 | 配置响应接受 `gpt-6.2-sol → gpt-5.5`、`high → low`。未见 `config_option_update`。两个模型的请求均返回 HTTP 400 `model_not_found`。 | 未观察到权限请求，写文件 prompt 被上游拒绝 | 未确认，写文件 prompt 被上游拒绝 | `cancelled`，开始约 2,003 ms 发取消，约 106 ms 后停止，无计数文件 | 未确认，后续 prompt 返回 `model_not_found` | 声明 resume 和 load。大图步骤超时，未执行恢复。 | `image: true`、`audio: false`、`embeddedContext: true` | 未确认，请求返回 `model_not_found` | TXT、PDF、PNG 均未确认，请求返回 `model_not_found` | 未确认，请求返回 `model_not_found` | 等待 60 秒后超时 | 模型目录刷新报 `unknown variant max`，记录在进程 stderr。 |
| Google Antigravity | Antigravity ACP Server 1.5.28 | 握手列出个人 OAuth、企业 OAuth、Gemini API Key 和 Agent Platform。清理供应商 API Key 环境变量后 prompt 实际成功；本次登录方式及 AI Pro 额度未确认。 | 回复 `OK`，末行为 `RULES-LOADED-7731` | `model` 8 项、`thought_level` 4 项、`mode` 4 项 | 响应接受 `gemini-4-neon → gemini-4-carbon`、`high → low`，出现 2 条配置更新，模型自报 Gemini 4 Carbon、Low | `allow` / `allow_once` 和 `deny` / `reject_once`，两次均各有一条请求 | `end_turn`，无回复文本，`probe.txt` 不存在。允许后文件内容为 `hello`。 | `cancelled`，约 2,003 ms 发取消，约 7 ms 后停止 | 首轮回复混入上一轮的 `probe.txt`。明确限定为计数文件后，复测回复 `[]`，与目录一致。两轮均在创建计数文件前取消，已有部分进度时的续接未确认。 | 声明 resume 和 load。完整探针发送暗号时约 60 秒超时；独立会话复测重启后 resume 成功、重放 0 条 update、准确复述暗号且无工具调用。load 未运行 | `image: true`、`audio: true`、`embeddedContext: true` | 正确识别 `9275` | TXT 正确 `AZURE-OTTER`，PDF 正确 `COBALT-HERON`，PNG 正确 `1908` | 正确识别 `1681` | 3,088,611 字节，`end_turn`，正确描述图像 | 隔离目录下受限环境无法绑定 `127.0.0.1`；允许回环绑定后完成上述请求。 |
| DeepSeek | 未确认，在线实测暂缓 | 脚本预检时缺少环境变量。按用户指令暂缓在线请求。 | 未确认，在线实测暂缓 | 未确认，在线实测暂缓 | 未确认，在线实测暂缓 | 未确认，在线实测暂缓 | 未确认，在线实测暂缓 | 未确认，在线实测暂缓 | 未确认，在线实测暂缓 | 未确认，在线实测暂缓 | 未确认，在线实测暂缓 | `image_url` 未确认，在线实测暂缓 | 未确认，在线实测暂缓 | 未确认，在线实测暂缓 | 未确认，在线实测暂缓 | 认证预检后发出 0 个请求 |

- **Claude** 沙盒外复测在 `session/new` 返回配置。首轮认证错误见原始样本第 10 行，模型和强度配置响应分别在第 12、14 行。登录检查是 S1 沙盒内的旧记录。
- **Codex** 沙盒外复测的首轮和切换后的模型错误分别见原始样本第 8、14 行，取消见第 19–21 行。登录检查与 SQLite 错误是 S1 旧记录。
- **Antigravity** 权限请求在第 29、38 行，取消在第 49–51 行，附件在第 61–103 行。大图是 1920 × 1080 合成 PNG，便于控制体积并避免上传桌面内容。
- **DeepSeek** 保留了本次认证预检记录。编码采用官方文档描述的 `deepseek-flash` 和 `image_url` 请求格式。[DeepSeek Vision](https://api-docs.deepseek.com/guides/vision/)

## 复跑

使用 Node.js 22.15 或更高版本。先按 S1 的步骤 准备已登录的 CLI，并使 `claude-agent-acp`、`codex-acp` 和 `agy` 位于 PATH。

```sh
npm ci
npm run probe -- claude
npm run probe -- codex
npm run probe -- google
```

恢复 DeepSeek 测试时，使用已设置 DeepSeek Key 的环境，执行 `npm run probe:deepseek`。重新运行会更新对应 Runtime 的同名样本。S1 使用保留任务卡指定 `ClientSideConnection` 的 SDK 1.9.0。[ACP TypeScript SDK 1.9.0](https://github.com/agentclientprotocol/typescript-sdk/tree/v1.9.0)
