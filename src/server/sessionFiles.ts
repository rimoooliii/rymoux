import { constants } from "node:fs";
import { copyFile, lstat, readFile, realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { referencedPaths } from "./conversation.js";
import { accessibleFile, attachmentDirectory, FileError } from "./files.js";
import { Conflict } from "./runner.js";
import { missing, type Store } from "./store.js";
import type { SessionMeta } from "./types.js";

// Check the whole family for conflicts before copying any file or changing any cwd.
export async function copySessionFiles(store: Store, sessions: SessionMeta[], cwd?: string) {
  const pending = new Map<string, { root: string; path: string; source: string }>();
  for (const session of sessions) {
    const local = store.sessionDir(session.id);
    const from = session.cwd ?? local;
    const root = await realpath(cwd ?? local);
    const paths = new Set<string>();
    for (const message of await store.messages(session.id, true)) {
      for (const file of message.attachments ?? []) paths.add(file.path);
      for (const path of message.figures ?? []) paths.add(path);
      for (const path of referencedPaths(from, message.content)) {
        if (/\.(png|jpe?g|gif|webp|svg)$/i.test(path)) paths.add(path);
      }
    }
    for (const path of paths) {
      const source = await accessibleFile(from, path).catch((error) => {
        if (!missing(error) && !(error instanceof FileError)) throw error;
      });
      if (!source) continue; // A broken or external reference is not a workspace file.
      const target = join(root, path);
      const conflict = () => new Conflict(`无法移动，目标项目中已有不同内容的同名文件或目录：${path}`);
      let existing = pending.get(target)?.source;
      let current = root;
      for (const part of path.split("/")) {
        current = join(current, part);
        const info = await lstat(current).catch((error) => { if (!missing(error)) throw error; });
        if (!info) break;
        if (current === target ? !info.isFile() : !info.isDirectory()) throw conflict();
        if (current === target) existing = target;
      }
      if (existing) {
        if (source.absolute !== existing && !(await readFile(source.absolute)).equals(await readFile(existing))) throw conflict();
      } else pending.set(target, { root, path, source: source.absolute });
    }
  }
  for (const { root, path, source } of pending.values()) {
    const folder = await attachmentDirectory(root, dirname(path));
    await copyFile(source, join(folder, basename(path)), constants.COPYFILE_EXCL);
  }
}
