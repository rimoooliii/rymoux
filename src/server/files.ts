import { execFile } from "node:child_process";
import { copyFile, lstat, mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import type { Attachment } from "./types.js";
import { codeFile } from "./codeFiles.js";
import { filesRoot, sharedFolder } from "./sessionFolder.js";

export class FileError extends Error {}
export const maxSvgBytes = 2 * 1024 * 1024;

const types: Record<string, { ext: string; mime: string; image?: boolean }> = {
  ".png": { ext: ".png", mime: "image/png", image: true },
  ".jpg": { ext: ".jpg", mime: "image/jpeg", image: true },
  ".jpeg": { ext: ".jpg", mime: "image/jpeg", image: true },
  ".gif": { ext: ".gif", mime: "image/gif", image: true },
  ".webp": { ext: ".webp", mime: "image/webp", image: true },
  ".svg": { ext: ".svg", mime: "image/svg+xml", image: true },
  ".pdf": { ext: ".pdf", mime: "application/pdf" },
  ".txt": { ext: ".txt", mime: "text/plain" },
  ".md": { ext: ".md", mime: "text/markdown" },
  ".tex": { ext: ".tex", mime: "application/x-tex" },
  ".csv": { ext: ".csv", mime: "text/csv" },
  ".py": { ext: ".py", mime: "text/x-python" },
  ".json": { ext: ".json", mime: "application/json" },
  ".qmd": { ext: ".qmd", mime: "text/plain" },
};

// Additional uploads are never handed to the OS as executable files or served as active web content.
const sources = new Set([".html", ".htm", ".xhtml", ".css", ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx",
  ".vue", ".svelte", ".xml", ".yaml", ".yml", ".toml", ".ipynb", ".sql", ".sh", ".rs", ".go", ".java",
  ".c", ".h", ".cpp", ".hpp", ".swift", ".rb", ".r", ".jl", ".log", ".bib", ".jsonl"]);
const documents: Record<string, string> = {
  ".doc": "application/msword", ".xls": "application/vnd.ms-excel", ".ppt": "application/vnd.ms-powerpoint",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".zip": "application/zip", ".bin": "application/octet-stream",
};

function uploadType(ext: string): typeof types[string] | undefined {
  if (sources.has(ext)) return { ext, mime: "text/plain" };
  if (documents[ext]) return { ext, mime: documents[ext] };
}

const uploads = new RegExp(`^${filesRoot}/(?:[^/]+/uploads|shared)/`);
/** What an uploaded file is, by its name: never something the system would run or a page would trust. */
function anyType(name: string): typeof types[string] {
  const ext = extname(name).toLowerCase();
  return types[ext] ?? uploadType(ext) ?? { ext, mime: codeFile.test(name) ? "text/plain" : "application/octet-stream" };
}

function safeRelative(path: string) {
  return Boolean(path) && !isAbsolute(path) && !path.includes("\\") && !path.includes("\0") && !path.split("/").includes("..");
}
function within(root: string, path: string) {
  const value = relative(root, path);
  return !isAbsolute(value) && value !== ".." && !value.startsWith(".." + sep);
}
export async function resolveWithin(root: string, path: string) {
  if (!safeRelative(path)) throw new FileError("文件路径必须位于会话工作目录中");
  const canonical = await realpath(root);
  const file = await realpath(resolve(canonical, path));
  if (!within(canonical, file)) throw new FileError("文件路径超出会话工作目录");
  return file;
}

export async function accessibleFile(root: string, path: string) {
  const absolute = await resolveWithin(root, path);
  const ext = extname(absolute).toLowerCase();
  // An uploaded file may be of any kind: known by its place, or (before 0.5.32) by the name it was given.
  const placed = uploads.test(relative(await realpath(root), absolute));
  const type = types[ext] ?? (placed ? anyType(absolute) : /^\d{4}-\d{2}-\d{2}_\d{6}_\d+\.[a-z0-9]+$/.test(basename(absolute)) && uploadType(ext));
  const info = await stat(absolute);
  if (!type || !info.isFile()) throw new FileError("不支持的文件类型");
  return { absolute, type, size: info.size };
}

let sequence = 0;
const clock = () => new Date().toTimeString().slice(0, 8).replaceAll(":", "");
export async function attachmentDirectory(root: string, folder: string, mode = 0o700) {
  if (!safeRelative(folder)) throw new FileError("附件目录必须位于会话工作目录中");
  const canonical = await realpath(root);
  let directory = canonical;
  // Resolve existing parents before mkdir so an existing symlink cannot create a directory outside the workspace.
  for (const part of folder.split("/").filter((piece) => piece && piece !== ".")) {
    const child = join(directory, part);
    try { directory = await realpath(child); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await mkdir(child, { mode }).catch((cause: NodeJS.ErrnoException) => { if (cause.code !== "EEXIST") throw cause; });
      directory = await realpath(child);
    }
    if (!within(canonical, directory)) throw new FileError("附件目录超出会话工作目录");
  }
  return directory;
}

export async function saveAttachment(root: string, folder: string, file: File): Promise<Attachment> {
  const directory = await attachmentDirectory(root, folder);
  const originalExt = extname(file.name).toLowerCase();
  const known = types[originalExt];
  const standard = known && (!file.type || ["application/octet-stream", "text/plain"].includes(file.type) || known.mime === file.type)
    ? known : Object.values(types).find((candidate) => candidate.mime === file.type);
  const type = uploadType(originalExt) ?? standard
    ?? (file.type.startsWith("text/") ? types[".txt"] : uploadType(".bin")!);
  const bytes = Buffer.from(await file.arrayBuffer());
  const now = new Date().toISOString().slice(0, 19).replace("T", "_").replaceAll(":", "");
  for (;;) {
    const name = now + "_" + String(++sequence) + type.ext;
    try { await writeFile(join(directory, name), bytes, { flag: "wx", mode: 0o600 }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
    return { path: join(folder, name), kind: type.image ? "image" : "file", mimeType: type.mime, name: file.name.split(/[/\\]/).at(-1) || name, size: bytes.length };
  }
}

const nameLimit = 180;
/** A file's own name, made safe for every system: no folders, control or invisible characters, nor what Windows refuses. */
export function safeName(name: string, fallback = "file") {
  const last = name.normalize("NFC").split(/[/\\]/).at(-1)!.replace(/[\p{Cc}\p{Cf}<>:"|?*]/gu, "").replace(/^[.\s]+|[.\s]+$/g, "");
  let ext = extname(last);
  if (Buffer.byteLength(ext) > 20) ext = "";
  let base = (ext ? last.slice(0, -ext.length) : last).trimEnd() || fallback;
  if (/^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(base.split(".")[0])) base = "_" + base;
  const letters = [...base];
  while (Buffer.byteLength(letters.join("") + ext) > nameLimit) letters.pop();
  return letters.join("").replace(/[.\s]+$/, "") + ext;
}
/** Puts a file into a folder under its own name. The same content there already is used as it is; other content by that
 * name is never written over: the new file becomes name-2, name-3 and so on. */
async function place(directory: string, name: string, same: (path: string) => Promise<boolean>, write: (path: string) => Promise<unknown>) {
  const ext = extname(name), base = name.slice(0, name.length - ext.length);
  for (let number = 1; ; number++) {
    const chosen = number === 1 ? name : `${base}-${number}${ext}`, path = join(directory, chosen);
    try { await write(path); return chosen; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    if ((await lstat(path)).isFile() && await same(path)) return chosen;
  }
}
/** An upload of a conversation with a folder of its own. */
export async function saveUpload(root: string, folder: string, file: File): Promise<Attachment> {
  const bytes = Buffer.from(await file.arrayBuffer()), directory = await attachmentDirectory(root, folder + "/uploads");
  // A picture without an ending gets the one of its kind.
  const wanted = safeName(file.name), known = Object.values(types).find(({ mime, image }) => image && mime === file.type);
  const name = await place(directory, extname(wanted) || !known ? wanted : wanted + known.ext,
    async (path) => (await stat(path)).size === bytes.length && (await readFile(path)).equals(bytes), (path) => writeFile(path, bytes, { flag: "wx", mode: 0o600 }));
  const type = anyType(name);
  return { path: `${folder}/uploads/${name}`, kind: type.image ? "image" : "file", mimeType: type.mime, name, size: bytes.length };
}
export async function sameContent(one: string, other: string) {
  const [a, b] = await Promise.all([stat(one), stat(other)]);
  return a.size === b.size && (await readFile(one)).equals(await readFile(other));
}
/** Copies a file of the project to rymoux-files/shared/. Returns its path there. */
export async function shareFile(root: string, path: string) {
  const source = await realpath(path);
  if (!(await stat(source)).isFile()) throw new FileError("只能复制文件");
  const directory = await attachmentDirectory(root, sharedFolder);
  if (dirname(source) === directory) return sharedFolder + "/" + basename(source);
  return sharedFolder + "/" + await place(directory, safeName(basename(source)), (existing) => sameContent(existing, source), (target) => copyFile(source, target, constants.COPYFILE_EXCL));
}

export async function saveSvgFigure(root: string, text: string, folder?: string) {
  if (Buffer.byteLength(text) > maxSvgBytes) throw new FileError("SVG 超过 2 MB");
  const svg = /^\s*(?:<\?xml[^?]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg(?=\s|\/?>)[\s\S]*(?:<\/svg\s*>|\/>)\s*$/;
  if (!svg.test(text)) throw new FileError("只接受 SVG 文本");
  if (!folder) return saveAttachment(root, "figures/out", new File([text], "figure.svg", { type: "image/svg+xml" }));
  const bytes = Buffer.from(text), directory = await attachmentDirectory(root, folder + "/figures");
  const name = await place(directory, `figure-${clock()}.svg`, async (path) => (await readFile(path)).equals(bytes), (path) => writeFile(path, bytes, { flag: "wx" }));
  return { path: `${folder}/figures/${name}` };
}

// Files an agent delivers that the system may open with their own app (never scripts, apps or installers).
export const openableDocuments = new Set([".pdf", ".docx", ".doc", ".xlsx", ".xls", ".pptx", ".ppt", ".key", ".pages", ".numbers", ".odt", ".ods", ".odp",
  ".rtf", ".epub", ".zip", ".mp4", ".mov", ".m4v", ".mp3", ".wav", ".m4a", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".tiff", ".heic",
  ".md", ".txt", ".tex", ".bib", ".csv", ".tsv", ".html", ".htm", ".ipynb", ".json", ".qmd"]);
/** Opens a workspace file with its system app (only known document types; other files are shown in the Finder), or with
 * `reveal`, shows it in the Finder. */
export async function openWorkspaceItem(root: string, path?: string, reveal = false) {
  let destination = path ? await resolveWithin(root, path) : await realpath(root);
  if (path && !reveal) {
    const ext = extname(destination).toLowerCase();
    if ((!types[ext] && !openableDocuments.has(ext)) || ext === ".svg") destination = dirname(destination);
  }
  const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  await promisify(execFile)(command, reveal && process.platform === "darwin" ? ["-R", destination] : [destination], { shell: false });
}
