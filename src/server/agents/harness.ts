import type { ConfigOption } from "../types.js";

export const harnessProfile = {
  config: { id: "dsh", label: "DeepSeek Harness", kind: "acp", readOnlyMode: "read-only", args: ["--profile", "acp"] },
  color: "#6a5cf0", localMode: true, probeModels: true,
  instructions: (_model: string, readOnly: boolean) => readOnly
    ? "本轮只读。只可读取和搜索文件，不得新建、编辑、删除、移动文件或执行命令。"
    : "本轮按需确认。需要修改文件或执行命令时通过 ACP 请求用户许可。",
} as const;

// dsh exposes no ACP mode. This choice belongs to Rymoux and must never reach session/set_config_option.
export const dshMode: ConfigOption = {
  id: "rymoux_mode", category: "mode", name: "权限模式", type: "select", currentValue: "ask",
  options: [{ value: "read-only", name: "只读" },
    { value: "ask", name: "按需确认", description: "DeepSeek Harness 请求权限时由你确认" }],
};

// dsh patch overlays. An overlay replaces a plugin's whole config, so the sandbox entry repeats dsh's own defaults
// (dsh 0.3.0-rc.2) and only adds the rx log folder as a writable root.
export const dshMainPatch = (rxLogs: string) => `- id: sandbox-policy
  config:
    mode: !!js process.env.DSH_PERMISSION_MODE ?? 'workspace-write'
    workspaceRoot: !!js process.cwd()
    additionalWritableRoots:
      - ${JSON.stringify(rxLogs)}
`;
// Workers never delegate further (dsh's own subagents included); a read-only task also loses the file-writing tools,
// a task without the web loses the web tools. Commands stay (rx), inside dsh's sandbox.
export const dshWorkerPatch = (rxLogs: string, writes: boolean, web: boolean) => dshMainPatch(rxLogs) +
  ["tool-workflow", "tool-subagent", "tool-subagent-fork", "tool-subagent-control", "tool-agent-team", ...(web ? [] : ["tool-web"])]
    .map((id) => `- id: ${id}\n  disabled: true\n`).join("") +
  (writes ? "" : "- id: tool-fs\n  config:\n    write: false\n    edit: false\n    applyPatch: false\n");
