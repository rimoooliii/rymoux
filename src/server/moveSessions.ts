// Moving conversations to another folder (or out of any): their own files go with them under the same relative paths, so
// that everything the messages name still opens. All or nothing: until the last step a failure leaves the conversations
// where they were and clears what was copied. The project's own files never move; what a conversation mentions of them is
// told to the user before, and to its agent afterwards.
import { constants, type Stats } from "node:fs";
import { copyFile, lstat, mkdir, readdir, readlink, realpath, rm, rmdir, stat, symlink, utimes } from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";
import { inlineCode, referencedPaths } from "./conversation.js";
import { FileError, resolveWithin, sameContent } from "./files.js";
import { Conflict } from "./runner.js";
import { filesRoot, guardFolders, sharedFolder, unguardFolders } from "./sessionFolder.js";
import type { Store } from "./store.js";
import type { Message, SessionMeta } from "./types.js";

/** What a conversation's messages name in its working folder: attachments, figures, deliveries, links, and paths in `code`. */
function mentioned(root: string, messages: Message[]) {
  const paths = new Set<string>();
  for (const message of messages) {
    for (const file of message.attachments ?? []) paths.add(file.path);
    for (const path of [...message.figures ?? [], ...message.files ?? []]) if (!isAbsolute(path)) paths.add(path);
    for (const path of referencedPaths(root, message.content)) paths.add(path);
    for (const path of inlineCode(root, message.content)) paths.add(path);
  }
  return paths;
}
interface Copy { from: string; to: string; link?: string; info: Stats }
/** One conversation on its way. `folder`: its own folder, when it is a main one's to bring. */
interface Move { session: SessionMeta; from: string; to: string; folder?: string; messages: Message[]; left: Set<string> }
interface Plan { moves: Move[]; copies: Copy[] }

async function* below(folder: string, skip: string): AsyncGenerator<string> {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (path === skip) continue;
    if (entry.isDirectory()) yield* below(path, skip);
    else if (entry.isFile() || entry.isSymbolicLink()) yield path;
  }
}
const isFile = (path: string) => stat(path).then((info) => info.isFile(), () => false);
const exists = (path: string) => lstat(path).then(() => true, () => false);

/** What moving these conversations (main ones with their side ones) takes along, and what it leaves. */
async function planMove(store: Store, sessions: SessionMeta[], target?: string): Promise<Plan> {
  const moves: Move[] = [], copies: Copy[] = [], claimed = new Map<string, string>();
  for (const session of sessions) {
    const parent = session.parentId ? sessions.find(({ id }) => id === session.parentId) ?? await store.get(session.parentId) : undefined;
    const folder = (parent ?? session).folder;
    // Without a working folder each conversation, a side one too, works in its own folder in Rymoux's data.
    const from = await realpath(session.cwd ?? store.sessionDir(session.id)), to = await realpath(target ?? store.sessionDir(session.id));
    const messages = await store.messages(session.id, true), left = new Set<string>();
    // A side conversation in the main one's working folder shares its files there; elsewhere it has its own.
    const whole = Boolean(folder) && (!session.parentId || !session.cwd);
    moves.push({ session, from, to, messages, left, ...(whole && { folder }) });
    if (from === to) continue;
    /** False when something else is already there under that name. */
    const take = async (path: string, source = join(from, path)) => {
      const goal = join(to, path), info = await lstat(source), other = claimed.get(goal);
      if (other !== undefined) return other === source || (info.isFile() && await isFile(other) && await sameContent(source, other));
      // A folder on the way that is a file, or a link that leads elsewhere, is no place for it.
      for (let folder = dirname(goal); folder !== to; folder = dirname(folder)) {
        const there = await lstat(folder).catch(() => undefined);
        if (there && !there.isDirectory()) return false;
      }
      if (await exists(goal)) return info.isFile() && (await lstat(goal)).isFile() && await sameContent(source, goal);
      claimed.set(goal, source);
      copies.push({ from: source, to: goal, info, ...(info.isSymbolicLink() && { link: await readlink(source) }) });
      return true;
    };
    const must = async (path: string, source?: string) => {
      if (!await take(path, source)) throw new Conflict(`无法移动，目标项目中已有不同内容的同名文件或目录：${path}`);
    };
    if (whole && await exists(join(from, folder!))) {
      for await (const file of below(join(from, folder!), join(from, folder!, "tmp"))) await must(relative(from, file));
    }
    // What a conversation from before was given or drew goes along, as it always has; what it delivered as well.
    const own = new Set<string>(), delivered = new Set<string>();
    if (!folder) for (const message of messages) {
      for (const file of message.attachments ?? []) own.add(file.path);
      for (const path of message.figures ?? []) own.add(path);
      for (const path of referencedPaths(from, message.content)) if (/\.(?:png|jpe?g|gif|webp|svg)$/i.test(path)) own.add(path);
      for (const path of message.files ?? []) if (!isAbsolute(path)) delivered.add(path);
    }
    // (Its intermediate files stay, but for those it names.)
    for (const path of mentioned(from, messages)) {
      // A broken or outside reference is nothing that could stay behind.
      const file = await resolveWithin(from, path).catch((error) => { if (error instanceof FileError || ["ENOENT", "ENOTDIR"].includes(error.code)) return undefined; throw error; });
      if (!file || !await isFile(file)) continue;
      if (own.has(path) || (folder && path.startsWith(folder + "/"))) await must(path, file);
      else if (!((path.startsWith(sharedFolder + "/") || delivered.has(path)) && await take(path, file))) left.add(path);
    }
  }
  return { moves, copies };
}

/** For the question before a move. */
export async function previewMove(store: Store, sessions: SessionMeta[], target?: string) {
  const { moves, copies } = await planMove(store, sessions, target);
  return { files: copies.length, bytes: copies.reduce((sum, { info }) => sum + info.size, 0), left: [...new Set(moves.flatMap(({ left }) => [...left]))].sort() };
}

export interface HowToMove {
  /** Puts away the folders that were copied. Absent: they stay. `whole`: the project goes with them. */
  trash?: (folders: string[]) => Promise<void>;
  whole?: string;
  /** The number of the last hand edit in a folder, from which a conversation goes on there. */
  edits: (root: string) => Promise<number>;
}
export async function moveSessions(store: Store, sessions: SessionMeta[], target: string | undefined, how: HowToMove) {
  const { moves, copies } = await planMove(store, sessions, target);
  const made: string[] = [], folders: string[] = [], back: (() => Promise<unknown>)[] = [];
  const directory = async (path: string) => {
    if (await exists(path)) return;
    await directory(dirname(path));
    await mkdir(path);
    folders.push(path);
  };
  try {
    for (const { from, to, link, info } of copies) {
      await directory(dirname(to));
      if (link !== undefined) { await symlink(link, to); made.push(to); continue; }
      await copyFile(from, to, constants.COPYFILE_EXCL).catch((error) => { if (error.code !== "EEXIST") made.push(to); throw error; });
      made.push(to);
      await utimes(to, info.atime, info.mtime);
    }
    for (const { from, to, link } of copies) {
      if (link === undefined && (await stat(to)).size !== (await stat(from)).size) throw new Error("复制后的文件和原来的不一致，会话没有移动");
    }
    // The conversations now live in the new folder; each step knows how to go back.
    for (const { session, from, to, left, messages } of moves) {
      if (from === to) continue;
      const next: SessionMeta = { ...session, cwd: target, editsSeen: await how.edits(to) };
      // Told to every conversation that has begun. One moved again before its next message names the folder its files are left in.
      delete next.moved;
      if (messages.length && !session.worker && session.moved?.from !== to) next.moved = { from: session.moved?.from ?? from, left: [...new Set([...session.moved?.left ?? [], ...left])].sort() };
      back.push(() => store.save(session));
      await store.save(next);
    }
    if (how.trash) {
      const rest = (await store.list()).filter(({ id }) => !sessions.some((session) => session.id === id));
      const done = how.whole ? [how.whole] : [];
      if (!how.whole) for (const { folder, from, to } of moves) {
        // Another conversation there may still open files of this one.
        if (folder && from !== to && await exists(join(from, folder)) && !await namedBy(store, rest, from, folder)) done.push(join(from, folder));
      }
      if (done.length) await how.trash(done).catch(async (error) => {
        // Once one of them is gone there is no going back; everything is in the new place, the others merely stay.
        if ((await Promise.all(done.map(exists))).every(Boolean)) throw error;
      });
    }
  } catch (error) {
    for (const undo of back.reverse()) await undo();
    for (const path of made) await rm(path, { force: true });
    for (const path of folders.reverse()) await rmdir(path).catch(() => {});
    throw error;
  }
  for (const { session, from } of moves) if (session.cwd && await exists(from)) await unguardFolders(from);
  if (target && copies.some(({ to }) => to.includes("/" + filesRoot + "/"))) await guardFolders(target);
}
/** Whether any of these conversations, working in `root`, mentions the folder. */
export async function namedBy(store: Store, sessions: SessionMeta[], root: string, folder: string) {
  for (const session of sessions) {
    if (!session.cwd || await realpath(session.cwd).catch(() => session.cwd) !== root) continue;
    if ((await store.messages(session.id, true)).some((message) => JSON.stringify([message.content, message.attachments, message.files, message.figures]).includes(folder))) return true;
  }
  return false;
}
