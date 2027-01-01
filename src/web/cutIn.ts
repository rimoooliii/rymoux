// A message written while a reply is running goes to the agent at once: what it is thinking or writing breaks off there,
// and the message is answered next. A tool that is running (a test run, a change to a file, delegated work) is let finish
// first; until then the message stays in its composer, marked. Kept for the page rather than the pane, so that it also
// goes when another conversation is on screen by then; a restart leaves it as an ordinary draft.
import { api, type Inflight } from "./api.js";
import { subscribe } from "./stream.js";

const waiting = new Map<string, { send: () => Promise<void>; stop: () => void }>();
const watchers = new Set<() => void>();
const changed = () => { for (const watcher of watchers) watcher(); };
export const watchWaiting = (watcher: () => void) => { watchers.add(watcher); return () => { watchers.delete(watcher); }; };
export const isWaiting = (id?: string) => id !== undefined && waiting.has(id);

/** A tool is at work. One that waits for the user's permission is not: the message is the answer to it. */
export const toolRunning = ({ tools, permissions }: Pick<Inflight, "tools" | "permissions">) => !permissions.length && tools.some(({ status }) => /^(?:in_?progress|pending)$/i.test(status));

/** `send` breaks the reply off and sends. */
export function cutIn(id: string, send: () => Promise<void>) {
  callOff(id);
  const look = () => void settle(id).catch(() => undefined); // looked at again once the server is back
  waiting.set(id, { send, stop: subscribe(id, ({ event }) => { if (["tool", "permission", "turn_ended"].includes(event.type)) look(); }, look) });
  changed();
  look();
}
/** Not after the tool: now. */
export async function cutInNow(id: string) {
  const entry = waiting.get(id);
  callOff(id);
  await entry?.send();
}
export function callOff(id?: string) {
  const entry = id && waiting.get(id);
  if (!entry) return;
  entry.stop();
  waiting.delete(id);
  changed();
}
async function settle(id: string) {
  const entry = waiting.get(id), { inflight } = await api<{ inflight: Inflight | null }>("/sessions/" + id + "/inflight");
  if (entry && waiting.get(id) === entry && !(inflight && toolRunning(inflight))) await cutInNow(id);
}
