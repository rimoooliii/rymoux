import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { say } from "../i18n/index.js";
import { Icon } from "./Icon.js";

// The image or each PDF sheet is a direct child of the scroller. Track the
// pointer in sheet coordinates so margins and inter-page gaps never get scaled.
export function useReader(mode: "image" | "pdf", ready = true) {
  const pane = useRef<HTMLDivElement>(null);
  const [size, resize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  const anchor = useRef<{ sheet: HTMLElement; x: number; y: number; px: number; py: number } | null>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  function scale(factor: number, clientX?: number, clientY?: number) {
    const node = pane.current!;
    const bounds = node.getBoundingClientRect();
    const px = clientX === undefined ? node.clientWidth / 2 : clientX - bounds.left;
    const py = clientY === undefined ? node.clientHeight / 2 : clientY - bounds.top;
    let i = 0, high = node.childElementCount - 1;
    while (i < high) {
      const mid = (i + high) >> 1;
      const page = node.children[mid] as HTMLElement;
      if (page.offsetTop + page.offsetHeight < node.scrollTop + py) i = mid + 1;
      else high = mid;
    }
    const sheet = node.children[i] as HTMLElement;
    if (sheet?.offsetWidth && sheet.offsetHeight) anchor.current = { sheet, px, py, x: (px + node.scrollLeft - sheet.offsetLeft) / sheet.offsetWidth,
      y: (py + node.scrollTop - sheet.offsetTop) / sheet.offsetHeight };
    setZoom(old => factor === 0 ? 1 : Math.min(16, Math.max(0.1, old * factor)));
  }
  useLayoutEffect(() => {
    const node = pane.current, a = anchor.current;
    if (!node || !a) return;
    node.scrollTo(a.sheet.offsetLeft + a.x * a.sheet.offsetWidth - a.px, a.sheet.offsetTop + a.y * a.sheet.offsetHeight - a.py);
    anchor.current = null;
  }, [zoom]);
  useLayoutEffect(() => {
    const node = pane.current;
    if (!ready || !node) return;
    const measure = new ResizeObserver(() => resize({width: Math.max(0, node.clientWidth - 32), height: Math.max(0, node.clientHeight - 24)}));
    measure.observe(node);
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && mode === "pdf") return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      scale(Math.exp(-delta * (event.ctrlKey ? .01 : .002)), event.clientX, event.clientY);
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => { measure.disconnect(); node.removeEventListener("wheel", wheel); };
  }, [ready, mode]);
  const view = {
    ref: pane, className: "pdf-scroll", tabIndex: 0,
    onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
      if (e.button !== 0 || e.pointerType === "touch" || (e.target as HTMLElement).closest("button")) return;
      const node = e.currentTarget;
      e.preventDefault();
      node.focus({preventScroll:true});
      node.setPointerCapture(e.pointerId);
      drag.current = { x: e.clientX, y: e.clientY, left: node.scrollLeft, top: node.scrollTop };
    },
    onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
      const d = drag.current;
      if (d) e.currentTarget.scrollTo(d.left + d.x - e.clientX, d.top + d.y - e.clientY);
    },
    onLostPointerCapture() { drag.current = null; },
    onDoubleClick(e: React.MouseEvent<HTMLDivElement>) {
      if (!(e.target as HTMLElement).closest("button")) scale(zoom === 1 ? 2 : 0, e.clientX, e.clientY);
    },
    onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key === "0") scale(0);
      if (e.key === "-" || e.key === "+") scale(e.key === "-" ? .8 : 1.25);
    },
  };
  const controls = <>
    <button type="button" title={say("缩小")} disabled={zoom <= 0.1} onClick={() => scale(.8)}><Icon name="zoomOut" size={15} /></button>
    <button type="button" className="reader-fit" title={say("适合窗口")} onClick={() => scale(0)}>{Math.round(zoom * 100)}%</button>
    <button type="button" title={say("放大")} disabled={zoom >= 16} onClick={() => scale(1.25)}><Icon name="zoom" size={15} /></button>
  </>;
  return { size, zoom, scale, controls, view };
}

export function ImageReader({ children }: { children: ReactNode }) {
  const {size, zoom, controls, view} = useReader("image");
  const [image, setImage] = useState({ width: 0, height: 0, vector: false });
  const factor = image.width && image.height ? Math.min(size.width / image.width, size.height / image.height, image.vector ? Infinity : 1) * zoom : 0;
  return <section className="pdf-reader image-reader">
    <div className="pdf-controls">{controls}</div>
    <div {...view} onLoadCapture={event => {
      const img = event.target;
      if (img instanceof HTMLImageElement && img.matches(".figure-preview")) setImage({ width: img.naturalWidth, height: img.naturalHeight, vector: !!img.closest("[data-vector]") });
    }}>
      <div className="image-sheet" style={{ width: factor * image.width, height: factor * image.height }}>{children}</div>
    </div>
  </section>;
}
