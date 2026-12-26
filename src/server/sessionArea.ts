import { createReadStream, constants } from "node:fs";
import { copyFile, lstat, mkdir, readdir, realpath, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, relative, sep, isAbsolute } from "node:path";
import { system } from "../system/index.js";
import { FileError } from "./files.js";
import { missing, type Store } from "./store.js";
import type { SessionMeta } from "./types.js";

const ignores = new Map([[".ignore","/*/\n!/shared/\n"], [".gitignore","/*/\n/.gitignore\n/.ignore\n"]]);
const invalid = () => new FileError("会话文件夹无效或包含链接，已取消操作");

async function directory(path: string, create: boolean) {
  if (create) await mkdir(path, { mode: 0o700 }).catch((e: NodeJS.ErrnoException) => { if (e.code !== "EEXIST") throw e; });
  const entry = await lstat(path).catch(e => { if (!missing(e)) throw e; });
  if (!entry) return false;
  if (!entry.isDirectory() || entry.isSymbolicLink() || system.key(await realpath(path)) !== system.key(path)) throw invalid();
  return true;
}

// Never traverse a reparse point, even one pointing elsewhere inside the same project.
export async function areaDirectory(store: Store, meta: SessionMeta, create: boolean | "exclusive" = false) {
  if (!meta.fileArea) return;
  if (!/^rymoux-files\/\d{4}-\d\d-\d\d-[a-f0-9]{6}$/.test(meta.fileArea) || !meta.fileArea.endsWith((meta.parentId ?? meta.id).slice(0,6))) throw invalid();
  const root = await realpath(store.workspace(meta)).catch(error => { if (create || !missing(error)) throw error; });
  if (!root) return;
  const base = join(root, "rymoux-files");
  if (!await directory(base, !!create)) return;
  if (create) {
    for (const [name, content] of ignores) {
      await writeFile(join(base, name), content, { flag: "wx" }).catch((e: NodeJS.ErrnoException) => { if (e.code !== "EEXIST") throw e; });
    }
  }
  const path = join(root, meta.fileArea);
  if (create === "exclusive") { await mkdir(path, { mode: 0o700 }); return path; }
  if (await directory(path, create)) return path;
}

export async function prepareArea(store: Store, meta: SessionMeta, part?: "uploads" | "figures") {
  const folder = await areaDirectory(store, meta, true);
  if (folder) {
    for (const name of ["uploads", "figures", "output", "tmp"]) await directory(join(folder, name), part === name);
  }
}

async function inventory(root: string, target?: string) {
  const entries: string[] = [];
  async function visit(dir: string) {
    for (const e of await readdir(join(root, dir), { withFileTypes: true })) {
      const name = join(dir, e.name), path = join(root, name);
      if (e.isSymbolicLink() || system.key(await realpath(path)) !== system.key(path)) throw invalid();
      if (e.isDirectory()) {
        if (target) await mkdir(join(target, name));
        entries.push("d:" + name);
        await visit(name);
      } else if (e.isFile()) {
        if (target) await copyFile(path, join(target, name), constants.COPYFILE_EXCL);
        const hash = createHash("sha256");
        for await (const chunk of createReadStream(path)) hash.update(chunk);
        entries.push(hash.digest("hex") + ":" + name);
      } else throw invalid();
    }
  }
  await visit("");
  return JSON.stringify(entries.sort());
}

// The main session owns the files. Side tabs only need a change of working directory.
// Detaching leaves the project intact. When the whole project is to be recycled, do that
// only after the private copies and every session record have been verified and saved.
export async function relocate(store: Store, originals: SessionMeta[], updated: SessionMeta[], recycleProject?: () => Promise<void>) {
  const copies: { source: string; target: string; digest: string; created: boolean; move: boolean }[] = [];
  let saved = 0;
  try {
    for (let i = 0; i < originals.length; i++) {
      const old = originals[i], next = updated[i];
      if (!old.fileArea || old.parentId) continue;
      if (!next.cwd) await mkdir(store.workspace(next), {recursive: true, mode: 0o700});
      const source = await areaDirectory(store, old);
      if (!source) continue;
      const root = await realpath(store.workspace(next));
      const rel = relative(source, root);
      if (!rel || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep))) throw invalid();
      const existing = await areaDirectory(store, next);
      if (existing) {
        // Reattaching to a project previously detached is safe only if both copies still agree.
        if (system.turnReview && !old.cwd && next.cwd) {
          const digest = await inventory(source);
          if (digest === await inventory(existing)) {
            copies.push({ source, target: existing, digest, created: false, move: true });
            continue;
          }
        }
        throw new FileError("目标项目已有同名会话文件夹，未覆盖");
      }
      const target = await areaDirectory(store, next, "exclusive");
      if (!target) throw invalid();
      const copy = { source, target, digest: "", created: true, move: !system.turnReview || !!next.cwd };
      copies.push(copy);
      copy.digest = await inventory(source, target);
      if (copy.digest !== await inventory(target)) throw new FileError("文件核对失败，已取消移动");
    }
    for (const meta of updated) { await store.save(meta); saved++; }
    for (const {source, target, digest, move} of copies) {
      if (digest !== await inventory(source) || (system.turnReview && digest !== await inventory(target)))
        throw new FileError("文件核对失败，已取消移动");
      if (move) await system.trashFolder(source);
    }
    if (recycleProject) await recycleProject();
  } catch (error) {
    for (const {source, target} of copies) {
      if (!await directory(source, false)) {
        await mkdir(source);
        if (await inventory(target, source) !== await inventory(source)) throw new FileError("文件核对失败，已取消移动");
      }
    }
    for (const meta of originals.slice(0, saved)) await store.save(meta);
    for (const {target, created} of copies) if (created) await system.trashFolder(target);
    throw error;
  }
}
