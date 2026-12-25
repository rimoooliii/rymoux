// DeepSeek Harness. Known as "dsh" in the stored records.
import type { ConfigOption } from "../types.js";
import { type Agent } from "./agent.js";

// dsh exposes no ACP mode. This choice belongs to Rymoux and must never reach session/set_config_option.
const harnessMode: ConfigOption = {
  id: "rymoux_mode", category: "mode", name: "权限模式", type: "select", currentValue: "ask",
  options: [{ value: "read-only", name: "只读" },
    { value: "ask", name: "按需确认", description: "DeepSeek Harness 请求权限时由你确认" }],
};

export const harness: Agent = {
  config: { id: "dsh", label: "DeepSeek Harness", kind: "acp", command: "dsh", args: ["--profile", "acp"], readOnlyMode: "read-only" }, colour: "#6a5cf0",
  app: "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh",
  modes: { option: harnessMode,
    readOnly: "本轮只读。只可读取和搜索文件，不得新建、编辑、删除、移动文件或执行命令。需要修改时只说明建议。",
    ask: "本轮按需确认。需要修改文件或执行命令时通过 ACP 请求用户许可。" },
  asksForModels: { hint: "使用 DeepSeek Harness 自己的凭据。选择此 Agent 加载模型，发送时验证账号。" },
  // It never asks before a command or an edit inside a writable sandbox, so every worker runs in its read-only sandbox:
  // writing (an edit, a command that writes) needs a widening request, which Rymoux answers by its rules.
  launch: ({ worker, patch }) => ({ args: ["--patch", patch], ...(worker && { env: { DSH_PERMISSION_MODE: "read-only" } }) }),
};
