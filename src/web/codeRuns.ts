// Runs started from the code column, one at a time per conversation. They live outside the pane, so that closing the
// column or switching conversations does not stop them.
import type { RunLine } from "../server/run.js";
import { api } from "./api.js";
import { say } from "../i18n/index.js";

export interface Run { path: string; command: string; out: string; state: "running" | "done" | "failed" | "stopped"; exit?: number | null; ms: number; started: number; files: string[] }
const runs = new Map<string, Run>();
const listeners = new Set<() => void>();
let version = 0;
const publish = () => { version++; for (const listener of listeners) listener(); };
export const subscribeRuns = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const runsVersion = () => version;
export const runOf = (session: string) => runs.get(session);
export function clearRun(session: string) { runs.delete(session); publish(); }
export const stopRun = (session: string) => api("/sessions/" + session + "/run/stop", "POST", {});

export async function startRun(session: string, path: string, command: string, cwd?: string) {
  const response = await fetch(`/api/sessions/${session}/run`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path, command, cwd }) });
  if (!response.ok || !response.body) throw new Error((await response.json().catch(() => ({})) as { error?: string }).error ?? say("没有运行起来"));
  let run: Run = { path, command, out: "", state: "running", ms: 0, started: Date.now(), files: [] };
  const update = (change: Partial<Run>) => { run = { ...run, ...change }; runs.set(session, run); publish(); };
  update({});
  let rest = "";
  try {
    const reader = response.body.getReader(), decoder = new TextDecoder();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      const lines = (rest + decoder.decode(part.value, { stream: true })).split("\n");
      rest = lines.pop()!;
      for (const line of lines.map((item) => JSON.parse(item) as RunLine)) {
        // The page keeps the end of a long output.
        if ("out" in line) update({ out: (run.out + line.out).slice(-200_000) });
        else update({ state: line.stopped ? "stopped" : line.exit === 0 ? "done" : "failed", exit: line.exit, ms: line.ms, files: line.files });
      }
    }
  } catch { /* the connection closed with the server; below */ }
  if (run.state === "running") update({ state: "stopped" });
}
