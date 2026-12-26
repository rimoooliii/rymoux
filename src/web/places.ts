// IDs, relative paths and offsets only. No message, file contents or terminal commands.
import { pageSystem } from "../system/page.js";
import { beforeQuit } from "./desktop.js";

/** A side tab holds a side conversation, or the changes view (whole session, or one turn when `message` is set). */
export type SideTab = { key: number; id?: string; changes?: { message?: string }; code?: boolean };
/** The message at the top edge, and how far from it. Absent: following the latest reply. */
export interface Reading { id: string; offset: number }
export interface Place {
  reading?: Reading;
  code?: { files: string[]; active?: string; open: boolean };
  side?: { tabs: SideTab[]; active: number; open: boolean };
}

/** A file or diff tab belongs to one folder. Keep the conversations, including unsent side drafts. */
export function conversationTabs<T extends { tabs: SideTab[]; active: number }>(side?: T): T | undefined {
  if (!side) return;
  const tabs = side.tabs.filter(tab => !tab.code && !tab.changes);
  if (!tabs.length) return;
  return { ...side, tabs, active: tabs.some(tab => tab.key === side.active) ? side.active : tabs[0].key };
}

const prefix = "rymoux.place.";
const places = new Map<string, Place>(), changed = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;

export function placeOf(id: string): Place {
  let place = places.get(id);
  if (!place) places.set(id, place = pageSystem.command ? JSON.parse(localStorage.getItem(prefix + id) ?? "{}") as Place : {});
  return place;
}
/** Remembers `part`; written a moment later, since scrolling changes it many times a second. */
export function keepPlace(id: string, part: Partial<Place>) {
  places.set(id, { ...placeOf(id), ...part });
  if (!pageSystem.command) return;
  changed.add(id);
  timer ??= setTimeout(writePlaces, 250);
}
export function writePlaces() {
  clearTimeout(timer);
  timer = undefined;
  for (const id of changed) localStorage.setItem(prefix + id, JSON.stringify(places.get(id)));
  changed.clear();
}
export function forgetPlace(id: string) {
  if (!pageSystem.command) return;
  changed.delete(id);
  places.delete(id);
  localStorage.removeItem(prefix + id);
}
export function rememberSideDraft(key: string) {
  const [, id, number] = key.split(":");
  return id && placeOf(id).side?.tabs.some(t => !t.id && !t.code && !t.changes && t.key === Number(number));
}
if (typeof window !== "undefined" && pageSystem.command) {
  beforeQuit(async () => writePlaces());
  window.addEventListener("pagehide", writePlaces);
  document.addEventListener("visibilitychange", () => { if (document.hidden) writePlaces(); });
}
