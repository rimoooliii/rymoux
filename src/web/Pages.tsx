// Looking closely at what the code column does not show as text: the pages of a PDF, or a picture, which is one page.
// It lays them out, zooms around the pointer and moves by dragging. Everything scales with --scale (CSS pixels per point
// of a page), so a pinch only changes that one number; what is drawn on a page is drawn sharply again once it rests.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon.js";
import { onPinch } from "./pinch.js";
import type { Spot } from "./places.js";
import { say } from "../i18n/index.js";

const edge = 12, frame = 20, readable = 1.5;
export type Size = [width: number, height: number];

/** How large at first. Several pages: the usual one as wide as the column, but in a wide column no larger than reads well,
 * unless all of it is on screen (slides). A single page (a picture, a figure): all of it, at most `most` times its size;
 * a long one, which would be a mere sliver then, is read from its top. */
export function fitting(sizes: Size[], most: number, wide: number, high: number) {
  if (sizes.length > 1) {
    const [width, height] = usualPage(sizes);
    return { scale: Math.min((wide - 2 * edge) / width, Math.max(readable, (high - 2 * edge) / height)), long: false };
  }
  const [[width, height]] = sizes, across = Math.min(most, (wide - 2 * frame) / width), whole = Math.min(across, (high - 2 * frame) / height);
  const long = whole < 0.5 && across > 2 * whole;
  return { scale: long ? Math.min(across, readable) : whole, long };
}
/** The one of middling width: a page lying across among upright ones does not count. */
export const usualPage = (sizes: Size[]) => sizes.toSorted(([a], [b]) => a - b)[Math.floor((sizes.length - 1) / 2)];

export function Pages({ sizes, most, name, className = "", tools, spot: left, keep, children }: {
  sizes: Size[]; most: number; name: string; className?: string; /** More buttons in the bar. */ tools?: ReactNode;
  /** Where the reader was the last time, and is now; undefined: as it opens. */
  spot?: Spot; keep: (spot?: Spot) => void;
  /** What is on a page. `sharp`: the scale to draw it for; `near`: on screen, or nearly. */
  children: (index: number, sharp: number, near: boolean) => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [sharp, setSharp] = useState(0);
  const [page, setPage] = useState(0);
  const [near, setNear] = useState<number[]>([]);
  const scale = useRef(0), first = useRef(1), spot = useRef(left);
  /** Where this component scrolled to: any other place is the reader's. */
  const put = useRef({ x: 0, y: 0 });
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);
  const alone = sizes.length === 1;
  const middle = () => { const node = box.current!, view = node.getBoundingClientRect(); return { x: view.left + node.clientWidth / 2, y: view.top + node.clientHeight / 2 }; };
  /** The page at a height of the window, or the last one above it. */
  const sheetAt = (y: number) => { const sheets = [...box.current!.querySelectorAll(".pdf-page")]; return sheets.find((one) => one.getBoundingClientRect().bottom >= y) ?? sheets.at(-1)!; };
  function setScale(next: number) {
    const before = scale.current;
    if (next === before) return;
    scale.current = next;
    box.current!.style.setProperty("--scale", String(next));
    clearTimeout(rest.current);
    rest.current = setTimeout(() => setSharp(next), before ? 160 : 0);
  }
  /** Scrolls so that the point (x, y) of a page, from 0 to 1, comes to `at` in the window. */
  function bring(sheet: Element, x: number, y: number, at = middle()) {
    const node = box.current!, now = sheet.getBoundingClientRect();
    node.scrollLeft = Math.round(node.scrollLeft + now.left + x * now.width - at.x);
    node.scrollTop = Math.round(node.scrollTop + now.top + y * now.height - at.y);
    put.current = { x: node.scrollLeft, y: node.scrollTop };
  }
  /** Notes what is in the middle of the view. */
  function note(zoomed: boolean) {
    const at = middle(), sheet = sheetAt(at.y), now = sheet.getBoundingClientRect();
    spot.current = { sheet: Number((sheet as HTMLElement).dataset.page), x: (at.x - now.left) / now.width, y: (at.y - now.top) / now.height, ...(zoomed && { scale: scale.current }) };
    keep(spot.current);
  }
  /** The point (x, y) of the window stays where it is. */
  function zoom(factor: number, x?: number, y?: number) {
    const centre = middle(), at = { x: x ?? centre.x, y: y ?? centre.y }, sheet = sheetAt(at.y), was = sheet.getBoundingClientRect();
    setScale(Math.max(Math.min(0.2, first.current / 2), Math.min(Math.max(8, first.current * 8), scale.current * factor)));
    bring(sheet, (at.x - was.left) / was.width, (at.y - was.top) / was.height, at);
    note(true);
  }
  /** Lays the pages out for the column as wide as it is: where the reader was, or else as it opens. */
  function arrange() {
    const node = box.current!, start = fitting(sizes, most, node.clientWidth, node.clientHeight), to = spot.current;
    first.current = start.scale;
    setScale(to?.scale ?? start.scale);
    const sheet = node.querySelector(`.pdf-page[data-page="${to?.sheet ?? 0}"]`) ?? node.querySelector(".pdf-page")!;
    if (to) return bring(sheet, to.x, to.y);
    const above = node.getBoundingClientRect().top;
    if (!alone) bring(sheet, 0.5, 0, { x: middle().x, y: above + edge }); else if (start.long) bring(sheet, 0.5, 0, { x: middle().x, y: above + frame }); else bring(sheet, 0.5, 0.5);
  }
  /** Back to the size it opened with: a document at the page being read, a single page all of it. */
  function fit() {
    if (alone) { spot.current = undefined; keep(); } else { note(false); spot.current!.x = 0.5; }
    arrange();
  }
  const latest = useRef({ arrange, zoom });
  latest.current = { arrange, zoom };
  useEffect(() => {
    const node = box.current!;
    const size = new ResizeObserver(() => { if (node.clientWidth) latest.current.arrange(); });
    size.observe(node);
    // The pages on screen and a little around them are drawn; the others give their memory back.
    const seen = new Set<number>();
    const around = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) { const index = Number((target as HTMLElement).dataset.page); if (isIntersecting) seen.add(index); else seen.delete(index); }
      setNear([...seen]);
    }, { root: node, rootMargin: "800px 0px" });
    for (const child of node.querySelectorAll(".pdf-page")) around.observe(child);
    const pinch = onPinch(node, (factor, x, y) => latest.current.zoom(factor, x, y));
    return () => { size.disconnect(); around.disconnect(); pinch(); clearTimeout(rest.current); };
  }, [sizes]);
  function scrolled() {
    const node = box.current!;
    setPage(Number((sheetAt(middle().y) as HTMLElement).dataset.page));
    if (Math.abs(node.scrollLeft - put.current.x) >= 1 || Math.abs(node.scrollTop - put.current.y) >= 1) note(spot.current?.scale !== undefined);
  }
  // Dragging the paper moves it; on words it selects them.
  const drag = useRef<{ x: number; y: number; left: number; top: number }>(undefined);
  const onWords = (event: { target: EventTarget }) => Boolean((event.target as Element).closest("text"));
  return <div className={"pdf-view " + className}>
    <div ref={box} className={"pdf-scroll" + (alone ? " alone" : "")} tabIndex={0} data-reading role="document" aria-label={name} onScroll={scrolled}
      onKeyDown={(event) => {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key === "+" || event.key === "=") zoom(1.2); else if (event.key === "-") zoom(1 / 1.2); else if (event.key === "0") fit(); else return;
        event.preventDefault();
      }}
      onDoubleClick={(event) => { if (!alone || onWords(event)) return; if (spot.current?.scale === undefined) zoom(2.5, event.clientX, event.clientY); else fit(); }}
      onPointerDown={(event) => {
        if (event.button || event.pointerType === "touch" || onWords(event)) return;
        const node = event.currentTarget;
        // Not on the scroll bars.
        if (event.clientX - node.getBoundingClientRect().left > node.clientWidth || event.clientY - node.getBoundingClientRect().top > node.clientHeight) return;
        event.preventDefault();
        document.getSelection()?.removeAllRanges();
        node.focus({ preventScroll: true });
        node.setPointerCapture(event.pointerId);
        node.classList.add("dragging");
        drag.current = { x: event.clientX, y: event.clientY, left: node.scrollLeft, top: node.scrollTop };
      }}
      onPointerMove={(event) => { const from = drag.current; if (from) { event.currentTarget.scrollLeft = from.left + from.x - event.clientX; event.currentTarget.scrollTop = from.top + from.y - event.clientY; } }}
      onLostPointerCapture={(event) => { drag.current = undefined; event.currentTarget.classList.remove("dragging"); }}>
      <div className="pdf-pages">{sizes.map(([width, height], index) => <div key={index} className="pdf-page" data-page={index} style={{ width: `calc(var(--scale) * ${width}px)`, height: `calc(var(--scale) * ${height}px)` }}>
        {children(index, sharp, sharp > 0 && near.includes(index))}</div>)}</div>
    </div>
    <div className="pdf-bar" role="toolbar" aria-label={say("显示大小")}>
      {!alone && <span>{page + 1} / {sizes.length}</span>}
      <button type="button" aria-label={say("缩小")} title={say("缩小（−）")} onClick={() => zoom(1 / 1.2)}><Icon name="zoomOut" size={14} /></button>
      <button type="button" className="pdf-scale" title={alone ? say("适合窗口（0）") : say("适合宽度（0）")} onClick={fit}>{Math.round(sharp * 100)}%</button>
      <button type="button" aria-label={say("放大")} title={say("放大（+）")} onClick={() => zoom(1.2)}><Icon name="zoom" size={14} /></button>
      {tools}
    </div>
  </div>;
}
