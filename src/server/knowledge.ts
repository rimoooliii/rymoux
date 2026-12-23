import { randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, realpath, rm, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { FileError } from "./files.js";
import { read, save } from "./memory.js";
import type { Store } from "./store.js";

export type CardKind = "文字" | "公式" | "图片";
export interface CardSource { sessionId: string; messageId: string; kind: CardKind }
export interface CardFields extends CardSource {
  title: string; topic: string; tags: string[]; verified: boolean; links: string[]; text: string;
}
export interface Card extends CardFields { id: string; created: string; source: string; hash: string }
export type CardInput = CardFields & { id?: string; hash?: string; png?: string };
const uuid = (id: unknown) => typeof id === "string" && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
const line = (s: unknown) => typeof s === "string" && !!s.trim() && !/[\x00-\x1f]/.test(s);
const prefix = "<!-- rymoux-card ";
const separator = "\n<!-- /rymoux-card -->\n";
function validate(card: CardFields) {
  if (!card || !uuid(card.sessionId) || !uuid(card.messageId) || !["文字","公式","图片"].includes(card.kind)
    // MEM1: one click saves a card; topic and tags are optional and can be added later.
    || !line(card.title) || (card.topic !== "" && !line(card.topic)) || !Array.isArray(card.tags) ||
    !card.tags.every(t => line(t) && /^[\p{L}\p{M}\p{N}_/-]+$/u.test(t)) ||
    !Array.isArray(card.links) || !card.links.every(uuid) || typeof card.verified !== "boolean" ||
    typeof card.text !== "string" || (!card.text.trim() && card.kind !== "图片"))
    throw new FileError("卡片需要标题和内容；标签只用文字、数字、下划线、短横线或斜线");
}
export async function libraryRoot(store: Store) {
  const path = join(await realpath(store.root), "knowledge");
  await mkdir(path, { recursive: true, mode: 0o700 });
  if (!(await lstat(path)).isDirectory() || await realpath(path) !== path) throw new FileError("收藏文件夹不能是链接");
  return path;
}
async function getCard(root: string, id: string): Promise<Card> {
  if (!uuid(id)) throw new FileError("无效卡片");
  const file = await read(root, id + ".md");
  if (!file) throw new FileError("卡片不存在");
  const raw = file.text.replaceAll("\r\n", "\n");
  const split = raw.indexOf(separator);
  if (!raw.startsWith(prefix) || split < 0) throw new FileError("卡片元数据已移除");
  const data = JSON.parse(raw.slice(prefix.length, raw.indexOf(" -->\n")));
  const card = { ...data, text: raw.slice(split + separator.length).trim(), id, hash: file.hash };
  validate(card);
  if (!line(card.source) || !line(card.created)) throw new FileError("卡片来源无效");
  return card;
}
export async function library(store: Store) {
  const root = await libraryRoot(store);
  const cards: Card[] = [], skipped: string[] = [];
  for (const file of await readdir(root)) {
    if (!file.endsWith(".md") || !uuid(file.slice(0,-3))) continue;
    try { cards.push(await getCard(root, file.slice(0,-3))); }
    catch (e) {
      // Deleted since the folder was listed.
      if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
      if (!(e instanceof FileError || e instanceof SyntaxError)) throw e;
      skipped.push(file);
    }
  }
  return { cards: cards.sort((a,b) => b.created.localeCompare(a.created)), skipped };
}
const pngSignature = Buffer.from([137,80,78,71,13,10,26,10]);
export async function picture(store: Store, id: string) {
  const root = await libraryRoot(store);
  if ((await getCard(root, id)).kind !== "图片") throw new FileError("卡片没有图片");
  const path = join(root, id + ".png");
  const stat = await lstat(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 16 * 1024 * 1024) throw new FileError("图片文件不可用");
  const bytes = await readFile(path);
  if (!bytes.subarray(0,8).equals(pngSignature)) throw new FileError("图片格式无效");
  return bytes;
}
const escapeLabel = (s: string) => s.replace(/[\\[\]()!*_\x60<>#]/g, "\\$&");

export async function writeCard(store: Store, input: CardInput) {
  validate(input);
  const root = await libraryRoot(store);
  const old = input.id ? await getCard(root, input.id) : undefined;
  if (old && (input.hash !== old.hash || input.sessionId !== old.sessionId || input.messageId !== old.messageId || input.kind !== old.kind))
    throw new FileError("卡片已变化，请重新打开");
  const { sessionId, messageId, kind, title, topic, verified } = input;
  const id = old?.id ?? randomUUID();
  let source = old?.source;
  if (!source) {
    const session = await store.get(sessionId);
    const message = session && (await store.messages(sessionId)).find(m => m.id === messageId);
    if (!session || !message) throw new FileError("原消息不存在");
    source = session.title.replace(/[\x00-\x1f]/g, " ") + " · " + message.seq;
  }
  const tags = [...new Set(input.tags)], links = [...new Set(input.links)].filter(link => link !== id);
  const refs = [];
  for (const link of links) refs.push("[" + escapeLabel((await getCard(root, link)).title) + "](" + link + ".md)");
  const data = { sessionId, messageId, kind, source, title, topic, tags, verified, links, created: old?.created ?? new Date().toISOString() };
  const header = [
    prefix + JSON.stringify(data).replaceAll("<","\\u003c").replaceAll(">","\\u003e") + " -->",
    "# " + escapeLabel(title),
    [topic && escapeLabel(topic), verified ? "已核对" : "未核对", ...tags.map(t => "#" + t)].filter(Boolean).join(" · "),
    "[回到原对话 · " + escapeLabel(source) + "](" + (process.env.RYMOUX_URL_SCHEME || "rymoux") + "://message/" + sessionId + "/" + messageId + ")",
    refs.length ? "关联　" + refs.join(" · ") : "",
    kind === "图片" ? "![图片](" + id + ".png)" : "",
  ].filter(Boolean).join("\n\n");
  const text = header + separator + "\n" + input.text.trim() + "\n";
  const path = join(root, id + ".png");
  const image = !old && kind === "图片";
  if (image) {
    if (typeof input.png !== "string" || !input.png.startsWith("data:image/png;base64,")) throw new FileError("需要 PNG 图片");
    const png = Buffer.from(input.png.slice(22), "base64");
    if (!png.subarray(0,8).equals(pngSignature) || png.length > 16 * 1024 * 1024) throw new FileError("需要 16 MB 以内的 PNG 图片");
    await writeFile(path, png, { flag: "wx", mode: 0o600 });
  }
  try { await save(root, id + ".md", text, old?.hash ?? null); }
  catch (e) { if (image) await unlink(path); throw e; }
  return { id, hash: (await getCard(root, id)).hash };
}

/** Takes back a card just collected; one changed since then stays. */
export async function removeCard(store: Store, id: string, hash?: string) {
  const root = await libraryRoot(store);
  const card = await getCard(root, id);
  if (card.hash !== hash) throw new FileError("卡片已变化，没有撤销");
  await unlink(join(root, id + ".md"));
  if (card.kind === "图片") await rm(join(root, id + ".png"), { force: true });
}
