// The page's single connection to the server's event stream. Panes subscribe per session; the sidebar listens to
// the activity map. EventSource reconnects by itself; each (re)connect starts with "hello", after which every
// subscriber re-reads its state, since events may have been missed while disconnected.
import type { RunEvent } from "../server/types.js";
import type { Inflight } from "./api.js";

export type Activity = Record<string, { state: "running" | "permission"; parentId?: string; delegates?: number; worker?: boolean; /** Its turn has changed files. */ editing?: boolean }>;
export interface StreamMessage {
  sessionId: string; event: RunEvent; seq: number;
  /** Present on structural events; absent on text/thought deltas. */
  inflight?: Inflight | null;
  activity?: Activity;
}
type Listener = (message: StreamMessage) => void;

const listeners = new Map<string, Set<Listener>>();
const resyncs = new Set<() => void>();
const activityListeners = new Set<(activity: Activity, message?: StreamMessage) => void>();
let source: EventSource | undefined;

function connect() {
  if (source || typeof EventSource === "undefined") return;
  source = new EventSource("/api/stream");
  source.onmessage = ({ data }) => {
    const message = JSON.parse(data) as StreamMessage | { event: { type: "hello" }; activity: Activity };
    if (message.event.type === "hello") {
      for (const listener of activityListeners) listener(message.activity!);
      for (const resync of resyncs) resync();
      return;
    }
    const update = message as StreamMessage;
    if (update.activity) for (const listener of activityListeners) listener(update.activity, update);
    for (const listener of listeners.get(update.sessionId) ?? []) listener(update);
  };
}

/** Receive one session's events; `resync` runs after every (re)connection. */
export function subscribe(sessionId: string, listener: Listener, resync: () => void) {
  connect();
  let set = listeners.get(sessionId);
  if (!set) listeners.set(sessionId, set = new Set());
  set.add(listener);
  resyncs.add(resync);
  return () => { set!.delete(listener); if (!set!.size) listeners.delete(sessionId); resyncs.delete(resync); };
}

export function watchActivity(listener: (activity: Activity, message?: StreamMessage) => void) {
  connect();
  activityListeners.add(listener);
  return () => { activityListeners.delete(listener); };
}
