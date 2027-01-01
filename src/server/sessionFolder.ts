// Where a conversation keeps its own material: rymoux-files/<date>-<first 6 of its id>/ in its working folder, with
// uploads/, figures/, output/ and tmp/ made when needed; side conversations use their main one's. rymoux-files/shared/
// holds what the whole project uses. The path is settled once, before the first turn, and never follows the title: old
// messages and the agents' own sessions keep pointing at it. Conversations from before (without a `folder`) stay as they
// were.
import { mkdir, readdir, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { filesRoot, sharedFolder } from "./codeFiles.js";
import type { Store } from "./store.js";
import type { SessionMeta } from "./types.js";

export { filesRoot, sharedFolder };
const two = (value: number) => String(value).padStart(2, "0");
const nameFor = (meta: SessionMeta, now = new Date()) => `${filesRoot}/${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${meta.id.slice(0, 6)}`;

/** The folder a session uses, or undefined for one from before. */
export async function folderOf(store: Store, meta: SessionMeta) {
  return meta.parentId ? (await store.get(meta.parentId))?.folder : meta.folder;
}
/** Settles the folder of a conversation that has not begun; `meta` itself is changed, and saved. */
export async function settleFolder(store: Store, meta: SessionMeta) {
  const main = meta.parentId ? await store.get(meta.parentId) : meta;
  if (!main || main.folder || main.replyRules || (await store.messages(main.id, true)).length) return main?.folder;
  main.folder = nameFor(main);
  await store.save(main);
  return main.folder;
}

/** Keeps the conversations' folders out of project-wide searches and of Git's status, while a search in one of them, or
 * in shared/, still works ("*" would hide them from that too). In place before the first file: an agent may commit all it sees. */
export async function guardFolders(root: string) {
  const folder = join(root, filesRoot);
  await mkdir(folder, { recursive: true });
  for (const [name, text] of [[".ignore", "/*/\n!/shared/\n"], [".gitignore", "/*/\n/.gitignore\n/.ignore\n"]]) {
    await writeFile(join(folder, name), text, { flag: "wx" }).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
  }
}

/** Takes the rules away again when there is nothing for them to guard. */
export async function unguardFolders(root: string) {
  const folder = join(root, filesRoot);
  if ((await readdir(folder).catch(() => [""])).some((name) => name !== ".ignore" && name !== ".gitignore")) return;
  for (const name of [".ignore", ".gitignore"]) await rm(join(folder, name), { force: true });
  await rmdir(folder);
}

/** Whether a file made during a turn can be this conversation's delivery: not another conversation's, nor uploaded,
 * shared or intermediate. */
export function ownFile(path: string, folder?: string) {
  if (path !== filesRoot && !path.startsWith(filesRoot + "/")) return true;
  if (!folder || !path.startsWith(folder + "/")) return false;
  return !/^(?:uploads|tmp)(?:\/|$)/.test(path.slice(folder.length + 1));
}
/** Another conversation's file: not shown among this one's results. */
export const othersFile = (path: string, folder?: string) => path.startsWith(filesRoot + "/") && !path.startsWith(sharedFolder + "/") && !(folder && path.startsWith(folder + "/"));

export async function sizeOf(folder: string): Promise<{ files: number; bytes: number }> {
  let files = 0, bytes = 0;
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) { const inside = await sizeOf(path); files += inside.files; bytes += inside.bytes; }
    else { files++; bytes += entry.isFile() ? await stat(path).then(({ size }) => size, () => 0) : 0; }
  }
  return { files, bytes };
}
