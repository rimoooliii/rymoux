// A message written while a reply is still running: it stays in its composer, marked, and goes out when the turn has
// ended well. Stopped or failed, it is not sent and stays where it is. Kept for the page rather than the pane, so that
// it also goes when another conversation is on screen by then; a restart leaves it as an ordinary draft.
import { api, type SessionView } from "./api.js";
import { subscribe } from "./stream.js";

const waiting = new Map<string, { send: () => Promise<void>; stop: () => void }>();
const watchers = new Set<() => void>();
const changed = () => { for (const watcher of watchers) watcher(); };
export const watchQueued = (watcher: () => void) => { watchers.add(watcher); return () => { watchers.delete(watcher); }; };
export const isQueued = (id?: string) => id !== undefined && waiting.has(id);

export function sendAfterTurn(id: string, send: () => Promise<void>) {
  unqueue(id);
  const look = () => void settle(id).catch(() => undefined); // looked at again once the server is back
  waiting.set(id, { send, stop: subscribe(id, ({ event }) => { if (event.type === "turn_ended") look(); }, look) });
  changed();
  look(); // the turn may have ended just now
}
export function unqueue(id?: string) {
  const entry = id && waiting.get(id);
  if (!entry) return;
  entry.stop();
  waiting.delete(id);
  changed();
}
async function settle(id: string) {
  const { inflight, messages } = await api<SessionView>("/sessions/" + id);
  const entry = waiting.get(id);
  // Another turn (a delegation's report) may have come first: after that one, then.
  if (!entry || inflight) return;
  unqueue(id);
  if (messages.at(-1)?.status === "complete") await entry.send();
}
