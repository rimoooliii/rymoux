// MEM1: the model reads the original conversations instead of summaries. Two read-only tools, offered to every agent
// that can take MCP tools (main sessions, side sessions and workers) and never confirmed:
//   search_history  finds passages (current project by default, this conversation with its side sessions, or all),
//                   matched like the sidebar's search (see match.ts), and returns titles, dates, ids and short
//                   excerpts, and the user's collected cards that match;
//   read_history    returns the original messages around a hit, or a whole conversation page by page.
// What they return is capped, so a call never floods the model's context.
import { realpath } from "node:fs/promises";
import { system } from "../system/index.js";
import { reportLabel } from "./handoff.js";
import { library } from "./knowledge.js";
import { matchesAll, passages, searchTerms, type Span } from "./match.js";
import { cardText } from "./search.js";
import type { Store } from "./store.js";
import type { Message, SessionMeta } from "./types.js";

export class HistoryError extends Error {}
const searchCap = 6_000, readCap = 12_000;
const date = (value?: string) => value ? value.slice(0, 10) : "";
const speaker = (message: Message, names: Record<string, string>) => message.origin === "delegation" ? reportLabel
  : message.role === "user" ? "用户" : ["助手", names[message.runtimeId ?? ""] ?? message.runtimeId, message.model].filter(Boolean).join("·");

async function projectOf(meta: SessionMeta) {
  return meta.worktree && !meta.worktree.removed ? meta.worktree.repoRoot : meta.cwd ? await realpath(meta.cwd).catch(() => meta.cwd) : undefined;
}
/** The main conversation a session belongs to (itself, or the parent of a side session or worker). */
const conversationOf = (meta: SessionMeta) => meta.kind === "side" && meta.parentId ? meta.parentId : meta.id;

const shown = (text: string, spans: Span[]) => {
  const parts = passages(spans, text.length, 80, 120);
  return (parts[0]?.[0] ? "…" : "") + parts.map(([from, to]) => text.slice(from, to).replace(/\s+/g, " ")).join(" … ") + ((parts.at(-1)?.[1] ?? 0) < text.length ? "…" : "");
};

export async function searchHistory(store: Store, caller: string, input: unknown, exclude?: string) {
  const body = (input ?? {}) as { query?: unknown; scope?: unknown; limit?: unknown };
  const query = typeof body.query === "string" ? body.query.trim() : "";
  if (!query) throw new HistoryError("query 不能为空");
  const scope = body.scope === "all" || body.scope === "session" ? body.scope : "project";
  const limit = Math.min(20, Math.max(1, Number(body.limit) || 10));
  const me = await store.get(caller);
  if (!me) throw new HistoryError("找不到调用的会话");
  const project = await projectOf(me);
  const conversation = conversationOf(me);
  const inScope = new Set<string>();
  for (const meta of await store.list()) {
    if (scope === "session" ? conversationOf(meta) !== conversation : scope === "project" ? await projectOf(meta) !== project : false) continue;
    inScope.add(meta.id);
  }
  const terms = searchTerms(query);
  const names = Object.fromEntries((await store.settings()).runtimes.map(({ id, label }) => [id, label]));
  const hits: { session_id: string; title: string; kind: string; date: string; message_id?: string; seq?: number; speaker?: string; excerpt: string }[] = [];
  let total = 0, size = 0;
  for (const { meta, title, lines } of await store.find(terms, ({ id }) => inScope.has(id))) {
    const found = lines.filter(({ id }) => id !== exclude);
    // A conversation found by its title alone is one hit, without a message.
    const named = !lines.length;
    total += named ? 1 : found.length;
    if ((!named && !found.length) || hits.length >= limit || size > searchCap) continue;
    const base = { session_id: meta.id, title, kind: meta.worker ? "worker" : meta.kind === "side" ? "侧栏" : "主会话" };
    if (named) { hits.push({ ...base, date: date(meta.updatedAt), excerpt: "（会话标题符合）" }); size += 120; continue; }
    const messages = new Map((await store.messages(meta.id)).map((message) => [message.id, message]));
    for (const line of found) {
      if (hits.length >= limit || size > searchCap) break;
      const message = messages.get(line.id);
      const excerpt = shown(line.text, line.spans);
      size += excerpt.length + 120;
      hits.push({ ...base, date: date(message?.createdAt ?? meta.updatedAt),
        message_id: line.id, seq: line.seq, speaker: message ? speaker(message, names) : line.role === "user" ? "用户" : "助手", excerpt });
    }
  }
  // Cards the user collected from these conversations; whether the user has checked one is said with it.
  const cards = (await library(store)).cards.filter((card) => (scope === "all" || inScope.has(card.sessionId)) && matchesAll(terms, cardText(card))).slice(0, 5)
    .map((card) => ({ card: card.title, checked: card.verified ? "已核对" : "未核对", source: card.source, session_id: card.sessionId, message_id: card.messageId, excerpt: card.text.slice(0, 300) }));
  return { scope, query, total, hits, ...(cards.length && { cards }),
    note: hits.length || cards.length ? "用 read_history（session_id、message_id）读命中位置前后的原文后再回答，并注明出处：会话标题、日期和消息序号。cards 是用户收藏的卡片，未核对的不要当作已确认的结论。" : "没有找到；可减少或换几个词、改用 scope=all，或按 TeX 源码搜公式。" };
}

export async function readHistory(store: Store, caller: string, input: unknown) {
  const body = (input ?? {}) as { session_id?: unknown; message_id?: unknown; before?: unknown; after?: unknown; from_seq?: unknown; start?: unknown };
  const me = await store.get(caller);
  if (!me) throw new HistoryError("找不到调用的会话");
  const id = typeof body.session_id === "string" && body.session_id.trim() && body.session_id !== "current" ? body.session_id.trim() : caller;
  const meta = await store.get(id).catch(() => undefined);
  if (!meta) throw new HistoryError("没有编号为 " + id + " 的会话");
  const names = Object.fromEntries((await store.settings()).runtimes.map(({ id: runtime, label }) => [runtime, label]));
  const messages = (await store.messages(id)).filter(({ superseded }) => !superseded);
  const skip = Math.max(0, Number(body.start) || 0);
  let from = 0, to = messages.length;
  if (typeof body.message_id === "string" && body.message_id) {
    const index = messages.findIndex(({ id: message }) => message === body.message_id);
    if (index < 0) throw new HistoryError("会话里没有这条消息");
    // A continuation offsets the hit itself, never the preceding question.
    from = system.turnReview && skip ? index : Math.max(0, index - Math.min(6, Math.max(0, Number(body.before ?? 2) || 0)));
    to = Math.min(messages.length, index + 1 + Math.min(6, Math.max(0, Number(body.after ?? 2) || 0)));
  } else if (body.from_seq !== undefined) {
    const first = messages.findIndex(({ seq }) => (seq ?? 0) >= Number(body.from_seq));
    from = first < 0 ? (system.turnReview ? messages.length : 0) : first;
  }
  const out: { seq?: number; message_id: string; speaker: string; date: string; text: string; truncated?: string }[] = [];
  let size = 0, next: number | undefined;
  for (let i = from; i < to; i++) {
    const message = messages[i];
    const text = i === from && skip ? message.content.slice(skip) : message.content;
    const room = readCap - size;
    if (room <= 200 && out.length) { next = message.seq; break; }
    const cut = text.length > room;
    const offset = system.turnReview && i !== from ? 0 : skip;
    out.push({ seq: message.seq, message_id: message.id, speaker: speaker(message, names), date: date(message.createdAt), text: cut ? text.slice(0, room) : text,
      ...(cut && { truncated: `这条消息较长，已截取；用 message_id 同一条、start=${offset + room} 继续读` }) });
    size += Math.min(text.length, room);
    if (cut) { next = i + 1 < to ? messages[i + 1].seq : undefined; break; }
  }
  const sides = meta.kind !== "side" ? (await store.list()).filter((side) => side.parentId === meta.id).map((side) => ({ session_id: side.id, title: side.title, kind: side.worker ? "worker" : "侧栏" })) : [];
  return { session_id: meta.id, title: meta.title, kind: meta.worker ? "worker" : meta.kind === "side" ? "侧栏" : "主会话", messages: out,
    ...(next !== undefined && { next_from_seq: next }), ...(sides.length && { side_sessions: sides }),
    note: "引用时注明：会话「" + meta.title + "」、日期和消息序号（seq）。" };
}
