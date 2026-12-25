// The code column's files: listing a folder, reading a text file, and saving it only when the file on disk is still the
// one that was read, so that a change made elsewhere (an agent, another program) is never overwritten unseen.
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { chmod, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { attachmentDirectory, FileError, resolveWithin } from "./files.js";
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
  return text === undefined ? { path, kind: "other", size: info.size } : { path, kind: "text", text, hash: sha256(bytes) };
}

/** Saves `text` over the version `base` (its hash). `stale`: the file changed in between; nothing was written. */
export async function writeCode(root: string, path: string, text: string, base: string): Promise<{ stale: CodeFile } | { before: string; hash: string }> {
  const file = await resolveWithin(root, path);
  const { mode } = await stat(file);
  const bytes = await readFile(file);
  const before = decode(bytes);
  if (before === undefined || sha256(bytes) !== base) return { stale: await readCode(root, path) };
  const next = Buffer.from(text);
  if (next.length > textLimit) throw new FileError("文件超过 2 MB，请用本机程序编辑");
  const scratch = file + ".rymoux-" + randomUUID();
  try {
    await writeFile(scratch, next, { flag: "wx" });
    await chmod(scratch, mode);
    await rename(scratch, file);
  } finally { await rm(scratch, { force: true }); }
  return { before, hash: sha256(next) };
}

/** A new, empty file, with the folders on its way. One that is there already stays as it is. */
export async function createCode(root: string, asked: string) {
  const path = asked.trim().normalize("NFC").replace(/^(?:\.\/)+/, ""), parts = path.split("/");
  if (parts.some((part) => !part.trim() || part === "." || part === "..")) throw new FileError("请写工作目录里的文件路径，例如 src/a.py");
  const folder = parts.length > 1 ? await attachmentDirectory(root, parts.slice(0, -1).join("/"), 0o777) : await realpath(root), file = join(folder, parts.at(-1)!);
  const created = await writeFile(file, "", { flag: "wx" }).then(() => true, (error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; return false; });
  if (!(await stat(file)).isFile()) throw new FileError("这里已经有同名的文件夹");
  return { path, created };
}

/** Whole folders of Rymoux's own making, to the Trash together. */
export async function trashFolders(folders: string[]) {
  if (!process.env.RYMOUX_EXECUTABLE) throw new FileError("请在 Mac 版 Rymoux 中使用废纸篓");
  await promisify(execFile)(process.env.RYMOUX_EXECUTABLE, ["--trash-project-folder", ...folders], { shell: false });
}
/** Moves files to the Trash (never a permanent removal). Only the Mac app can. */
export async function trashFiles(root: string, paths: string[]) {
  if (!process.env.RYMOUX_EXECUTABLE) throw new FileError("请在 Mac 版 Rymoux 中使用废纸篓");
  const files = await Promise.all(paths.map((path) => resolveWithin(root, path)));
  for (const file of files) if (!(await stat(file)).isFile()) throw new FileError("只能移走文件");
  if (files.length) await promisify(execFile)(process.env.RYMOUX_EXECUTABLE, ["--trash-files", ...files], { shell: false });
}
