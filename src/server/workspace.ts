// What a worker found and left in its folder: snapshots before it starts, the paths that changed since, restoring
// paths it had no right to change, and its diff with a reverse patch. Git folders use tree objects (untracked files
// included, ignored ones not); other folders keep content-addressed copies under Rymoux's data folder.
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { promisify } from "node:util";
import { putBack, repositoryRoot, snapshotTree } from "../git/changes.js";
import { system } from "../system/index.js";

const run = promisify(execFile);

async function git(cwd: string, args: string[], options: { index?: string; ok?: number[]; env?: Record<string, string> } = {}) {
  const env = { ...process.env, LC_ALL: "C", ...(options.index && { GIT_INDEX_FILE: options.index }), ...options.env };
  try {
    return (await run("git", [...system.git, "--no-optional-locks", "--literal-pathspecs", ...args], { cwd, shell: false, env, maxBuffer: 256 * 1024 * 1024 })).stdout;
  } catch (error) {
    const failure = error as { code?: number; stdout?: string };
    if (typeof failure.code === "number" && options.ok?.includes(failure.code)) return failure.stdout ?? "";
    throw error;
  }
}

/** `base`: the working folder relative to `root` ("" when they are the same). Paths elsewhere are relative to `root`. */
export type Snapshot =
  | { kind: "git"; root: string; base: string; tree: string }
  | { kind: "files"; root: string; base: ""; manifest: string; complete: boolean };
interface Entry { hash?: string; size: number; mode: number }
export interface Changed { path: string; status: "added" | "modified" | "deleted" }

// Folders whose contents are regenerated, not authored: never copied, never compared.
const skipped = new Set([".git", "node_modules", ".venv", "venv", "__pycache__", ".cache", ".rymoux", ".DS_Store"]);
const blobLimit = 8 * 1024 * 1024, fileLimit = 20_000;

export const toPosix = (path: string) => path.split(sep).join("/");
export const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export async function hashFile(path: string) {
  try { return sha256(await readFile(path)); } catch { return undefined; }
}

/** Visits every file but regenerated ones, until `visit` says stop. */
export async function walk(root: string, visit: (path: string, size: number, mode: number, mtimeMs: number) => Promise<boolean>, unreadable?: (path: string) => void) {
  const pending = [""];
  while (pending.length) {
    const folder = pending.pop()!;
    for (const entry of await readdir(join(root, folder), { withFileTypes: true }).catch(() => { unreadable?.(folder); return []; })) {
      if (skipped.has(entry.name) || system.sessionFolders && entry.name === "rymoux-files") continue;
      const path = folder ? folder + "/" + entry.name : entry.name;
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile()) {
        const info = await stat(join(root, path)).catch(() => { unreadable?.(path); });
        if (info && !await visit(path, info.size, info.mode, info.mtimeMs)) return false;
      } else unreadable?.(path);
    }
  }
  return true;
}

async function manifestOf(root: string, blobs?: string) {
  const entries: Record<string, Entry> = {};
  let count = 0;
  const complete = await walk(root, async (path, size, mode) => {
    if (++count > fileLimit) return false;
    if (size > blobLimit) { entries[path] = { size, mode }; return true; }
    const bytes = await readFile(join(root, path)).catch(() => undefined);
    if (!bytes) return true;
    const hash = sha256(bytes);
    if (blobs) await writeFile(join(blobs, hash), bytes, { flag: "wx" }).catch((error) => { if (error.code !== "EEXIST") throw error; });
    entries[path] = { hash, size, mode };
    return true;
  });
  return { entries, complete };
}

/** Lets go of all but the newest copies of folders outside Git, and of the contents only they had. */
export async function pruneCopies(store: string, keep = 20) {
  const manifests = join(store, "manifests"), blobs = join(store, "blobs");
  const names = await readdir(manifests).catch(() => []);
  const dated = (await Promise.all(names.map(async (name) => ({ name, at: (await stat(join(manifests, name))).mtimeMs })))).sort((a, b) => b.at - a.at);
  const used = new Set<string>();
  for (const { name } of dated.slice(0, keep)) for (const { hash } of Object.values(JSON.parse(await readFile(join(manifests, name), "utf8")) as Record<string, Entry>)) if (hash) used.add(hash);
  for (const { name } of dated.slice(keep)) await rm(join(manifests, name), { force: true });
  for (const hash of await readdir(blobs).catch(() => [])) if (!used.has(hash)) await rm(join(blobs, hash), { force: true });
}

/** A snapshot of the whole working folder (or its repository). `store` holds non-git copies. */
export async function takeSnapshot(cwd: string, store: string): Promise<Snapshot> {
  const folder = await realpath(cwd);
  const root = await repositoryRoot(folder);
  if (root) {
    const real = await realpath(root);
    return { kind: "git", root: real, base: toPosix(relative(real, folder)), tree: await snapshotTree(real) };
  }
  const blobs = join(store, "blobs");
  await mkdir(blobs, { recursive: true, mode: 0o700 });
  const { entries, complete } = await manifestOf(folder, blobs);
  const manifest = join(store, "manifests", randomUUID() + ".json");
  await mkdir(dirname(manifest), { recursive: true, mode: 0o700 });
  await writeFile(manifest, JSON.stringify(entries), { mode: 0o600 });
  return { kind: "files", root: folder, base: "", manifest, complete };
}

const readManifest = async (snapshot: Extract<Snapshot, { kind: "files" }>) => JSON.parse(await readFile(snapshot.manifest, "utf8")) as Record<string, Entry>;

/** Everything that differs from the snapshot now, and (git) the tree of the current state. */
export async function changesSince(snapshot: Snapshot): Promise<{ changed: Changed[]; after?: string }> {
  if (snapshot.kind === "git") {
    const after = await snapshotTree(snapshot.root);
    const fields = (await git(snapshot.root, ["diff", "--no-renames", "--name-status", "-z", snapshot.tree, after, "--"])).split("\0");
    const changed: Changed[] = [];
    for (let i = 0; i + 1 < fields.length; i += 2) {
      changed.push({ path: fields[i + 1], status: fields[i] === "A" ? "added" : fields[i] === "D" ? "deleted" : "modified" });
    }
    return { changed, after };
  }
  const before = await readManifest(snapshot);
  const { entries } = await manifestOf(snapshot.root);
  const changed: Changed[] = [];
  for (const [path, entry] of Object.entries(entries)) {
    const old = before[path];
    if (!old) changed.push({ path, status: "added" });
    else if (old.hash !== entry.hash || old.size !== entry.size) changed.push({ path, status: "modified" });
  }
  for (const path of Object.keys(before)) if (!entries[path]) changed.push({ path, status: "deleted" });
  return { changed };
}

/** Puts `paths` back as they were in the snapshot. Returns the paths it could not restore (non-git files over the copy limit). */
export async function restore(snapshot: Snapshot, paths: string[]) {
  const failed: string[] = [];
  if (snapshot.kind === "git") {
    for (const path of paths) {
      const listed = (await git(snapshot.root, ["ls-tree", snapshot.tree, "--", path])).trim();
      if (listed) await putBack(snapshot.root, snapshot.tree, [path], () => git(snapshot.root, ["restore", "--source=" + snapshot.tree, "--worktree", "--", path]));
      else await rm(join(snapshot.root, path), { force: true });
    }
    return failed;
  }
  const before = await readManifest(snapshot);
  const blobs = join(dirname(dirname(snapshot.manifest)), "blobs");
  for (const path of paths) {
    const entry = before[path];
    const target = join(snapshot.root, path);
    if (!entry) { await rm(target, { force: true }); continue; }
    if (!entry.hash) { failed.push(path); continue; }
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(blobs, entry.hash), target);
  }
  return failed;
}

export interface Diff { files: { path: string; added: number | null; removed: number | null }[]; patch: string; reverse: string }

function numstat(output: string) {
  // -z: "added\tremoved\tpath\0"; binary files count as "-".
  return output.split("\0").filter(Boolean).map((record) => {
    const [added, removed, ...rest] = record.split("\t");
    return { path: rest.join("\t"), added: added === "-" ? null : Number(added), removed: removed === "-" ? null : Number(removed) };
  });
}

/** The diff of `paths` from the snapshot to now (`after`: the current tree for git), and the patch that undoes it. */
export async function diffSince(snapshot: Snapshot, paths: string[], after?: string): Promise<Diff> {
  if (!paths.length) return { files: [], patch: "", reverse: "" };
  if (snapshot.kind === "git") {
    const flags = ["diff", "--no-renames", "--no-ext-diff", "--no-color", "--binary"];
    const files = numstat(await git(snapshot.root, ["diff", "--no-renames", "--numstat", "-z", snapshot.tree, after!, "--", ...paths]));
    return { files, patch: await git(snapshot.root, [...flags, snapshot.tree, after!, "--", ...paths]),
      reverse: await git(snapshot.root, [...flags, after!, snapshot.tree, "--", ...paths]) };
  }
  // Lay both sides out under one temporary folder and let Git compare them; then make the headers name the real paths.
  const before = await readManifest(snapshot);
  const blobs = join(dirname(dirname(snapshot.manifest)), "blobs");
  const scratch = await mkdtemp(join(tmpdir(), "rymoux-diff-"));
  try {
    for (const path of paths) {
      const entry = before[path];
      if (entry?.hash) { await mkdir(dirname(join(scratch, "a", path)), { recursive: true }); await copyFile(join(blobs, entry.hash), join(scratch, "a", path)); }
      const current = join(snapshot.root, path);
      if (await lstat(current).then((info) => info.isFile(), () => false)) { await mkdir(dirname(join(scratch, "b", path)), { recursive: true }); await copyFile(current, join(scratch, "b", path)); }
    }
    await mkdir(join(scratch, "a"), { recursive: true });
    await mkdir(join(scratch, "b"), { recursive: true });
    const compare = async (from: string, to: string, extra: string[]) => git(scratch, [...system.gitExact, "diff", "--no-index", "--no-renames", "--no-color", "--no-ext-diff", "--binary", ...extra, from, to], { ok: [1] });
    // Headers read "a/a/x", "b/b/x" (or "a/b/x" for a new file): drop the side folder so they name "a/x" and "b/x".
    const rename = (text: string) => text.split("\n").map((line) => /^(diff --git |--- |\+\+\+ )/.test(line)
      ? line.replace(/(^diff --git |^--- |^\+\+\+ | )([ab])\/[ab]\//g, "$1$2/") : line).join("\n");
    // No-index numstat always takes the two-path form: "added\tremoved\t\0before\0after\0".
    const tokens = (await compare("a", "b", ["--numstat", "-z"])).split("\0");
    const files: Diff["files"] = [];
    for (let i = 0; i + 2 < tokens.length; i += 3) {
      const [added, removed] = tokens[i].split("\t");
      const path = (tokens[i + 2] === "/dev/null" ? tokens[i + 1] : tokens[i + 2]).replace(/^[ab]\//, "");
      files.push({ path, added: added === "-" ? null : Number(added), removed: removed === "-" ? null : Number(removed) });
    }
    return { files, patch: rename(await compare("a", "b", [])), reverse: rename(await compare("b", "a", [])) };
  } finally { await rm(scratch, { recursive: true, force: true }); }
}

/** A tree equal to `base` except that `paths` take their content from `source` (absent there: removed). */
export async function overlayTree(root: string, base: string, sources: { tree: string; paths: string[] }[]) {
  const folder = await mkdtemp(join(tmpdir(), "rymoux-overlay-"));
  const index = join(folder, "index");
  try {
    await git(root, ["read-tree", base], { index });
    for (const { tree, paths } of sources) {
      for (const path of paths) {
        const listed = (await git(root, ["ls-tree", tree, "--", path])).trim();
        const [meta] = listed.split("\t");
        const [mode, , object] = meta?.split(" ") ?? [];
        if (listed) await git(root, ["update-index", "--add", "--cacheinfo", `${mode},${object},${path}`], { index });
        else await git(root, ["update-index", "--force-remove", "--", path], { index });
      }
    }
    return (await git(root, ["write-tree"], { index })).trim();
  } finally { await rm(folder, { recursive: true, force: true }); }
}

/** Whether `path` (relative to the working folder) lies inside one of `scope`'s files or folders. */
export function within(path: string, scope: string[]) {
  const key = system.key(path);
  return scope.some((item) => item === "" || item === "." || key === system.key(item) || key.startsWith(system.key(item) + "/"));
}
/** "./src/", "src" and "/abs/folder/src" (inside `folder`) all become "src". Outside the folder: undefined.
 * `folder` may be several spellings of one folder (its real path and the symlinked path an agent was given). */
export function normalizePath(folder: string | string[], path: string) {
  for (const root of Array.isArray(folder) ? folder : [folder]) {
    const inside = toPosix(relative(root, isAbsolute(path) ? path : join(root, path)));
    // On another drive the way there is an absolute path again.
    if (!inside.startsWith("..") && !isAbsolute(inside)) return system.plain(inside) ? system.trueName(root, inside.replace(/\/+$/, "")) : undefined;
  }
  return undefined;
}

// A recovery point is a commit of a snapshot's tree (untracked files included, ignored ones not) under refs/rymoux/,
// so that Git keeps it. Branches, HEAD and the index are not touched. Only the newest `keep` stay.
const identity = { GIT_AUTHOR_NAME: "Rymoux", GIT_AUTHOR_EMAIL: "rymoux@localhost", GIT_COMMITTER_NAME: "Rymoux", GIT_COMMITTER_EMAIL: "rymoux@localhost" };
export async function recoveryPoint(snapshot: Snapshot, label: string, keep = 20) {
  if (snapshot.kind !== "git") return undefined;
  const commit = (await git(snapshot.root, ["commit-tree", snapshot.tree, "-m", "Rymoux 恢复点 " + label], { env: identity })).trim();
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");
  const ref = `refs/rymoux/${stamp}-${label}`;
  await git(snapshot.root, ["update-ref", ref, commit]);
  const refs = (await git(snapshot.root, ["for-each-ref", "--sort=-refname", "--format=%(refname)", "refs/rymoux/"])).split("\n").filter(Boolean);
  for (const old of refs.slice(keep)) await git(snapshot.root, ["update-ref", "-d", old]);
  return ref;
}

/** The changes in the working folder (`base`) since the snapshot, as two trees for the changes view, and their paths. */
export async function sinceTrees(snapshot: Extract<Snapshot, { kind: "git" }>) {
  const { changed, after } = await changesSince(snapshot);
  const paths = changed.map(({ path }) => path).filter((path) => !snapshot.base || path.startsWith(snapshot.base + "/"));
  const before = await overlayTree(snapshot.root, after!, [{ tree: snapshot.tree, paths }]);
  return { before, after: after!, paths };
}
