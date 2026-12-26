// What a turn found and what it left, so that it can be looked at and taken back. A folder in a Git repository keeps both
// as tree objects there; any other folder gets a store of the same kind in Rymoux's data folder, so nothing is added to
// the folder itself. Only the newest turns are held; what they alone needed goes with them.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { system } from "../system/index.js";
import { putBack, repositoryRoot, snapshotTree } from "../git/changes.js";
import type { Message } from "./types.js";
import { walk } from "./workspace.js";

/** `gitDir`: the store of a folder that is not in a repository. */
export interface VersionStore { root: string; gitDir?: string }
export const keptTurns = 20;
const fileLimit = 20_000, sizeLimit = 8 * 1024 * 1024;
const refs = "refs/rymoux-turns/";

function git(store: VersionStore, args: string[], input?: string) {
  const env = { ...process.env, LC_ALL: "C", ...(store.gitDir && { GIT_DIR: store.gitDir, GIT_WORK_TREE: store.root }) };
  return new Promise<string>((resolve, reject) => {
    const child = execFile("git", [...system.git, "--literal-pathspecs", ...args], { cwd: store.root, shell: false, env, maxBuffer: 256 * 1024 * 1024 },
      (error, stdout) => error ? reject(error) : resolve(stdout));
    // Git may end before it reads its input; its exit status says what went wrong, not the broken pipe.
    child.stdin?.on("error", () => {});
    child.stdin?.end(input ?? "");
  });
}
// The store of a folder has one index: its snapshots wait for each other.
const queues = new Map<string, Promise<unknown>>();
function inTurn<T>(store: VersionStore, action: () => Promise<T>) {
  const name = store.gitDir ?? store.root;
  const next = (queues.get(name) ?? Promise.resolve()).then(action);
  queues.set(name, next.catch(() => {}));
  return next;
}

export async function versionStore(cwd: string, data: string): Promise<VersionStore> {
  const repository = await repositoryRoot(cwd);
  return repository ? { root: repository } : folderStore(cwd, data);
}
/** Rymoux's own store for a folder outside any repository. */
export async function folderStore(cwd: string, data: string): Promise<VersionStore> {
  const root = await realpath(cwd);
  return { root, gitDir: join(await realpath(data), "versions", createHash("sha256").update(root).digest("hex").slice(0, 16) + ".git") };
}

/** The folder as it is now. Undefined for a folder too large to keep, the home folder, or one that holds Rymoux's own data
 * (the store would keep copies of itself). Omitted files are not evidence of a deletion. */
export async function snapshot(store: VersionStore, omitted?: Set<string>): Promise<string | undefined> {
  if (!store.gitDir) {
    if (system.turnReview && omitted) {
      // Git excludes ignored, untracked files from the tree. Keep whole ignored directories
      // as one entry, without visiting their contents. Tracked files still belong to the tree.
      const ignored = await git(store, ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"]);
      for (const path of ignored.split("\0")) if (path) omitted.add(system.key(path.replace(/\/$/, "")));
    }
    return snapshotTree(store.root);
  }
  if (system.key(store.root) === system.key(homedir()) || system.key(store.gitDir).startsWith(system.key(store.root + sep))) return undefined;
  return inTurn(store, async () => {
    const paths: string[] = [];
    let count = 0;
    const skip = (path: string) => omitted?.add(system.key(path));
    if (!await walk(store.root, async (path, size) => {
      if (size <= sizeLimit) paths.push(path); else skip(path);
      return ++count <= fileLimit;
    }, skip)) return undefined;
    if (!existsSync(store.gitDir!)) {
      await mkdir(join(store.gitDir!, ".."), { recursive: true, mode: 0o700 });
      await git(store, ["init", "-q", "--template="]);
      // Byte for byte: no line-end conversion, whatever a .gitattributes in the folder says.
      await mkdir(join(store.gitDir!, "info"), { recursive: true });
      await writeFile(join(store.gitDir!, "info", "attributes"), "* -text -filter -ident\n");
    }
    const here = new Set(paths);
    const gone = (await git(store, ["ls-files", "-z"])).split("\0").filter((path) => path && !here.has(path));
    if (gone.length) await git(store, ["update-index", "--force-remove", "-z", "--stdin"], gone.join("\0") + "\0");
    if (paths.length) await git(store, ["update-index", "--add", "--remove", "-z", "--stdin"], paths.join("\0") + "\0");
    return (await git(store, ["write-tree"])).trim();
  });
}

/** Holds a turn's two versions; those of older turns are let go. */
export function keep(store: VersionStore, id: string, before: string, after: string) {
  return inTurn(store, async () => {
    const name = refs + new Date().toISOString().replace(/\D/g, "") + "-" + id.slice(0, 8);
    await git(store, ["update-ref", name + "/before", before]);
    await git(store, ["update-ref", name + "/after", after]);
    await letGo(store, keptTurns);
  });
}
async function letGo(store: VersionStore, count: number) {
  const names = (await git(store, ["for-each-ref", "--sort=-refname", "--format=%(refname)", refs])).split("\n").filter(Boolean);
  const turns = [...new Set(names.map((name) => name.slice(0, name.lastIndexOf("/"))))];
  const old = new Set(turns.slice(count));
  const dropped = names.filter((name) => old.has(name.slice(0, name.lastIndexOf("/"))));
  if (!dropped.length) return;
  await git(store, ["update-ref", "--stdin"], dropped.map((name) => "delete " + name + "\n").join(""));
  // In the user's own repository Git clears loose objects by itself; this store is Rymoux's to clear.
  if (store.gitDir) await git(store, ["prune", "--expire=now"]);
}
/** Keeps only the latest turn. */
export async function forgetOlder(store: VersionStore) {
  if (!store.gitDir || existsSync(store.gitDir)) await inTurn(store, () => letGo(store, 1));
}

async function compare(store: VersionStore, from: string, to: string, additionsAndDeletions = false) {
  const fields = (await git(store, ["diff", "--no-renames", "--name-only", "-z", ...(additionsAndDeletions ? ["--diff-filter=AD"] : []), from, to, "--"])).split("\0");
  return new Set(fields.filter(Boolean));
}
/** A directory we couldn't enumerate also makes each file under it unknown. */
function missingVersion(omitted: Set<string>, path: string) {
  let part = system.key(path);
  while (part) {
    if (omitted.has(part)) return true;
    part = part.slice(0, Math.max(0, part.lastIndexOf("/")));
  }
  return omitted.has("");
}

type Changes = NonNullable<Message["changes"]>;
export interface ConcurrentEdits { cwd: string; edited: Set<string>; readonly unscoped: boolean }
const inside = (path: string, folder: string) => system.key(path).startsWith(system.key(folder).replace(/\/+$/, "") + "/");
export const overlapping = (a: string, b: string) => system.key(a) === system.key(b) || inside(a, b) || inside(b, a);

/** Keep the full diff for review. Only a completed edit attributable to this turn alone is selected
 * by default in a shared directory. Keep no names of unrelated files skipped by the two scans. */
export async function turnChanges(store: VersionStore, before: string, after: string, omitted: Set<string>,
  { cwd, peers = [], edited = [], handEdits }: { cwd: string; peers?: ConcurrentEdits[]; edited?: string[]; handEdits?: Set<string> }): Promise<Changes> {
  const changes: Changes = { before, after, ...(store.gitDir && { outside: true }) };
  if (!system.turnReview) return changes;
  if (store.gitDir) changes.unavailable = [];
  if (before === after || (!omitted.size && !peers.length && !handEdits?.size)) return changes;
  const paths = [...await compare(store, before, after)];
  const unavailable = paths.filter((path) => missingVersion(omitted, path));
  if (unavailable.length) changes.unavailable = unavailable;
  if (!peers.length && !handEdits?.size) return changes;
  const mine = new Set(edited.map((path) => system.key(join(cwd, path))));
  const others = new Set(peers.flatMap((peer) => [...peer.edited].map((path) => system.key(join(peer.cwd, path)))));
  const uncertain = paths.filter((path) => {
    const file = join(store.root, path);
    const key = system.key(file);
    return handEdits?.has(key) || peers.some((peer) => inside(file, peer.cwd) && (peer.unscoped || !mine.has(key) || others.has(key)));
  });
  if (uncertain.length) changes.uncertain = uncertain;
  return changes;
}

export class VersionsGone extends Error {}
/** What going from version `from` to `to` would touch; `later`: files changed again since `from`. */
export async function plan(store: VersionStore, from: string, to: string, changes: Changes, cwd = store.root, undonePaths?: string[]) {
  for (const tree of [from, to]) await git(store, ["cat-file", "-e", tree + "^{tree}"]).catch(() => { throw new VersionsGone(`这一轮的旧版本已经清理（只留最近 ${keptTurns} 轮）`); });
  const omitted = new Set<string>();
  const now = await snapshot(store, system.turnReview ? omitted : undefined);
  if (!now) throw new VersionsGone("这个文件夹太大，没有保存旧版本");
  const [turn, since, left] = await Promise.all([compare(store, from, to), compare(store, from, now), compare(store, now, to)]);
  // Older folder snapshots cannot distinguish a missing file from one over the limit. Both
  // versions of an ordinary modification are still available, so it remains reversible.
  const unavailable = system.turnReview && store.gitDir && !changes.unavailable
    ? await compare(store, from, to, true) : new Set(system.turnReview ? changes.unavailable : []);
  // Undoing .gitignore can reveal unrelated files in the next tree. Redo only what we actually undid.
  const selected = system.turnReview && undonePaths && new Set(undonePaths);
  const paths: string[] = [], blocked: string[] = [];
  for (const path of turn) {
    if (selected && !selected.has(path)) continue;
    if (unavailable.has(path) || (omitted.size && missingVersion(omitted, path))) blocked.push(path);
    else if (left.has(path)) paths.push(path);
  }
  const uncertain = new Set(system.turnReview ? changes.uncertain : []);
  // A Git snapshot covers the entire repository, even for old turns run in a subfolder.
  return { now, paths, later: paths.filter((path) => since.has(path)), blocked,
    uncertain: paths.filter((path) => uncertain.has(path) || (system.turnReview && !inside(join(store.root, path), cwd))) };
}
/** Puts `paths` as they are in `to`. Returns the version it leaves. */
export async function switchTo(store: VersionStore, to: string, paths: string[], expected?: string) {
  const listed = new Set((await git(store, ["ls-tree", "-r", "--name-only", "-z", to])).split("\0"));
  // Reading the edits can take time. Don't replace a newer file, even when the tree
  // still looks identical because the new file exceeds the copy limit.
  if (system.turnReview && expected) {
    const omitted = new Set<string>();
    if (await snapshot(store, omitted) !== expected || paths.some((path) => missingVersion(omitted, path))) {
      throw new VersionsGone("文件在确认后发生变化，请重新查看改动");
    }
  }
  const present = paths.filter((path) => listed.has(path));
  const restore = (files: string[]) => git(store, ["restore", "--source=" + to, "--worktree", "--pathspec-from-file=-", "--pathspec-file-nul"], files.join("\0") + "\0");
  // Rymoux's own store never converts anything.
  if (present.length) await (store.gitDir ? restore(present) : putBack(store.root, to, present, restore));
  for (const path of paths) if (!listed.has(path)) await rm(join(store.root, path), { force: true });
  return (await snapshot(store))!;
}
/** The text of a file in a version ("" when it is not there), or undefined when it is not text. */
export async function textIn(store: VersionStore, tree: string, path: string) {
  const text = await git(store, ["cat-file", "blob", tree + ":" + path]).catch(() => "");
  return text.includes("\0") || text.includes("\ufffd") ? undefined : text;
}
export const currentText = (store: VersionStore, path: string) => readFile(join(store.root, path), "utf8").catch(() => "");
