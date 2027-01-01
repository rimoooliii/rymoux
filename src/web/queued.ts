// A message written while a reply is still running: it stays in its composer, marked, and goes out when the turn has
// ended well. Stopped or failed, it is not sent and stays where it is. Kept for the page rather than the pane, so that
// it also goes when another conversation is on screen by then; a restart leaves it as an ordinary draft.
import { api, type SessionView } from "./api.js";
import { subscribe } from "./stream.js";

const waiting = new Map<string, { startedAt: number; send: () => Promise<void>; stop: () => void }>();
const watchers = new Set<() => void>();
const changed = () => { for (const watcher of watchers) watcher(); };
export const watchQueued = (watcher: () => void) => { watchers.add(watcher); return () => { watchers.delete(watcher); }; };
export const isQueued = (id?: string) => id !== undefined && waiting.has(id);

// The server owns the handoff. Keep the controls available after a pane remounts.
const interruptions = new Map<string, { key: string; startedAt: number }>();
export const interruption = (id?: string) => id ? interruptions.get(id) : undefined;
export function setInterruption(id: string, value?: { key: string; startedAt: number }) {
  if (value) interruptions.set(id, value);
  else interruptions.delete(id);
  changed();
}

export function sendAfterTurn(id: string, startedAt: number, send: () => Promise<void>) {
  unqueue(id);
  const look = () => void settle(id).catch(() => undefined); // looked at again once the server is back
  waiting.set(id, { startedAt, send, stop: subscribe(id, ({ event }) => {
    if (event.type !== "turn_ended") return;
    if (!event.ended) { look(); return; }
    const entry = waiting.get(id);
    if (!entry || event.ended.startedAt !== entry.startedAt) return;
    unqueue(id);
    if (event.ended.status === "complete") void entry.send();
  }, look) });
  changed();
  // Only read history if we missed the end of the turn, not on every submission.
  void api<Pick<SessionView, "inflight">>("/sessions/" + id + "/inflight").then(result => {
    if (result.inflight?.startedAt !== startedAt && waiting.get(id)?.startedAt === startedAt) look();
  }).catch(() => undefined);
}
export function unqueue(id?: string) {
  const entry = id && waiting.get(id);
  if (!entry) return;
  entry.stop();
  waiting.delete(id);
  changed();
}
// A pane can be remounted before completion. Clear the new composer, not the old one.
export function reconnectQueue(id: string, send: () => Promise<void>) {
  const entry = waiting.get(id);
  if (entry) entry.send = send;
}
async function settle(id: string) {
  const entry = waiting.get(id);
  if (!entry) return;
  const { inflight, messages, meta } = await api<SessionView>("/sessions/" + id);
  if (waiting.get(id) !== entry || inflight?.startedAt === entry.startedAt) return;
  unqueue(id);
  // A different turn has started, or the message was appended but its metadata failed to commit.
  if (inflight || meta.inFlight) return;
  const last = messages.at(-1);
  if (last?.role === "assistant" && last.status === "complete" && last.stopReason === "end_turn" && last.turnStartedAt === entry.startedAt) await entry.send();
}
