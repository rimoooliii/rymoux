import { type Label, say } from "../i18n/index.js";

export type RunState = "running" | "permission" | "done" | "queued" | "failed" | "stopped";
const labels: Record<RunState, Label> = { running: "正在回复", permission: "等待你确认权限", done: "有新回复", queued: "等待开始", failed: "失败", stopped: "已停止" };

/** A conversation's background state as a quiet dot: pulsing while it replies, amber when it needs you, solid when it has news.
 * `note` adds what else is going on, such as delegated workers. */
export function RunMark({ state, note }: { state?: RunState; note?: string }) {
  if (!state) return null;
  const label = say(labels[state]) + (note ? " · " + note : "");
  return <span className={"run-mark " + state} role="img" aria-label={label} title={label} />;
}
