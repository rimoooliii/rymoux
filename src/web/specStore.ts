// The spec library as the page knows it: one copy shared by every pane and message, read again after a change.
import { useSyncExternalStore } from "react";
import type { Spec } from "../server/specs.js";
import { api } from "./api.js";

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
