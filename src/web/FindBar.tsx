import { useEffect, useRef, useState, type RefObject } from "react";
import { Icon } from "./Icon.js";
import { pageSystem } from "../system/page.js";
import { say } from "../i18n/index.js";

// Find in the conversation (⌘F). Matches are painted with the CSS Custom Highlight API, so the rendered
// messages (React, KaTeX) are never touched. Formulas are skipped: their text is glyphs, not what was typed.
const skipped = ".katex, button, svg, script, style, textarea, input, .message-actions, .find-bar";

function textNodes(root: HTMLElement) {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || !node.nodeValue) return NodeFilter.FILTER_REJECT;
      if (parent.closest(skipped)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  return nodes;
}

function findRanges(root: HTMLElement, query: string) {
  const needle = query.toLocaleLowerCase();
  if (!needle) return [];
  const nodes = textNodes(root);
  const starts: number[] = [];
  let haystack = "";
  for (const node of nodes) { starts.push(haystack.length); haystack += node.nodeValue!.toLocaleLowerCase(); }
  const locate = (offset: number, end: boolean) => {
    let low = 0, high = nodes.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] < offset || (!end && starts[middle] === offset)) low = middle; else high = middle - 1;
    }
    return { node: nodes[low], offset: offset - starts[low] };
  };
  const ranges: Range[] = [];
  for (let index = haystack.indexOf(needle); index >= 0 && ranges.length < 2000; index = haystack.indexOf(needle, index + needle.length)) {
    const start = locate(index, false), end = locate(index + needle.length, true);
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    ranges.push(range);
  }
  return ranges;
}

type Highlights = { set(name: string, value: unknown): void; delete(name: string): void };
const highlights = () => (globalThis.CSS as unknown as { highlights?: Highlights } | undefined)?.highlights;
const Highlight = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;

export function FindBar({ scope, close, seed }: { scope: RefObject<HTMLElement | null>; close: () => void; seed: number }) {
  const [query, setQuery] = useState(() => window.getSelection()?.toString().trim().slice(0, 80) ?? "");
  const [ranges, setRanges] = useState<Range[]>([]);
  const [current, setCurrent] = useState(0);
  const [version, setVersion] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, [seed]);

  // Re-run when the conversation changes underneath (streaming, new turns), at most once per frame.
  useEffect(() => {
    const root = scope.current?.querySelector(".thread");
    if (!root) return;
    let frame = 0;
    const observer = new MutationObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => setVersion((value) => value + 1)); });
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["open"] });
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [scope]);

  useEffect(() => {
    const root = scope.current?.querySelector<HTMLElement>(".thread");
    const found = root ? findRanges(root, query) : [];
    setRanges(found);
    setCurrent((index) => Math.min(index, Math.max(0, found.length - 1)));
  }, [query, version, scope]);

  useEffect(() => {
    const registry = highlights();
    const active = ranges[current];
    if (registry && Highlight) {
      registry.set("rymoux-find", new Highlight(...ranges.filter((range) => range !== active)));
      if (active) registry.set("rymoux-find-current", new Highlight(active)); else registry.delete("rymoux-find-current");
    }
    return () => { registry?.delete("rymoux-find"); registry?.delete("rymoux-find-current"); };
  }, [ranges, current]);

  function reveal(index: number) {
    const range = ranges[index];
    const scroller = scope.current?.querySelector<HTMLElement>(".scroller");
    if (!range || !scroller) return;
    const frame = scroller.getBoundingClientRect();
    const place = (smooth: boolean) => {
      const box = range.getBoundingClientRect();
      if (box.top < frame.top + 40 || box.bottom > frame.bottom - 40) {
        scroller.scrollTo({ top: scroller.scrollTop + box.top - frame.top - frame.height / 3, behavior: smooth ? "smooth" : "auto" });
      }
    };
    // A message far off screen is not laid out (content-visibility), so its text has no position yet: bring the
    // message in first, then place the match.
    // A match inside a folded detail opens the fold (and any fold around it).
    for (let fold = range.startContainer.parentElement?.closest("details:not([open])"); fold; fold = fold.parentElement?.closest("details:not([open])")) {
      (fold as HTMLDetailsElement).open = true;
    }
    const box = range.getBoundingClientRect();
    const message = range.startContainer.parentElement?.closest<HTMLElement>(".message");
    if (!box.width && !box.height && message) { message.scrollIntoView({ block: "center" }); requestAnimationFrame(() => place(false)); }
    else place(true);
    if (!highlights()) { const selection = window.getSelection(); selection?.removeAllRanges(); selection?.addRange(range); }
  }
  useEffect(() => { if (ranges.length) reveal(current); }, [current, ranges.length ? ranges[current] : undefined]);

  const step = (delta: number) => { if (ranges.length) setCurrent((index) => (index + delta + ranges.length) % ranges.length); };
  // ⌘G and ⌘⇧G step through the matches from anywhere in the window while the bar is open.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!pageSystem.modifiers(event).main || event.altKey || event.key.toLowerCase() !== "g") return;
      event.preventDefault(); step(event.shiftKey ? -1 : 1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [ranges.length]);
  return <div className="find-bar" role="search" aria-label={say("在对话中查找")}>
    <Icon name="search" size={14} />
    <input ref={input} value={query} placeholder={say("在对话中查找")} aria-label={say("查找内容")} spellCheck={false}
      onChange={(event) => { setQuery(event.target.value); setCurrent(0); }}
      onKeyDown={(event) => {
        if (event.key === "Enter") { event.preventDefault(); step(event.shiftKey ? -1 : 1); }
        if (event.key === "Escape") { event.preventDefault(); close(); }
      }} />
    <span className={"find-count" + (query && !ranges.length ? " none" : "")} aria-live="polite">
      {query ? ranges.length ? `${current + 1}/${ranges.length}` : say("无结果") : ""}
    </span>
    <button type="button" aria-label={say("上一个")} title={say("上一个（⇧↩ 或 ⌘⇧G）")} disabled={!ranges.length} onClick={() => step(-1)}><Icon name="chevronUp" size={15} /></button>
    <button type="button" aria-label={say("下一个")} title={say("下一个（↩ 或 ⌘G）")} disabled={!ranges.length} onClick={() => step(1)}><Icon name="chevron" size={15} /></button>
    <button type="button" aria-label={say("关闭查找")} title={say("关闭（Esc）")} onClick={close}><Icon name="close" size={14} /></button>
  </div>;
}
