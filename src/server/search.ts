// UX19: what the sidebar's search shows: collected cards first, then messages grouped by conversation. Excerpts are the
// words as read, without Markdown; a formula is a piece of its own, which the page typesets.
import type { Root, RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { inkMarkdown } from "../web/ink.js";
import { isolateDisplayMath } from "../web/displayMath.js";
import { plainLayers } from "../web/layers.js";
import { library } from "./knowledge.js";
import { locate, matchesAll, passages, searchTerms, type Span, type Term } from "./match.js";
import type { Store } from "./store.js";
import type { Message } from "./types.js";

export interface Piece { text?: string; tex?: string; hit?: boolean }
export interface SearchHit { messageId: string; role: Message["role"]; seq?: number; excerpt: Piece[] }
export interface SearchGroup { sessionId: string; parentId?: string; title: Piece[]; total: number; hits: SearchHit[] }
export interface CardHit { id: string; title: Piece[]; verified: boolean; excerpt: Piece[] }
export interface SearchResult { groups: SearchGroup[]; cards: CardHit[]; messages: number; sessions: number }

const perPage = 20, perGroup = 3;
const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);
/** Stands for a formula in the plain text; its TeX is in `formulas`, in order. */
const slot = "\uFFFC";

function plain(source: string) {
  const text = source.replaceAll(slot, " ").replace(/(?<!`)RYMOUX_TITLE[:：][^\n]*(?:\n|$)/, "\n\n").replace(/^[ \t]*:remember\[.*\][ \t]*$/gm, "")
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, tex: string) => "$" + tex.trim() + "$").replace(/\\\[([\s\S]*?)\\\]/g, (_, tex: string) => "$$" + tex.trim() + "$$");
  const formulas: string[] = [];
  let flat = "";
  const formula = (tex: string) => { formulas.push(tex); flat += slot; };
  function walk(node: Root | RootContent) {
    if (node.type === "inlineMath" || node.type === "math") formula(node.value);
    // An environment written without dollar signs is still formula source.
    else if (node.type === "text") node.value.split(/(\\begin\{([A-Za-z]+\*?)\}[\s\S]*?\\end\{\2\})/).forEach((part, index) => {
      if (index % 3 === 0) flat += part; else if (index % 3 === 1) formula(part);
    });
    else if (node.type === "inlineCode" || node.type === "code") flat += node.value;
    else if (node.type === "image") flat += node.alt ?? "";
    else if ("children" in node) for (const child of node.children) walk(child);
    // Blocks and table cells are apart on the page; words inside a paragraph are not.
    if (!["text", "inlineMath", "inlineCode", "emphasis", "strong", "delete", "link"].includes(node.type)) flat += " ";
  }
  walk(parser.parse(isolateDisplayMath(inkMarkdown(plainLayers(text), "plain"))));
  return { flat: flat.replace(/\s+/g, " ").trim(), formulas };
}

/** Every place in the plain text where a word of the query is; a formula counts as one place. */
function places(terms: Term[], flat: string, formulas: string[]) {
  return terms.map((term) => {
    const spans: Span[] = [];
    if (!term.tex) {
      const lower = flat.toLocaleLowerCase();
      for (let at = lower.indexOf(term.value); at >= 0; at = lower.indexOf(term.value, at + term.value.length)) spans.push([at, at + term.value.length]);
    }
    let at = -1;
    for (const tex of formulas) {
      at = flat.indexOf(slot, at + 1);
      if (locate(term, tex)) spans.push([at, at + 1]);
    }
    return spans.sort((a, b) => a[0] - b[0]);
  });
}

function pieces(terms: Term[], source: string): Piece[] {
  const { flat, formulas } = plain(source);
  const found = places(terms, flat, formulas);
  const first = found.flatMap((spans) => spans.slice(0, 1));
  const parts: Span[] = first.length ? passages(first, flat.length, 20, 44) : [[0, Math.min(flat.length, 80)]];
  const hits = found.flat();
  const result: Piece[] = [];
  let formula = 0;
  for (let at = 0, part = 0; at < flat.length && part < parts.length; at++) {
    const isFormula = flat[at] === slot;
    const tex = isFormula ? formulas[formula++] : undefined;
    const [from, to] = parts[part];
    if (at < from) continue;
    if (at === from && from > 0) result.push({ text: part ? " … " : "…" });
    const hit = hits.some(([start, end]) => at >= start && at < end);
    const last = result.at(-1);
    if (tex !== undefined) result.push({ tex, ...(hit && { hit }) });
    else if (last?.text !== undefined && Boolean(last.hit) === hit && at > from) last.text += flat[at];
    else result.push({ text: flat[at], ...(hit && { hit }) });
    if (at === to - 1) part++;
  }
  if (parts.length && parts.at(-1)![1] < flat.length) result.push({ text: "…" });
  return result;
}

/** A title is plain text already: only the query's words are marked in it. */
function titlePieces(terms: Term[], title: string): Piece[] {
  const marks = terms.flatMap((term) => { const span = locate(term, title); return span ? [span] : []; });
  const result: Piece[] = [];
  let cursor = 0;
  for (const [start, end] of passages(marks, title.length, 0, 0)) {
    if (start > cursor) result.push({ text: title.slice(cursor, start) });
    result.push({ text: title.slice(start, end), hit: true });
    cursor = end;
  }
  if (cursor < title.length) result.push({ text: title.slice(cursor) });
  return result;
}

/** One page of conversations with their latest matches; with `session`, all the matches of that one. */
export async function searchAll(store: Store, query: string, { offset = 0, session }: { offset?: number; session?: string } = {}): Promise<SearchResult> {
  const terms = searchTerms(query);
  const found = await store.find(terms, session ? (meta) => meta.id === session : undefined);
  const groups = found.slice(offset, offset + perPage).map(({ meta, title, lines }) => ({
    sessionId: meta.id, parentId: meta.parentId, title: titlePieces(terms, title), total: lines.length,
    hits: (session ? lines : lines.slice(0, perGroup)).map(({ id, role, seq, text }) => ({ messageId: id, role, seq, excerpt: pieces(terms, text) })),
  }));
  const cards = session || offset || !terms.length ? [] : (await library(store)).cards
    .filter((card) => matchesAll(terms, cardText(card)))
    .map((card) => ({ id: card.id, title: titlePieces(terms, card.title), verified: card.verified, excerpt: pieces(terms, card.text) }));
  return { groups, cards, sessions: found.length, messages: found.reduce((sum, { lines }) => sum + lines.length, 0) };
}

/** What a card is found by: everything the user sees on it. */
export const cardText = (card: { title: string; topic: string; tags: string[]; source: string; text: string }) =>
  [card.title, card.topic, card.tags.join(" "), card.source, card.text].join("\n");
