// How each conversation was left: where it was being read, which files and asides were open beside it, and the place in
// each file. Opening the conversation again, also after a restart, finds it like that. One entry of localStorage per
// conversation, with ids, paths and numbers only, never any content.

/** A side tab holds a side conversation, or the changes view (whole session, or one turn when `message` is set). */
export type SideTab = { key: number; id?: string; changes?: { message?: string }; code?: boolean };
/** The message at the top edge, and how far from it. Absent: following the latest reply. */
export interface Reading { id: string; offset: number }
/** The point of a page (0 to 1) in the middle of the view. `scale`: unless the page is fitted to the column. */
export interface Spot { sheet: number; x: number; y: number; scale?: number }
/** In a file. `top`, `cursor`: of its text; `preview`: of its rendering (both in pixels); `spot`: of a PDF or a picture. */
export interface FilePlace { top?: number; cursor?: number; preview?: number; spot?: Spot; /** Shown the other way: its source, or a page as it looks. */ switched?: boolean }
export interface Place {
  reading?: Reading;
  code?: { files: string[]; active?: string; open: boolean; folded?: boolean };
  side?: { tabs: SideTab[]; active: number; open: boolean };
  files?: Record<string, FilePlace>;
}

const prefix = "rymoux.place.";
const places = new Map<string, Place>(), changed = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;

export function placeOf(id: string): Place {
  let place = places.get(id);
  if (!place) places.set(id, place = JSON.parse(localStorage.getItem(prefix + id) ?? "{}") as Place);
  return place;
}
/** Remembers `part`; written a moment later, since scrolling changes it many times a second. */
export function keepPlace(id: string, part: Partial<Place>) {
  places.set(id, { ...placeOf(id), ...part });
  changed.add(id);
  timer ??= setTimeout(writePlaces, 250);
}
export function writePlaces() {
  clearTimeout(timer);
  timer = undefined;
  for (const id of changed) localStorage.setItem(prefix + id, JSON.stringify(places.get(id)));
  changed.clear();
}
export const filePlace = (id: string, path: string): FilePlace => placeOf(id).files?.[path] ?? {};
export const keepFilePlace = (id: string, path: string, part: Partial<FilePlace>) => keepPlace(id, { files: { ...placeOf(id).files, [path]: { ...filePlace(id, path), ...part } } });
/** A file that was closed opens at its beginning. */
export function forgetFile(id: string, path: string) {
  const { [path]: _gone, ...files } = placeOf(id).files ?? {};
  keepPlace(id, { files });
}

const stored = () => Object.keys(localStorage).flatMap((key) => key.startsWith(prefix) ? [key.slice(prefix.length)] : []);
/** The side tabs kept from before the start: new ones are numbered on from them. */
export const storedTabs = () => stored().flatMap((parent) => (placeOf(parent).side?.tabs ?? []).map(({ key }) => ({ parent, key })));
/** Conversations that are gone take their entries along. */
export function prunePlaces(live: Set<string>) {
  for (const id of stored()) {
    if (!live.has(id)) { places.delete(id); changed.delete(id); localStorage.removeItem(prefix + id); continue; }
    const side = placeOf(id).side, tabs = side?.tabs.filter((tab) => !tab.id || live.has(tab.id));
    if (side && tabs && tabs.length < side.tabs.length) keepPlace(id, { side: tabs.length ? { ...side, tabs, active: tabs.some(({ key }) => key === side.active) ? side.active : tabs[0].key } : undefined });
  }
}
