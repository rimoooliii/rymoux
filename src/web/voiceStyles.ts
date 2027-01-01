import { useSyncExternalStore } from "react";
import { say } from "../i18n/index.js";
import type { Spec } from "../server/specs.js";
import { readPreference } from "./preferences.js";

// Separate from the agent-readable library. No voice IDs enter project or message specs.
interface Styles { selected: string; items: Spec[] }
const listeners = new Set<() => void>();
let styles: Styles | undefined;
export function voiceStyles(): Styles {
  if (styles) return styles;
  const saved = readPreference("voiceStyles");
  const updatedAt = new Date().toISOString();
  return styles = saved ? JSON.parse(saved) : { selected: "", items: [
    { id: "professional", name: say("专业提示词"), text: say("使用准确的专业名词和概念，把需求、条件和限制写清楚。"), updatedAt },
    { id: "list", name: say("分条列清楚"), text: say("按原意拆成简洁的编号列表，每一点单独一行。"), updatedAt },
    { id: "english", name: say("英文提示词"), text: say("改写成自然、准确的英文提示词，保留专名、代码和所有限定条件。"), updatedAt },
  ] };
}
export function changeVoiceStyles(next: Styles) {
  localStorage.setItem("rymoux.voiceStyles", JSON.stringify(next));
  styles = next;
  for (const notify of listeners) notify();
}
export function saveVoiceStyle(draft: Pick<Spec, "name" | "text"> & { id?: string }) {
  const current = voiceStyles();
  const old = current.items.find(item => item.id === draft.id);
  if (draft.text.length > 40000) throw new Error(say("语音润色规范最多 4 万字"));
  const entry = { id: draft.id ?? crypto.randomUUID(), name: draft.name.trim(), text: draft.text.trim(), updatedAt: new Date().toISOString(),
    previous: old && { text: old.text, updatedAt: old.updatedAt } };
  changeVoiceStyles({ ...current, items: [entry, ...current.items.filter(item => item.id !== entry.id)] });
  return entry;
}
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}
export const useVoiceStyles = () => useSyncExternalStore(subscribe, voiceStyles, voiceStyles);
