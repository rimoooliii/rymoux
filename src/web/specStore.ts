// The spec library as the page knows it: one copy shared by every pane and message, read again after a change.
import { useSyncExternalStore } from "react";
import type { Spec } from "../server/specs.js";
import { api } from "./api.js";
import { readPreference, writePreference } from "./preferences.js";

let specs: Spec[] = [];
let started = false;
const listeners = new Set<() => void>();
const load = () => void api<Spec[]>("/specs").then((next) => { specs = next; for (const listener of listeners) listener(); }).catch(() => undefined);
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!started) { started = true; load(); window.addEventListener("rymoux:specs", load); }
  return () => { listeners.delete(listener); };
}
export const useSpecs = () => useSyncExternalStore(subscribe, () => specs, () => specs);

/** How dictation words what was said: one choice for every conversation, as a habit of the user's. "": light tidying. */
let polish = readPreference("polish") ?? "";
export function choosePolish(id: string) {
  writePreference("polish", polish = id);
  for (const listener of listeners) listener();
}
export function usePolish() {
  const chosen = useSyncExternalStore(subscribe, () => polish, () => polish);
  return useSpecs().find(({ id, kind }) => kind === "polish" && id === chosen);
}
