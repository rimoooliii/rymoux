// What Rymoux remembers about a working folder: the changes the user made by hand in the code column, for the agent of the
// conversation they were made in; which result files its agents and runs made there, and when; and the user's command for
// running a file. One small JSON file per folder, in Rymoux's data folder. Several conversations may work in one folder:
// `by` is the main conversation an entry belongs to, and the others neither hear of it nor show it.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import { codeFile } from "./codeFiles.js";
import { atomicJson, readJson } from "./store.js";
import type { UserEdit } from "./types.js";

/** One stretch of hand edits of one file. While it is open both texts are kept; once a conversation has heard of it, the patch. */
interface Entry { seq: number; by?: string; path: string; undo?: boolean; created?: boolean; before?: string; after?: string; patch?: string }
/** A file an agent or a run made (never one the user put there). `script`: the file whose run made it. */
interface Result { at: number; by?: string; script?: string; kept?: boolean }
/** `coded`: when a conversation last changed code; `undone`: turns taken back, with what brings them forward again. */
interface FolderState {
  folder: string; seq: number; edits: Entry[]; results?: Record<string, Result>; coded?: Record<string, number>;
  commands?: Record<string, string>; undone?: Record<string, { from: string; to: string }>;
}
/** `replaced`: a later run of the same script did not make this file again. */
export interface FolderResults { files: string[]; at?: number; stale: boolean; old: { path: string; at: number; replaced: boolean }[] }

const patchLimit = 6000, keptEdits = 100;

/** The hunks of a unified diff between two texts. */
export async function textPatch(before: string, after: string) {
  const folder = await mkdtemp(join(tmpdir(), "rymoux-edit-"));
  try {
    await writeFile(join(folder, "a"), before);
    await writeFile(join(folder, "b"), after);
    const output = await promisify(execFile)("git", ["diff", "--no-index", "--no-color", "--no-ext-diff", "-U2", "a", "b"], { cwd: folder, shell: false, maxBuffer: 64 * 1024 * 1024 })
      .then(({ stdout }) => stdout, (error: { code?: number; stdout?: string }) => { if (error.code !== 1) throw error; return error.stdout ?? ""; });
    return output.slice(Math.max(0, output.indexOf("@@")));
  } finally { await rm(folder, { recursive: true, force: true }); }
}

const newestOf = (items: Result[]) => items.length ? Math.max(...items.map(({ at }) => at)) : undefined;

export class Folders {
  private chain: Promise<unknown> = Promise.resolve();
  constructor(private root: string) {}
  private file(folder: string) { return join(this.root, "folders", createHash("sha256").update(folder).digest("hex").slice(0, 16) + ".json"); }
  private async change<T>(folder: string, action: (state: FolderState) => T | Promise<T>): Promise<T> {
    const next = this.chain.then(async () => {
      const state = await readJson<FolderState>(this.file(folder)) ?? { folder, seq: 0, edits: [] };
      const result = await action(state);
      await mkdir(join(this.root, "folders"), { recursive: true, mode: 0o700 });
      await atomicJson(this.file(folder), state);
      return result;
    });
    this.chain = next.catch(() => {});
    return next;
  }

  /** The user saved `path` (or, with `undo`, took an agent's change of it back). */
  edited(folder: string, by: string, path: string, before: string, after: string, undo?: boolean) {
    if (before === after) return Promise.resolve();
    return this.change(folder, (state) => {
      const last = state.edits.findLast((entry) => entry.path === path && entry.by === by);
      if (last?.after === before && last.undo === undo) {
        last.after = after;
        if (last.before === after && !last.created) state.edits = state.edits.filter((entry) => entry !== last);
      } else state.edits.push({ seq: ++state.seq, by, path, before, after, ...(undo && { undo }) });
      state.edits = state.edits.slice(-keptEdits);
      if (codeFile.test(path)) (state.coded ??= {})[by] = Date.now();
    });
  }

  /** The user made a new file; what is typed into it next joins this. */
  created(folder: string, by: string, path: string) {
    return this.change(folder, (state) => { state.edits = [...state.edits, { seq: ++state.seq, by, path, before: "", after: "", created: true }].slice(-keptEdits); });
  }

  /** The edits made in a conversation that its agent, who has heard everything up to `since`, does not know yet. A new one
   * (`undefined`) reads the files as they are. */
  news(folder: string, by: string, since: number | undefined): Promise<{ seq: number; edits: UserEdit[] }> {
    return this.change(folder, async (state) => {
      const edits: UserEdit[] = [];
      for (const entry of state.edits) {
        if (entry.before !== undefined && entry.after !== undefined) {
          const patch = await textPatch(entry.before, entry.after);
          entry.patch = patch.length > patchLimit ? "" : patch;
          delete entry.before; delete entry.after;
        }
        if (entry.by === by && since !== undefined && entry.seq > since) edits.push({ path: entry.path, patch: entry.patch!, ...(entry.undo && { undo: true }), ...(entry.created && { created: true }) });
      }
      return { seq: state.seq, edits };
    });
  }
  /** Where a conversation that comes to work here starts from: it hears of what is edited from now on. */
  async seq(folder: string) { return (await this.news(folder, "", undefined)).seq; }
  private async read(folder: string): Promise<FolderState> {
    await this.chain;
    return await readJson<FolderState>(this.file(folder)) ?? { folder, seq: 0, edits: [] };
  }

  // ---- results
  /** `made`: result files a turn or a run wrote; only `created` ones, and those already known, are its to clean up. */
  made(folder: string, by: string, made: string[], created: (path: string) => boolean, how: { script?: string; code?: boolean } = {}) {
    if (!made.length && !how.code) return Promise.resolve();
    return this.change(folder, (state) => {
      const at = Date.now(), results = state.results ??= {};
      const mine = made.filter((path) => results[path] || created(path));
      for (const path of mine) results[path] = { at, by, script: how.script, ...(results[path]?.kept && { kept: true }) };
      if (!mine.length && how.code) (state.coded ??= {})[by] = at;
    });
  }
  /** Those of the conversation that asks. */
  async results(folder: string, by: string): Promise<FolderResults> {
    const { results = {}, coded } = await this.read(folder), codeAt = coded?.[by] ?? 0;
    const all = Object.entries(results).filter(([, item]) => item.by === by), latest = newestOf(all.map(([, item]) => item));
    const here = all.filter(([path]) => existsSync(join(folder, path)));
    const newest = (script?: string) => Math.max(...here.filter(([, item]) => item.script === script).map(([, { at }]) => at));
    return { files: here.filter(([, { at }]) => at === latest).map(([path]) => path), at: latest, stale: latest !== undefined && codeAt > latest,
      old: here.filter(([, { at, kept }]) => at !== latest && !kept).map(([path, { at, script }]) => ({ path, at, replaced: script !== undefined && at < newest(script) })).sort((a, b) => b.at - a.at) };
  }
  /** The user settled on the present results: the old ones left are to stay. */
  settled(folder: string, by: string, removed: string[]) {
    return this.change(folder, (state) => {
      for (const path of removed) delete state.results?.[path];
      const items = Object.values(state.results ?? {}).filter((item) => item.by === by), latest = newestOf(items);
      for (const item of items) if (item.at !== latest) item.kept = true;
    });
  }

  // ---- running
  async command(folder: string, path: string) { return (await this.read(folder)).commands?.[path]; }
  setCommand(folder: string, path: string, command: string) { return this.change(folder, (state) => { (state.commands ??= {})[path] = command; }); }

  // ---- turns taken back
  async undone(folder: string) { return (await this.read(folder)).undone ?? {}; }
  setUndone(folder: string, message: string, change?: { from: string; to: string }) {
    return this.change(folder, (state) => {
      const { [message]: _was, ...rest } = state.undone ?? {};
      state.undone = Object.fromEntries(Object.entries({ ...rest, ...(change && { [message]: change }) }).slice(-20));
    });
  }
}
