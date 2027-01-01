// What a turn found and what it left, so that it can be looked at and taken back. A folder in a Git repository keeps both
// as tree objects there; any other folder gets a store of the same kind in Rymoux's data folder, so nothing is added to
// the folder itself. Only the newest turns are held; what they alone needed goes with them.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { repositoryRoot, snapshotTree } from "../git/changes.js";
import { walk } from "./workspace.js";

/** `gitDir`: the store of a folder that is not in a repository. */
export interface VersionStore { root: string; gitDir?: string }
export const keptTurns = 20;
const fileLimit = 20_000, sizeLimit = 8 * 1024 * 1024;
const refs = "refs/rymoux-turns/";

function git(store: VersionStore, args: string[], input?: string, index?: string) {
  const env = { ...process.env, LC_ALL: "C", ...(store.gitDir && { GIT_DIR: store.gitDir, GIT_WORK_TREE: store.root }), ...(index && { GIT_INDEX_FILE: index }) };
  return new Promise<string>((resolve, reject) => {
    const child = execFile("git", ["--literal-pathspecs", ...args], { cwd: store.root, shell: false, env, maxBuffer: 256 * 1024 * 1024 },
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
 * (the store would keep copies of itself). Files over 8 MB are left out. */
export async function snapshot(store: VersionStore): Promise<string | undefined> {
  if (!store.gitDir) return snapshotTree(store.root);
  if (store.root === homedir() || store.gitDir.startsWith(store.root + "/")) return undefined;
  return inTurn(store, async () => {
    const paths: string[] = [];
    let count = 0;
    if (!await walk(store.root, async (path, size) => { if (size <= sizeLimit) paths.push(path); return ++count <= fileLimit; })) return undefined;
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

async function compare(store: VersionStore, from: string, to: string) {
  const fields = (await git(store, ["diff", "--no-renames", "--name-only", "-z", from, to, "--"])).split("\0");
  return new Set(fields.filter(Boolean));
}
/** A turn's `after` with only its own work in it, when others changed the folder meanwhile: their files are as in `before`.
 * `mine`: whether a file of the working folder `cwd`, by its path there and the time it was written, is the turn's. */
export async function onlyMine(store: VersionStore, before: string, after: string, cwd: string, mine: (path: string, at?: number) => boolean) {
  const others: string[] = [];
  for (const path of await compare(store, before, after)) {
    const file = join(store.root, path), at = (await stat(file).catch(() => undefined))?.mtimeMs;
    if (!mine(relative(cwd, file), at)) others.push(path);
  }
  if (!others.length) return after;
  const folder = await mkdtemp(join(tmpdir(), "rymoux-mine-")), index = join(folder, "index");
  try {
    await git(store, ["read-tree", after], undefined, index);
    const was = (await git(store, ["ls-tree", "-r", "-z", before, "--", ...others])).split("\0").filter(Boolean);
    const there = new Set(was.map((line) => line.slice(line.indexOf("\t") + 1)));
    const lines = [...others.filter((path) => !there.has(path)).map((path) => "0 " + "0".repeat(before.length) + "\t" + path), ...was.map((line) => line.replace(/^(\d+) \w+ (\w+)\t/, "$1 $2\t"))];
    await git(store, ["update-index", "-z", "--index-info"], lines.join("\0") + "\0", index);
    return (await git(store, ["write-tree"], undefined, index)).trim();
  } finally { await rm(folder, { recursive: true, force: true }); }
}
export class VersionsGone extends Error {}
/** What going from version `from` to `to` would touch; `later`: files changed again since `from`. */
export async function plan(store: VersionStore, from: string, to: string) {
  for (const tree of [from, to]) await git(store, ["cat-file", "-e", tree + "^{tree}"]).catch(() => { throw new VersionsGone(`这一轮的旧版本已经清理（只留最近 ${keptTurns} 轮）`); });
  const now = await snapshot(store);
  if (!now) throw new VersionsGone("这个文件夹太大，没有保存旧版本");
  const [turn, since, left] = await Promise.all([compare(store, from, to), compare(store, from, now), compare(store, now, to)]);
  const paths = [...turn].filter((path) => left.has(path));
  return { now, paths, later: paths.filter((path) => since.has(path)) };
}
/** Puts `paths` as they are in `to`. Returns the version it leaves. */
export async function switchTo(store: VersionStore, to: string, paths: string[]) {
  const listed = new Set((await git(store, ["ls-tree", "-r", "--name-only", "-z", to])).split("\0"));
  const present = paths.filter((path) => listed.has(path));
  if (present.length) await git(store, ["restore", "--source=" + to, "--worktree", "--pathspec-from-file=-", "--pathspec-file-nul"], present.join("\0") + "\0");
  for (const path of paths) if (!listed.has(path)) await rm(join(store.root, path), { force: true });
  return (await snapshot(store))!;
}
/** The text of a file in a version ("" when it is not there), or undefined when it is not text. */
export async function textIn(store: VersionStore, tree: string, path: string) {
  const text = await git(store, ["cat-file", "blob", tree + ":" + path]).catch(() => "");
  return text.includes("\0") || text.includes("\ufffd") ? undefined : text;
}
export const currentText = (store: VersionStore, path: string) => readFile(join(store.root, path), "utf8").catch(() => "");
