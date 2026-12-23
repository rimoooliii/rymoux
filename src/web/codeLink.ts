// The rest of the page reaches the code column through here, without loading the editor until a file is opened.
import { say } from "../i18n/index.js";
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
  flush: async (): Promise<void> => {},
};
export const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const codeRefLabel = ({ path, from, to }: CodeRef) => say("{fileName} 第 {value} 行", { fileName: fileName(path), value: from === to ? from : from + "–" + to });
/** "src/a.py:12", "src/a.py:12-20" or "src/a.py#L12": the file and the line. */
export function codeLocation(text: string): { path: string; line?: number } {
  const match = /^(.+?)(?::(\d+)(?:[-:–]\d+)?|#L(\d+)(?:-L?\d+)?)$/.exec(text);
  return match ? { path: match[1], line: Number(match[2] ?? match[3]) } : { path: text };
}
