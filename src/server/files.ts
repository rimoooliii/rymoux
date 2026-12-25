import { lstat, mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { system } from "../system/index.js";
import type { Attachment } from "./types.js";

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

function safeRelative(path: string) {
  return Boolean(path) && !isAbsolute(path) && !path.includes("\\") && !path.includes("\0") && !path.split("/").includes("..") && system.plain(path);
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
  const uploaded = system.key(absolute) === system.key(join(await realpath(root), path)) && /^rymoux-files\/\d{4}-\d{2}-\d{2}-[a-f0-9]{6}\/(?:uploads|figures)\/[^/]+$/.test(path);
  const type = types[ext] ?? (uploaded ? uploadType(ext) ?? uploadType(".bin") : undefined) ?? (/^\d{4}-\d{2}-\d{2}_\d{6}_\d+\.[a-z0-9]+$/.test(basename(absolute)) && uploadType(ext));
  const info = await stat(absolute);
  if (!type || !info.isFile()) throw new FileError("不支持的文件类型");
  return { absolute, type, size: info.size };
}

let sequence = 0;
export async function attachmentDirectory(root: string, folder: string) {
  if (!safeRelative(folder)) throw new FileError("附件目录必须位于会话工作目录中");
  const canonical = await realpath(root);
  let directory = canonical;
  // Resolve existing parents before mkdir so an existing symlink cannot create a directory outside the workspace.
  for (const part of folder.split("/").filter((piece) => piece && piece !== ".")) {
    const child = join(directory, part);
    try { directory = await realpath(child); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await mkdir(child, { mode: 0o700 }).catch((cause: NodeJS.ErrnoException) => { if (cause.code !== "EEXIST") throw cause; });
      directory = await realpath(child);
    }
    if (!within(canonical, directory)) throw new FileError("附件目录超出会话工作目录");
  }
  return directory;
}

export async function saveAttachment(root: string, folder: string, file: File, preserveName = false): Promise<Attachment> {
  const directory = await attachmentDirectory(root, folder);
  const originalExt = extname(file.name).toLowerCase();
  const known = types[originalExt];
  const standard = known && (!file.type || ["application/octet-stream", "text/plain"].includes(file.type) || known.mime === file.type)
    ? known : Object.values(types).find((candidate) => candidate.mime === file.type);
  const type = uploadType(originalExt) ?? standard
    ?? (file.type.startsWith("text/") ? types[".txt"] : uploadType(".bin")!);
  const bytes = Buffer.from(await file.arrayBuffer());
  if (preserveName) {
    const original = file.name.split(/[/\\]/).at(-1);
    if (!original || original === "." || original === ".." || !system.plain(original)) throw new FileError("无效的文件路径");
    const ext = extname(original), stem = basename(original, ext);
    for (let i = 1; ; i++) {
      const name = i === 1 ? original : stem + "-" + i + ext, target = join(directory, name);
      try { await writeFile(target, bytes, { flag: "wx", mode: 0o600 }); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const info = await lstat(target);
        if (!info.isFile() || info.size !== bytes.length || !bytes.equals(await readFile(target))) continue;
      }
      return { path: posix.join(folder, name), kind: type.image ? "image" : "file", mimeType: type.mime, name, size: bytes.length };
    }
  }
  const now = new Date().toISOString().slice(0, 19).replace("T", "_").replaceAll(":", "");
  for (;;) {
    const name = now + "_" + String(++sequence) + type.ext;
    try { await writeFile(join(directory, name), bytes, { flag: "wx", mode: 0o600 }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
    return { path: posix.join(folder, name), kind: type.image ? "image" : "file", mimeType: type.mime, name: file.name.split(/[/\\]/).at(-1) || name, size: bytes.length };
  }
}

export async function saveSvgFigure(root: string, text: string, area?: string) {
  if (Buffer.byteLength(text) > maxSvgBytes) throw new FileError("SVG 超过 2 MB");
  const svg = /^\s*(?:<\?xml[^?]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg(?=\s|\/?>)[\s\S]*(?:<\/svg\s*>|\/>)\s*$/;
  if (!svg.test(text)) throw new FileError("只接受 SVG 文本");
  return saveAttachment(root, area ? area + "/figures" : "figures/out", new File([text], "figure.svg", { type: "image/svg+xml" }), !!area);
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
  await (reveal ? system.reveal(destination) : system.open(destination));
}
