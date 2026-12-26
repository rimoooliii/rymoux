// The rest of the page reaches the code column through here, without loading the editor until a file is opened.
import { say } from "../i18n/index.js";
import { pageSystem } from "../system/page.js";
import { beforeQuit } from "./desktop.js";
import { writePlaces } from "./places.js";
/** Lines of a file quoted from the code column. */
export interface CodeRef { path: string; from: number; to: number }
/** How a file is opened: by default in the code column when that can show it. `app`: with that program; `system`: with its usual one. */
export interface OpenHow { reveal?: boolean; line?: number; system?: boolean; app?: string }
export type OpenFile = (path?: string, how?: OpenHow) => void;
/** What the code column shows, for a side conversation: the open files, what is on screen of the active one, and the last run. */
export interface CodeView {
  files: string[]; active?: string; from?: number; to?: number; selection?: { from: number; to: number };
  run?: { command: string; state: string; exit?: number | null; out: string };
}
export const codeColumn = {
  /** Fills in what is on screen of `active`. */
  view: (_session: string, files: string[], active?: string): CodeView => ({ files, active }),
  /** Saves what was typed and not saved yet: before a message is sent, so that the agent reads the current files. */
  flush: async (_session?: string, _cwd?: string): Promise<void> => {},
  beforeChange: async (_sessions: string[]) => {},
  afterChange: (_sessions: string[], _changed: boolean) => {},
};
const moving = new Set<string>();
export const changingFolder = (id: string) => moving.has(id);
export function resetCodeFolders(ids: string[]) {
  codeColumn.afterChange(ids, true);
  window.dispatchEvent(new CustomEvent("rymoux:folders", { detail: ids }));
}
/** Finish edits in the original folder. A refused move must leave the tabs and their undo history intact. */
export async function changeCodeFolders<T>(ids: string[], change: () => Promise<T>): Promise<T> {
  if (!pageSystem.command) return change();
  if (ids.some(changingFolder)) throw new Error(say("工作目录正在更换，请稍后再试"));
  for (const id of ids) moving.add(id);
  const pending = applyFolderChange(ids, change);
  // Quitting stops the local service too. Wait through the move and the removal of old file tabs.
  const off = beforeQuit(async signal => {
    await pending;
    if (!signal.aborted) writePlaces();
  });
  try { return await pending; } finally { off(); }
}
async function applyFolderChange<T>(ids: string[], change: () => Promise<T>): Promise<T> {
  let changed = false;
  try {
    await codeColumn.beforeChange(ids);
    const result = await change();
    changed = true;
    return result;
  } finally {
    for (const id of ids) moving.delete(id);
    if (changed) resetCodeFolders(ids); else codeColumn.afterChange(ids, false);
  }
}
export const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const codeRefLabel = ({ path, from, to }: CodeRef) => say("{fileName} 第 {value} 行", { fileName: fileName(path), value: from === to ? from : from + "–" + to });
/** "src/a.py:12", "src/a.py:12-20" or "src/a.py#L12": the file and the line. */
export function codeLocation(text: string): { path: string; line?: number } {
  const match = /^(.+?)(?::(\d+)(?:[-:–]\d+)?|#L(\d+)(?:-L?\d+)?)$/.exec(text);
  return match ? { path: match[1], line: Number(match[2] ?? match[3]) } : { path: text };
}
