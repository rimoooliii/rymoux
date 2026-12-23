import type { Runner } from "./runner.js";

type Activity = "thinking" | "working" | "waiting";
type Result = "idle" | "done" | "failed";

// Observe the runner directly, including background and side sessions. Neither
// message content nor session identifiers cross into the companion window.
export function watchCompanion(runner: Runner, send: (state: Activity | Result) => void) {
  const turns = new Map<string, { phase: Activity; result: Result }>();
  let shown: Activity | Result = "idle";
  return runner.watch((id, event) => {
    if (event.type === "turn_started") turns.set(id, { phase: "thinking", result: "idle" });
    const turn = turns.get(id);
    let next: Activity | Result = "idle";
    if (!turn) {
      // A persistence error may follow turn_ended.
      if (event.type !== "error") return;
      next = "failed";
    } else {
      switch (event.type) {
        case "turn_started": break;
        case "permission": turn.phase = "waiting"; break;
        case "permission_resolved":
          if (runner.activity()[id]?.state === "permission") return;
          turn.phase = "working";
          break;
        case "thought":
        case "text":
        case "tool": {
          const phase = event.type === "thought" ? "thinking" : "working";
          if (turn.phase === "waiting" || turn.phase === phase) return;
          turn.phase = phase;
          break;
        }
        case "error": turn.result = runner.isForceStopping(id) ? "idle" : "failed"; return;
        case "done":
          turn.result = event.stopReason === "cancelled" || runner.isForceStopping(id) ? "idle" : "done";
          return;
        case "turn_ended":
          turns.delete(id);
          next = turn.result;
          break;
        default: return;
      }
    }
    for (const { phase } of turns.values()) {
      if (phase === "waiting") { next = phase; break; }
      if (next !== "working") next = phase;
    }
    if (shown !== next) { shown = next; send(next); }
  });
}
