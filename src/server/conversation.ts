import { system } from "../system/index.js";
import { builtCode, codeFile } from "./codeFiles.js";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { RootContent } from "mdast";
import { FileError, resolveWithin } from "./files.js";
import { link, lstat, mkdir, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import type { Message, SessionMeta } from "./types.js";
import { toPosix } from "./workspace.js";

const git = promisify(execFile);
const transcriptRoot = (meta: SessionMeta) => meta.worktree && !meta.worktree.removed ? meta.worktree.repoRoot : meta.cwd;
export function transcriptPath(meta: SessionMeta) {
  if (!meta.cwd || system.sessionFolders) return;
  const path = `.rymoux/conversations/${meta.id}.md`;
  const root = transcriptRoot(meta);
  return root && root !== meta.cwd ? join(root, path) : path;
}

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

export async function figureSnapshot(root: string, area?: string) {
  const snapshot = new Map<string, number>();
  async function walk(folder: string) {
    try {
      if (!(await lstat(folder)).isDirectory()) return;
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        // Hidden folders hold an agent's own build steps (render previews, caches), not figures for the reader.
        if (entry.name.startsWith(".")) continue;
        const file = join(folder, entry.name);
        if (entry.isDirectory()) await walk(file);
        else if (entry.isFile() && isFigure(file)) snapshot.set(toPosix(relative(root, file)), (await stat(file)).mtimeMs);
      }
    } catch (error) { if (!unavailable(error)) throw error; }
  }
  const folder = join(root, area ?? "", "figures");
  if (area) {
    const real = await realpath(folder).catch(error => { if (!unavailable(error)) throw error; });
    if (!real || system.key(real) !== system.key(folder)) return snapshot;
  }
  await walk(folder);
  return snapshot;
}

function workspacePath(root: string, path: string) {
  const pathFromRoot = toPosix(relative(root, resolve(root, path)));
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
export async function fileSnapshot(root: string, limit = 30_000, area?: string) {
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
      if (area && depth === 0 && entry.name === "rymoux-files") {
        if (entry.isDirectory()) {
          const output = join(root, area, "output");
          const real = await realpath(output).catch(error => { if (!unavailable(error)) throw error; });
          if (real && system.key(real) === system.key(output)) await walk(output, depth + 1);
        }
        continue;
      }
      if (entry.isDirectory()) await walk(file, depth + 1);
      else if (entry.isFile() && (binaryDocuments.test(entry.name) || textDocuments.test(entry.name) || isCode(toPosix(relative(root, file))))) {
        const info = await stat(file).catch(() => undefined);
        if (info) snapshot.set(toPosix(relative(root, file)), info.mtimeMs);
      }
    }
  }
  await walk(root, 0);
  return snapshot;
}
export async function turnFiles(root: string, before: Map<string, number>, exclude: Iterable<string>, text: string, area?: string, accept?: (path: string) => boolean) {
  const after = await fileSnapshot(root, undefined, area);
  const skip = new Set([...exclude, ...referencedPaths(root, text)]);
  const files = [...after].filter(([path, mtime]) => !skip.has(path) && (!accept || accept(path)) && !path.startsWith(area ? area + "/figures/" : "figures/") && (before.has(path)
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
    if (!absolute || absolute === real || absolute.startsWith(real + sep) || found.includes(toPosix(absolute))) continue;
    const info = await stat(absolute).catch(() => undefined);
    if (info?.isFile() && info.mtimeMs >= startedAt - 1000) found.push(toPosix(absolute));
  }
  return found.slice(0, 8);
}

export async function turnFigures(root: string, before: Map<string, number>, toolPaths: Iterable<string>, startedAt: number, text: string, area?: string, accept?: (path: string) => boolean) {
  const changed = new Map<string, number>();
  const after = await figureSnapshot(root, area);
  for (const [path, mtime] of after) if (mtime !== before.get(path)) changed.set(path, mtime);
  for (const raw of toolPaths) {
    const path = workspacePath(root, raw);
    if (!path || !isFigure(path) || after.has(path) || path.split("/").some((part) => part.startsWith("."))) continue;
    try {
      const file = await resolveWithin(root, path);
      const info = await stat(file);
      if (info.isFile() && Math.max(info.birthtimeMs, info.mtimeMs) >= startedAt) changed.set(path, info.mtimeMs);
    } catch (error) { if (!unavailable(error)) throw error; }
  }
  if (!changed.size) return [];
  for (const path of referencedPaths(root, text)) changed.delete(path);
  return [...changed].filter(([path]) => !accept || accept(path)).sort(([a, first], [b, second]) => second - first || a.localeCompare(b)).slice(0, 6).map(([path]) => path);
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
    if (/^(?:[\w+.-]+:|\/\/)/.test(url) && !/^[A-Za-z]:[\\/]/.test(url)) continue;
    try {
      const path = workspacePath(root, decodeURIComponent(url.split(/[?#]/, 1)[0]));
      if (path) paths.add(path);
    } catch (error) { if (!(error instanceof URIError)) throw error; }
  }
  return paths;
}

export async function removeTranscript(meta: SessionMeta) {
  const cwd = transcriptRoot(meta);
  if (!cwd) return;
  try {
    const root = await realpath(cwd);
    const file = join(root, ".rymoux", "conversations", meta.id + ".md");
    if (await realpath(file) !== file) throw new FileError("对话记录不能指向其他文件");
    await rm(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export async function writeTranscript(meta: SessionMeta, messages: Message[], names: Record<string, string>, modelNames: Record<string, Record<string, string>>, mode: boolean | "existing" = false) {
  if (system.sessionFolders && mode !== "existing") return;
  const cwd = transcriptRoot(meta);
  if (!cwd) return;
  if (mode === "existing") {
    try { await lstat(join(cwd, ".rymoux", "conversations", meta.id + ".md")); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
  }
  const root = await realpath(cwd);
  async function directory(parent: string, name: string) {
    const path = join(parent, name);
    try { await mkdir(path, { mode: 0o700 }); }
    catch (reason) { if ((reason as NodeJS.ErrnoException).code !== "EEXIST") throw reason; }
    if (!(await lstat(path)).isDirectory() || await realpath(path) !== path) throw new Error("对话记录目录不能指向工作目录外");
    return path;
  }
  const local = await directory(root, ".rymoux");
  try { await writeFile(join(local, ".gitignore"), "*\n", { flag: "wx", mode: 0o600 }); }
  catch (reason) { if ((reason as NodeJS.ErrnoException).code !== "EEXIST") throw reason; }
  const out = await directory(local, "conversations");
  const file = join(out, meta.id + ".md");
  const scratch = file + "." + randomUUID() + ".tmp";
  const lines = messages.filter(({ superseded }) => !superseded).map((message) => {
    const runtime = message.runtimeId ?? "";
    const model = message.model ? modelNames[runtime]?.[message.model] ?? message.model : "";
    const name = message.origin === "delegation" ? "后台任务报告" : message.role === "user" ? "用户" : ["助手", names[runtime] ?? runtime, model].filter(Boolean).join(" · ");
    return ["## [" + name + "]", message.content, ...(message.attachments ?? []).map(({ path }) => "附件：" + path)].join("\n\n");
  });
  try {
    await writeFile(scratch, lines.join("\n\n") + "\n", { flag: "wx", mode: 0o600 });
    if (mode === true) await link(scratch, file);
    else await system.replace(scratch, file);
  } catch (reason) { if (mode !== true || (reason as NodeJS.ErrnoException).code !== "EEXIST") throw reason; }
  finally { await rm(scratch, { force: true }); }
}
