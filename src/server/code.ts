// The code column's files: listing a folder, reading a text file, and saving it only when the file on disk is still the
// one that was read, so that a change made elsewhere (an agent, another program) is never overwritten unseen.
import { randomUUID } from "node:crypto";
import { chmod, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { system } from "../system/index.js";
import { FileError, resolveWithin } from "./files.js";
import { normalizePath, sha256 } from "./workspace.js";

const textLimit = 2 * 1024 * 1024;
const hidden = new Set([".git", ".DS_Store", ".rymoux"]);
const images = /^\.(?:png|jpe?g|gif|webp|svg)$/i;

export interface FolderEntry { name: string; folder: boolean }
export type CodeFile = { path: string; kind: "text"; text: string; hash: string }
  | { path: string; kind: "image" | "pdf" | "other" | "large"; size: number };

/** The path relative to the folder, when the file lies in it (an agent may name it by its absolute path). */
export const insideFolder = async (root: string, path: string) => normalizePath([root, await realpath(root)], path);

export async function listFolder(root: string, path: string): Promise<FolderEntry[]> {
  const folder = path ? await resolveWithin(root, path) : await realpath(root);
  const entries = await Promise.all((await readdir(folder, { withFileTypes: true })).filter(({ name }) => !hidden.has(name)).map(async (entry) => {
    const info = entry.isSymbolicLink() ? await stat(join(folder, entry.name)).catch(() => undefined) : entry;
    return info && (info.isDirectory() || info.isFile()) ? [{ name: entry.name, folder: info.isDirectory() }] : [];
  }));
  return entries.flat().sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
}

// Two projects can have identical files. An editor's version belongs to the resolved file it read.
const fileId = (file: string) => system.turnReview ? sha256(Buffer.from(system.key(file))) + "." : "";

/** UTF-8 text, kept exactly (a byte-order mark included); anything else is not text the editor could save back. */
function decode(bytes: Buffer) {
  if (bytes.includes(0)) return undefined;
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return undefined; }
}

export async function readCode(root: string, path: string): Promise<CodeFile> {
  const file = await resolveWithin(root, path);
  const info = await stat(file);
  if (!info.isFile()) throw new FileError("这不是文件");
  if (images.test(extname(file))) return { path, kind: "image", size: info.size };
  if (extname(file).toLowerCase() === ".pdf") return { path, kind: "pdf", size: info.size };
  if (info.size > textLimit) return { path, kind: "large", size: info.size };
  const bytes = await readFile(file);
  const text = decode(bytes);
  return text === undefined ? { path, kind: "other", size: info.size } : { path, kind: "text", text, hash: fileId(file) + sha256(bytes) };
}

type Saved = { stale: CodeFile } | { moved: true } | { before: string; hash: string };
const writes = new Map<string, Promise<Saved>>();
/** Compare and replace as one operation across conversations, including different spellings of the same path. */
export async function writeCode(root: string, path: string, text: string, base: string): Promise<Saved> {
  const file = await resolveWithin(root, path);
  const id = fileId(file);
  if (!base.startsWith(id)) return { moved: true };
  const save = () => replaceCode(file, root, path, text, id, base);
  if (!system.turnReview) return save();
  const previous = writes.get(id);
  const next = previous ? previous.then(save, save) : save();
  writes.set(id, next);
  try { return await next; }
  finally { if (writes.get(id) === next) writes.delete(id); }
}

async function replaceCode(file: string, root: string, path: string, text: string, id: string, base: string): Promise<Saved> {
  const { mode } = await stat(file);
  const bytes = await readFile(file);
  const before = decode(bytes);
  if (before === undefined || id + sha256(bytes) !== base) return { stale: await readCode(root, path) };
  const next = Buffer.from(text);
  if (next.length > textLimit) throw new FileError("文件超过 2 MB，请用本机程序编辑");
  const scratch = file + ".rymoux-" + randomUUID();
  try {
    await writeFile(scratch, next, { flag: "wx" });
    await chmod(scratch, mode);
    await system.replace(scratch, file);
  } finally { await rm(scratch, { force: true }); }
  return { before, hash: id + sha256(next) };
}

/** Moves files to the Trash (never a permanent removal). Only the desktop app can. */
export async function trashFiles(root: string, paths: string[]) {
  if (!process.env.RYMOUX_EXECUTABLE) throw new FileError("请在 Mac 版 Rymoux 中使用废纸篓");
  const files = await Promise.all(paths.map((path) => resolveWithin(root, path)));
  for (const file of files) if (!(await stat(file)).isFile()) throw new FileError("只能移走文件");
  if (files.length) await system.trashFiles(files);
}
