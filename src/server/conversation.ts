import { builtCode, codeFile } from "./codeFiles.js";
import { execFile } from "node:child_process";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { RootContent } from "mdast";
import { FileError, resolveWithin } from "./files.js";
import { lstat, readdir, realpath, rm, rmdir, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import type { Message } from "./types.js";
import { ownFile } from "./sessionFolder.js";

const git = promisify(execFile);
export async function gitOverview(cwd?: string) {
  if (!cwd) return undefined;
  const options = { shell: false, timeout: 3000, maxBuffer: 1024 * 1024 };
  try {
    const [status, diff] = await Promise.all([
      git("git", ["--no-optional-locks", "-C", cwd, "status", "--short"], options),
      git("git", ["--no-optional-locks", "-C", cwd, "diff", "--stat"], options),
    ]);
    return [status.stdout.trimEnd().split("\n").slice(0, 50).join("\n"), diff.stdout.trimEnd().split("\n").slice(0, 30).join("\n")].filter(Boolean).join("\n");
  } catch { return undefined; }
}

export function involvedPaths(messages: Pick<Message, "attachments" | "tools">[]) {
  const paths = new Set<string>();
  for (const message of messages) {
    for (const file of message.attachments ?? []) paths.add(file.path);
    for (const tool of message.tools ?? []) {
      const matches = tool.title.matchAll(/(?:^|[\s("'`])((?:\.{1,2}\/|\/)?[\w.-]+(?:\/[\w.-]+)+|[\w.-]+\.[a-zA-Z]{1,12})(?=$|[\s,)'"`])/g);
      for (const match of matches) paths.add(match[1]);
    }
  }
  return [...paths].slice(0, 30);
}

const isFigure = (path: string) => /\.(?:svg|png|jpe?g|webp)$/i.test(path);
const unavailable = (error: unknown) => error instanceof FileError ||
  ["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "");

/** Whether a changed file, by its path and the time it was written, is the turn's own work. */
export type Mine = (path: string, at?: number) => boolean;

/** `own`: the conversation's folder, whose figures/ counts beside the project's: what is drawn there is shown too. */
export async function figureSnapshot(root: string, own?: string) {
  const snapshot = new Map<string, number>();
  async function walk(folder: string) {
    try {
      if (!(await lstat(folder)).isDirectory()) return;
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        // Hidden folders hold an agent's own build steps (render previews, caches), not figures for the reader.
        if (entry.name.startsWith(".")) continue;
        const file = join(folder, entry.name);
        if (entry.isDirectory()) await walk(file);
        else if (entry.isFile() && isFigure(file)) snapshot.set(relative(root, file), (await stat(file)).mtimeMs);
      }
    } catch (error) { if (!unavailable(error)) throw error; }
  }
  await walk(join(root, "figures"));
  if (own) await walk(join(root, own, "figures"));
  return snapshot;
}

function workspacePath(root: string, path: string) {
  const pathFromRoot = relative(root, resolve(root, path));
  return pathFromRoot && !pathFromRoot.startsWith("../") && pathFromRoot !== ".." && !isAbsolute(pathFromRoot) ? pathFromRoot : undefined;
}

// ---- Files a turn delivers: documents created or changed in the working folder, shown under the reply to open with the
// system's own apps. Text formats count only when the turn created them (agents edit those as sources all the time).
const binaryDocuments = /\.(?:pdf|docx?|xlsx?|pptx?|key|pages|numbers|odt|ods|odp|rtf|epub|zip|mp4|mov|m4v|mp3|wav|m4a|png|jpe?g|gif|webp|tiff|heic)$/i;
const textDocuments = /\.(?:md|txt|tex|bib|csv|tsv|html?|ipynb|qmd|dat|npy|npz|h5|hdf5|mat|parquet|fits)$/i;
// Code counts whenever the turn wrote it: it opens in the code column, where the reader follows the work.
const isCode = (path: string) => codeFile.test(path) && !builtCode.test(path);
// Scratch folders (render checks, intermediate builds) hold no deliveries.
const skippedFolders = new Set(["node_modules", "__pycache__", "venv", "target", "_freeze", "tmp", "temp", "cache"]);
export async function fileSnapshot(root: string, own?: string, limit = 30_000) {
  const snapshot = new Map<string, number>();
  let seen = 0;
  async function walk(folder: string, depth: number) {
    if (depth > 12 || seen > limit) return;
    let entries;
    try { entries = await readdir(folder, { withFileTypes: true }); } catch (error) { if (unavailable(error)) return; throw error; }
    for (const entry of entries) {
      if (++seen > limit) return;
      if (entry.name.startsWith(".") || skippedFolders.has(entry.name)) continue;
      const file = join(folder, entry.name);
      // Of the conversations' folders only its own, without what was uploaded.
      if (depth < 3 && !ownFile(relative(root, file), own) && !own?.startsWith(relative(root, file) + "/") && relative(root, file) !== own) continue;
      if (entry.isDirectory()) await walk(file, depth + 1);
      else if (entry.isFile() && (binaryDocuments.test(entry.name) || textDocuments.test(entry.name) || isCode(relative(root, file)))) {
        const info = await stat(file).catch(() => undefined);
        if (info) snapshot.set(relative(root, file), info.mtimeMs);
      }
    }
  }
  await walk(root, 0);
  return snapshot;
}
export async function turnFiles(root: string, before: Map<string, number>, exclude: Iterable<string>, text: string, own?: string, mine: Mine = () => true) {
  const after = await fileSnapshot(root, own);
  const skip = new Set([...exclude, ...referencedPaths(root, text)]);
  const files = [...after].filter(([path, mtime]) => !skip.has(path) && mine(path, mtime) && !path.startsWith((own ? own + "/" : "") + "figures/") && (before.has(path)
    ? before.get(path) !== mtime && (binaryDocuments.test(path) || isCode(path)) : true));
  // Documents, then text, then code, each newest first; a render that rewrote a whole site shows its first few.
  const rank = (path: string) => binaryDocuments.test(path) ? 0 : textDocuments.test(path) ? 1 : 2;
  return files.sort(([a, x], [b, y]) => rank(a) - rank(b) || y - x || a.localeCompare(b)).slice(0, 24).map(([path]) => path);
}

/** Documents the agent's edit tools wrote outside its working folder during the turn (some agents keep their
 * deliverables in a folder of their own), as absolute paths. */
export async function writtenElsewhere(root: string, written: Iterable<string>, startedAt: number) {
  const real = await realpath(root).catch(() => root);
  const found: string[] = [];
  for (const path of written) {
    if (!isAbsolute(path) || !(binaryDocuments.test(path) || textDocuments.test(path))) continue;
    const absolute = await realpath(path).catch(() => undefined);
    if (!absolute || absolute === real || absolute.startsWith(real + "/") || found.includes(absolute)) continue;
    const info = await stat(absolute).catch(() => undefined);
    if (info?.isFile() && info.mtimeMs >= startedAt - 1000) found.push(absolute);
  }
  return found.slice(0, 8);
}

export async function turnFigures(root: string, before: Map<string, number>, toolPaths: Iterable<string>, startedAt: number, text: string, own?: string, mine: Mine = () => true) {
  const changed = new Map<string, number>();
  const after = await figureSnapshot(root, own);
  for (const [path, mtime] of after) if (mtime !== before.get(path) && mine(path, mtime)) changed.set(path, mtime);
  for (const raw of toolPaths) {
    const path = workspacePath(root, raw);
    if (!path || !isFigure(path) || !ownFile(path, own) || after.has(path) || path.split("/").some((part) => part.startsWith("."))) continue;
    try {
      const file = await resolveWithin(root, path);
      const info = await stat(file);
      if (info.isFile() && Math.max(info.birthtimeMs, info.mtimeMs) >= startedAt && mine(path, info.mtimeMs)) changed.set(path, info.mtimeMs);
    } catch (error) { if (!unavailable(error)) throw error; }
  }
  if (!changed.size) return [];
  for (const path of referencedPaths(root, text)) changed.delete(path);
  return [...changed].sort(([a, first], [b, second]) => second - first || a.localeCompare(b)).slice(0, 6).map(([path]) => path);
}

export function referencedPaths(root: string, text: string) {
  const paths = new Set<string>();
  const urls: string[] = [];
  const refs = new Set<string>();
  const definitions = new Map<string, string>();
  function read(node: RootContent) {
    if (node.type === "image" || node.type === "link") urls.push(node.url);
    if (node.type === "imageReference" || node.type === "linkReference") refs.add(node.identifier);
    if (node.type === "definition") definitions.set(node.identifier, node.url);
    if ("children" in node) for (const child of node.children) read(child);
  }
  for (const node of fromMarkdown(text).children) read(node);
  for (const ref of refs) { const url = definitions.get(ref); if (url) urls.push(url); }
  for (const url of urls) {
    if (/^(?:[\w+.-]+:|\/\/)/.test(url)) continue;
    try {
      const path = workspacePath(root, decodeURIComponent(url.split(/[?#]/, 1)[0]));
      if (path) paths.add(path);
    } catch (error) { if (!(error instanceof URIError)) throw error; }
  }
  return paths;
}

/** Files named in `code`, as agents cite them: "src/a.py", "src/a.py:12". */
export function inlineCode(root: string, text: string) {
  const paths = new Set<string>();
  const read = (node: RootContent) => {
    if (node.type === "inlineCode" && /\.\w+(?::\d+(?:-\d+)?)?$/.test(node.value)) {
      const path = workspacePath(root, node.value.replace(/:\d+(?:-\d+)?$/, ""));
      if (path) paths.add(path);
    }
    if ("children" in node) for (const child of node.children) read(child);
  };
  for (const node of fromMarkdown(text).children) read(node);
  return paths;
}

/** Until 0.5.37 every conversation was kept a second time, as a file in its working folder. Agents read the originals
 * with read_history now; these copies, which would go along when the folder is shared, are taken away. Only those of the
 * conversations kept here: another Rymoux may work in the same folder. */
export async function clearCopies(root: string, ids: ReadonlySet<string>) {
  const own = join(root, ".rymoux"), copies = join(own, "conversations");
  if (await realpath(copies).catch(() => undefined) !== join(await realpath(root).catch(() => root), ".rymoux", "conversations")) return;
  for (const name of await readdir(copies)) if (ids.has(name.slice(0, name.indexOf(".")))) await rm(join(copies, name));
  if ((await readdir(copies)).length) return;
  await rmdir(copies);
  if ((await readdir(own)).some((name) => name !== ".gitignore")) return;
  await rm(join(own, ".gitignore"), { force: true });
  await rmdir(own);
}
