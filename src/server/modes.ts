// Permission modes, shared by the server and the web UI (no Node imports here).
import type { ConfigOption, SessionKind } from "./types.js";

export function modelEffort(options: ConfigOption[], model?: string | boolean) {
  const picker = options.find(option => option.category === "model");
  return picker?.options?.find(item => item.value === (model ?? picker.currentValue))?.reasoning;
}

export function supportedChoices(options: ConfigOption[], choices: Record<string, string | boolean>) {
  const effort = modelEffort(options, choices.model);
  if (!effort || effort.options?.some(item => item.value === choices.effort)) return choices;
  return { ...choices, effort: effort.currentValue };
}

export const unsafeMode = /bypass|danger.full.access|yolo/i;
const readOnlyModes = new Set(["plan", "read-only"]);

export interface ModeInfo { value: string; label: string; description: string; level: number }
const known: Record<string, Omit<ModeInfo, "value">> = {
  "plan": { label: "只读", description: "只读取和规划，不修改文件", level: 0 },
  "read-only": { label: "只读", description: "只读取和规划，不修改文件", level: 0 },
  "default": { label: "手动", description: "修改文件和运行命令前都会询问", level: 1 },
  "untrusted": { label: "手动", description: "修改文件和运行命令前都会询问", level: 1 },
  "acceptEdits": { label: "自动编辑", description: "自动修改文件，运行命令前询问", level: 2 },
  "accept-edits": { label: "自动编辑", description: "自动修改文件，运行命令前询问", level: 2 },
  "auto": { label: "自动", description: "只在可能不安全的操作前询问", level: 3 },
  "workspace-write": { label: "自动", description: "在工作区沙盒内自动执行，越界时才询问", level: 3 },
};

// dsh exposes no ACP mode. This choice belongs to Rymoux and must never reach session/set_config_option.
export const dshMode: ConfigOption = {
  id: "rymoux_mode", category: "mode", name: "权限模式", type: "select", currentValue: "ask",
  options: [{ value: "read-only", name: "只读" },
    { value: "ask", name: "按需确认", description: "DeepSeek Harness 请求权限时由你确认" }],
};

export function modeOption(options?: ConfigOption[]) {
  return options?.find(({ category, type }) => category === "mode" && type === "select");
}

export function modeChoices(option?: ConfigOption): ModeInfo[] {
  return (option?.options ?? []).filter(({ value }) => !unsafeMode.test(value))
    .map(({ value, name, description }) => ({ value, ...(known[value] ?? { label: name, description: description ?? "", level: 9 }) }))
    .sort((a, b) => a.level - b.level);
}

/** The mode a run will use: the session's choice, else read-only for side sessions, else the runtime's automatic mode. */
export function effectiveMode(options: ConfigOption[] | undefined, choices: Record<string, string | boolean> | undefined,
  kind: SessionKind = "main", readOnlyMode?: string) {
  const option = modeOption(options);
  if (!option) return undefined;
  const values = modeChoices(option).map(({ value }) => value);
  const chosen = choices?.[option.id];
  if (typeof chosen === "string" && values.includes(chosen)) return chosen;
  if (kind === "side" && readOnlyMode && values.includes(readOnlyMode)) return readOnlyMode;
  return ["auto", "workspace-write"].find((value) => values.includes(value))
    ?? (values.includes(String(option.currentValue)) ? String(option.currentValue) : values[0]);
}

export const writesFiles = (mode: string | undefined, hasMode: boolean) => !hasMode || !readOnlyModes.has(mode ?? "");
