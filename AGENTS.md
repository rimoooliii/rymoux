# Rymoux Windows

本分支维护 Windows 发布源码。Windows 外壳在 desktop/windows，下层接口在 src/system，界面和本地服务在 src/web、src/server。保留 desktop/macos 原样。Mac 最新版本请查看 mac 分支。

## 1. 范围

开发使用任务分支。Windows 版本号在 package.json、package-lock.json 和 desktop/windows/tauri.conf.json 保持一致。Windows 发布使用 windows-v<版本号> 标签。不向 main 或 mac 合并 Windows 发布快照。

## 2. 数据

只使用虚构会话和临时项目验收。发布前检查提交、程序、安装包和文件名。不要提交本机数据、配置、日志、会话、凭据、截图或临时目录。

## 3. 写代码
- 优先用现有的写法、组件、类名和设计变量（`--text`、`--muted`、`--border` 等），界面保持现有风格；需要新的颜色、字号或圆角时先看能不能用已有的。
- 不写“以防万一”的代码：重试、超时、降级、兜底分支、额外校验、用不到的配置项和抽象层。例外：`docs/design.md` 中的“安全底线”和“状态语义”、测试里的单步超时和清理、已经复现的问题。
- 不自写解析器或协议实现（Markdown、LaTeX、JSON-RPC、SSE、宏解析），用已有的库。
- 不改 `node_modules`，不 fork 或 monkey-patch 第三方库。
- 给人看的新文字必须同时有中文和英文：网页写 `say("中文")`，英文放 `src/i18n/english.ts`；服务端的提示照常写中文，英文放 `src/i18n/fromServer.ts`；两个外壳都写 `say("中文", "English")`。漏了任何一条，`npm run check` 会报错。给模型的提示词不翻译，逐字不变。用词见 `docs/design.md` 的“界面语言”。
- 停用的功能直接删掉，不留没人调用的代码。删之前先确认没有别处在用；用户数据不跟着删。

## 4. 测试和数据
- 每项改动都有测试。不删、不跳过、不弱化测试，不用硬编码或特判让测试通过。功能本身被删除时，只测它的测试一起删，并在汇报里说明。
- 改了界面的，用 WebKit 页面测试跑一遍，截图放 `tasks/evidence/`，自己看过再算完成。截图和样本只用虚构内容。
- 开发和测试只写临时目录。用真实数据（`~/.local-ai-client`）验证时只读：需要启动存储的，复制一份到临时目录再用，用完删掉。
- 会花钱或用到真实账号的测试，先说明再跑。
- 只停自己启动的进程。
- 日志、样本、截图、提交里不留密钥和令牌。提交 `fixtures/` 前先 grep `sk-`、`token`、`Authorization`、`api_key`。
