// Hand edits and results belong to a conversation and its side tabs. Keep a single index per
// folder so a result overwritten by another session cannot be cleaned up by its former owner. Also stores the
// user's command for running a file. One small JSON file per folder, in Rymoux's data folder.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import { codeFile } from "./codeFiles.js";
import { atomicJson, readJson } from "./store.js";
import { system } from "../system/index.js";
import type { SessionMeta, UserEdit } from "./types.js";

export const editorOwner = (meta: SessionMeta) => system.turnReview ? meta.parentId ?? meta.id : undefined;

/** One stretch of hand edits of one file. While it is open both texts are kept; once a conversation has heard of it, the patch. */
interface Entry { owner?: string; seq: number; path: string; undo?: boolean; before?: string; after?: string; patch?: string }
/** A file an agent or a run made (never one the user put there). `script`: the file whose run made it. */
interface Result { owner?: string; at: number; script?: string; kept?: boolean }
interface Undone { from: string; to: string; paths?: string[] }
/** `latest`: when results were last made; `codeAt`: when code last changed; `undone`: turns taken back, with what brings them forward again. */
interface FolderState {
  folder: string; seq: number; edits: Entry[]; results?: Record<string, Result>; latest?: number; codeAt?: number;
  sessions?: Record<string, { latest?: number; codeAt?: number }>;
  commands?: Record<string, string>; undone?: Record<string, Undone>;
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
    const output = await promisify(execFile)("git", [...system.git, ...system.gitExact, "diff", "--no-index", "--no-color", "--no-ext-diff", "-U2", "a", "b"], { cwd: folder, shell: false, maxBuffer: 64 * 1024 * 1024 })
      .then(({ stdout }) => stdout, (error: { code?: number | string; stdout?: string }) => {
        // Without Git, tell the agent to reread this file just as for an overlong diff.
        if (system.turnReview && error.code === "ENOENT") return "";
        if (error.code !== 1) throw error;
        return error.stdout ?? "";
      });
    return output.slice(Math.max(0, output.indexOf("@@")));
  } finally { await rm(folder, { recursive: true, force: true }); }
}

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
  edited(folder: string, path: string, before: string, after: string, undo?: boolean, owner?: string) {
    if (before === after) return Promise.resolve();
    return this.change(folder, (state) => {
      const last = state.edits.findLast((entry) => entry.path === path);
      if (last?.after === before && last.undo === undo && last.owner === owner) {
        last.after = after;
        if (last.before === after) state.edits = state.edits.filter((entry) => entry !== last);
      } else state.edits.push({ owner, seq: ++state.seq, path, before, after, ...(undo && { undo }) });
      state.edits = state.edits.slice(-keptEdits);
      if (codeFile.test(path)) this.times(state, owner).codeAt = Date.now();
      if (state.results?.[path]) state.results[path].kept = true;
    });
  }

  /** What a conversation that has heard everything up to `since` does not know yet. A new one (`undefined`) reads the files as they are. */
  news(folder: string, since: number | undefined, owner?: string): Promise<{ seq: number; edits: UserEdit[] }> {
    return this.change(folder, async (state) => {
      const edits: UserEdit[] = [];
      for (const entry of state.edits) {
        if (entry.owner !== owner) continue;
        if (entry.before !== undefined && entry.after !== undefined) {
          const patch = await textPatch(entry.before, entry.after);
          entry.patch = patch.length > patchLimit ? "" : patch;
          delete entry.before; delete entry.after;
        }
        if (since !== undefined && entry.seq > since) edits.push({ path: entry.path, patch: entry.patch!, ...(entry.undo && { undo: true }) });
      }
      return { seq: state.seq, edits };
    });
  }
  private async read(folder: string): Promise<FolderState> {
    await this.chain;
    return await readJson<FolderState>(this.file(folder)) ?? { folder, seq: 0, edits: [] };
  }

  private times(state: FolderState, owner?: string) {
    return owner ? ((state.sessions ??= {})[owner] ??= {}) : state;
  }

  // ---- results
  /** `made`: result files a turn or a run wrote; only `created` ones, and those already known, are its to clean up. */
  made(folder: string, made: string[], created: (path: string) => boolean, how: { script?: string; code?: boolean; owner?: string } = {}) {
    if (!made.length && !how.code) return Promise.resolve();
    return this.change(folder, (state) => {
      const times = this.times(state, how.owner);
      const at = Math.max(Date.now(), (times.latest ?? 0) + 1), results = state.results ??= {};
      const mine = made.filter((path) => results[path] || created(path));
      for (const path of mine) results[path] = { owner: how.owner, at, script: how.script, ...(results[path]?.kept && { kept: true }) };
      if (mine.length) times.latest = at;
      else if (how.code) times.codeAt = at;
    });
  }
  async results(folder: string, owner?: string): Promise<FolderResults> {
    const state = await this.read(folder);
    const { latest, codeAt = 0 } = this.times(state, owner);
    const here = Object.entries(state.results ?? {}).filter(([path, item]) => item.owner === owner && existsSync(join(folder, path)));
    const newest = (script?: string) => Math.max(...here.filter(([, item]) => item.script === script).map(([, { at }]) => at));
    return { files: here.filter(([, { at }]) => at === latest).map(([path]) => path), at: latest, stale: latest !== undefined && codeAt > latest,
      old: here.filter(([, { at, kept }]) => at !== latest && !kept).map(([path, { at, script }]) => ({ path, at, replaced: script !== undefined && at < newest(script) })).sort((a, b) => b.at - a.at) };
  }
  /** The user settled on the present results: the old ones left are to stay. */
  settled(folder: string, removed: string[], owner: string | undefined, trash: () => Promise<void>) {
    return this.change(folder, async (state) => {
      const { latest } = this.times(state, owner);
      if (removed.some(path => {
        const item = state.results?.[path];
        return !item || item.kept || item.owner !== owner || item.at === latest;
      })) return false;
      await trash();
      for (const path of removed) delete state.results?.[path];
      for (const item of Object.values(state.results ?? {})) if (item.owner === owner && item.at !== latest) item.kept = true;
      return true;
    });
  }

  // ---- running
  async command(folder: string, path: string) { return (await this.read(folder)).commands?.[path]; }
  setCommand(folder: string, path: string, command: string) { return this.change(folder, (state) => { (state.commands ??= {})[path] = command; }); }

  // ---- turns taken back
  async undone(folder: string) { return (await this.read(folder)).undone ?? {}; }
  setUndone(folder: string, message: string, change?: Undone) {
    return this.change(folder, (state) => {
      const { [message]: _was, ...rest } = state.undone ?? {};
      state.undone = Object.fromEntries(Object.entries({ ...rest, ...(change && { [message]: change }) }).slice(-20));
    });
  }
}
