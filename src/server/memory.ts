import { system } from "../system/index.js";
import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, readFile, readdir, realpath, rename, rm, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { FileError, resolveWithin } from "./files.js";
import { memorySection } from "./project.js";
import { missing } from "./store.js";

const configName = ".aiclient/project.json";
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
export interface MemoryFile { name: string; text: string; hash: string }
export interface MemoryView {
  files: MemoryFile[]; issues: string[]; budget: number; chars: number; inject: string[]; configHash: string | null; macros?: string;
}
type Version = { name: string; hash: string | null };
export type MemoryAction =
  | ({ action: "save"; text: string } & Version)
  | ({ action: "delete" } & Version)
  | ({ action: "inject"; configHash: string | null; enabled: boolean } & Version)
  | { action: "migrate"; destination: string; configHash: string | null; files: (Version & { sourceHash: string })[] };

function managed(name: string) {
  if (name === "AGENTS.md") return true;
  if (typeof name !== "string" || !name.startsWith("memory/") || !/\.(md|tex|txt|qmd)$/i.test(name)) return false;
  return name.split("/").every(part => part && !part.startsWith(".") && !/[\\\x00-\x1f]/.test(part));
}
async function info(path: string) {
  try { return await lstat(path); } catch (e) { if (!missing(e)) throw e; }
}

// Never follow symlinked folders, including a nonexistent file's parents.
async function location(root: string, name: string, create = false) {
  let dir = root;
  for (const part of name.split("/").slice(0, -1)) {
    dir = join(dir, part);
    if (create && !await info(dir)) await mkdir(dir, { mode: 0o700 });
    const entry = await info(dir);
    if (entry && (!entry.isDirectory() || await realpath(dir) !== dir)) throw new FileError("目录不可用或为链接 · " + name);
  }
  return join(root, name);
}
export async function read(root: string, name: string): Promise<MemoryFile | undefined> {
  const path = await location(root, name);
  const file = await info(path);
  if (!file) return;
  if (!file.isFile() || file.nlink !== 1 || file.size > 2 * 1024 * 1024) throw new FileError("跳过链接、特殊文件或超过 2 MB 的文件 · " + name);
  const data = await readFile(await resolveWithin(root, name));
  const text = data.toString("utf8");
  if (text.includes("\0") || !Buffer.from(text).equals(data)) throw new FileError("仅支持 UTF-8 文本 · " + name);
  return { name, text, hash: digest(text) };
}
function config(file?: MemoryFile) {
  const value = JSON.parse(file?.text ?? "{}");
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      (value.injectForNoFileAccess !== undefined && (!Array.isArray(value.injectForNoFileAccess) ||
      !value.injectForNoFileAccess.every((s: unknown) => typeof s === "string"))) ||
      (value.katexMacros !== undefined && typeof value.katexMacros !== "string")) throw new FileError("项目记忆配置无效");
  return value as { injectForNoFileAccess?: string[]; katexMacros?: string };
}

export async function inspectMemory(root: string, budget: number): Promise<MemoryView> {
  const issues: string[] = [], files: MemoryFile[] = [];
  const settings = await read(root, configName);
  const { injectForNoFileAccess: inject = ["AGENTS.md"], katexMacros: macros } = config(settings);
  async function scan(name: string) {
    const stat = await info(join(root, name));
    if (!stat) return;
    if (stat.isSymbolicLink()) { issues.push("跳过符号链接 · " + name); return; }
    if (stat.isDirectory() && name !== "AGENTS.md") {
      for (const item of (await readdir(join(root, name))).sort()) {
        if (!item.startsWith(".")) await scan(name + "/" + item);
      }
    } else if (managed(name)) {
      try {
        const file = await read(root, name);
        if (file) files.push(file);
      } catch (e) {
        if (!(e instanceof FileError)) throw e;
        issues.push(e.message);
      }
    }
  }
  await scan("AGENTS.md");
  await scan("memory");
  const byName = new Map(files.map(f => [f.name, f]));
  const contents = new Map<string, string>();
  for (const file of files) {
    const text = file.text.trim();
    if (!text) issues.push("空文件 · " + file.name);
    else if (contents.has(text)) issues.push("内容重复 · " + contents.get(text) + " 与 " + file.name);
    else contents.set(text, file.name);
    if (/^<{7} |^>{7} /m.test(text)) issues.push("包含未解决的合并标记 · " + file.name);
  }
  for (const name of new Set(["AGENTS.md", ...inject, ...(macros ? [macros] : [])])) {
    if (!managed(name)) issues.push("配置引用了管理范围外的文件，未计入预算 · " + name);
    else if (!byName.has(name)) issues.push("缺失或不可读 · " + name);
  }
  let chars = 0;
  for (const [index, name] of inject.entries()) {
    if (inject.indexOf(name) !== index) issues.push("重复注入 · " + name);
    const file = byName.get(name);
    if (!file) continue;
    chars += memorySection(name, file.text).length;
    if (chars > budget) issues.push("超出注入预算，内容将截断或省略 · " + name);
  }
  return { files, issues, budget, chars, inject, macros, configHash: settings?.hash ?? null };
}

async function checkVersion(root: string, name: string, hash: string | null) {
  const file = await read(root, name);
  if ((file?.hash ?? null) !== hash) throw new FileError("文件已变化，请重新核查 · " + name);
  return file;
}
export async function save(root: string, name: string, text: string, hash: string | null) {
  if (typeof text !== "string" || text.includes("\0") || Buffer.byteLength(text) > 2 * 1024 * 1024)
    throw new FileError("仅支持 2 MB 以内的文本");
  const path = await location(root, name, true);
  const temp = join(dirname(path), "." + randomUUID() + ".tmp");
  try {
    const before = hash === null ? undefined : await read(root, name);
    await writeFile(temp, before ? system.likeBefore(before.text, text) : text, { flag: "wx", mode: 0o600 });
    await checkVersion(root, name, hash);
    if (hash === null) await link(temp, path);
    else await system.replace(temp, path);
  } finally { await rm(temp, { force: true }); }
}

export async function changeMemory(root: string, change: MemoryAction) {
  if (change.action === "migrate") {
    const { files, destination } = change;
    if (destination === root || !Array.isArray(files) || !files.length) throw new FileError("请选择其他项目和记忆文件");
    await checkVersion(destination, configName, change.configHash);
    const pending: (Version & { text: string })[] = [];
    const names = new Set<string>();
    for (const item of files) {
      if (!managed(item.name) || names.has(item.name)) throw new FileError("无效或重复的记忆文件");
      names.add(item.name);
      const source = await checkVersion(root, item.name, item.sourceHash);
      if (!source) throw new FileError("源文件不存在");
      await checkVersion(destination, item.name, item.hash);
      pending.push({ name: item.name, text: source.text, hash: item.hash });
    }
    for (const item of pending) await save(destination, item.name, item.text, item.hash);
    return;
  }
  const { name, hash } = change;
  if (!managed(name)) throw new FileError("仅管理 AGENTS.md 和 memory/ 中的 md、txt、tex、qmd 文件");
  const file = await checkVersion(root, name, hash);
  if (change.action === "save") return save(root, name, change.text, hash);
  if (change.action === "delete") {
    if (!file) throw new FileError("记忆文件不存在");
    return unlink(join(root, name));
  }
  if (change.action !== "inject" || typeof change.enabled !== "boolean") throw new FileError("无效的记忆操作");
  if (change.enabled && !file) throw new FileError("记忆文件不存在");
  const options = config(await checkVersion(root, configName, change.configHash));
  const inject = options.injectForNoFileAccess ?? ["AGENTS.md"];
  options.injectForNoFileAccess = change.enabled ? [...new Set([...inject, name])] : inject.filter(path => path !== name);
  await save(root, configName, JSON.stringify(options, null, 2) + "\n", change.configHash);
}
