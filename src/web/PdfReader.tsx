import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type PDFPageProxy, type RenderTask } from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { say } from "../i18n/index.js";
import { Icon } from "./Icon.js";

GlobalWorkerOptions.workerSrc = worker;

// Keep only the visible part and a scroll margin in GPU memory, even at high zoom.
function Sheet({ pdf, number, ratio, width, fail }: {
  pdf: PDFDocumentProxy; number: number; ratio: number; width: number; fail: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<PDFPageProxy>();
  const [visible, show] = useState(false);
  useEffect(() => {
    const node = ref.current!;
    const observer = new IntersectionObserver(([entry]) => show(entry.isIntersecting), { root: node.parentElement, rootMargin: "240px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let live = true;
    void pdf.getPage(number).then(p => { if (live) setPage(p); }, () => { if (live) fail(); });
    return () => { live = false; };
  }, [visible, pdf, number, fail]);
  useEffect(() => {
    const node = ref.current!, scroller = node.parentElement!;
    if (!page || !visible) { node.replaceChildren(); page?.cleanup(); return; }
    let task: RenderTask | undefined, frame = 0, started = false;
    let region: { x: number; y: number; right: number; bottom: number } | undefined;
    function paint() {
      frame = 0;
      const x = scroller.scrollLeft - node.offsetLeft, y = scroller.scrollTop - node.offsetTop;
      const w = scroller.clientWidth, h = scroller.clientHeight;
      const left = Math.max(0, x), top = Math.max(0, y);
      const right = Math.min(node.offsetWidth, x + w), bottom = Math.min(node.offsetHeight, y + h);
      if (region && left >= region.x && top >= region.y && right <= region.right && bottom <= region.bottom) return;
      const area = { x: Math.max(0, left - 320), y: Math.max(0, top - 320), right: Math.min(node.offsetWidth, right + 320), bottom: Math.min(node.offsetHeight, bottom + 320) };
      if (area.right <= area.x || area.bottom <= area.y) return;
      region = area;
      task?.cancel();
      const canvas = document.createElement("canvas"), dpr = devicePixelRatio;
      canvas.width = Math.ceil((area.right - area.x) * dpr);
      canvas.height = Math.ceil((area.bottom - area.y) * dpr);
      Object.assign(canvas.style, { left: 100 * area.x / node.offsetWidth + "%", top: 100 * area.y / node.offsetHeight + "%",
        width: 100 * canvas.width / dpr / node.offsetWidth + "%", height: 100 * canvas.height / dpr / node.offsetHeight + "%" });
      const viewport = page!.getViewport({ scale: dpr * width / page!.getViewport({ scale: 1 }).width });
      const next = task = page!.render({ canvas, viewport, transform: [1, 0, 0, 1, -area.x * dpr, -area.y * dpr] });
      void next.promise.then(() => { if (task === next) node.replaceChildren(canvas); }, () => { if (task === next) fail(); });
    }
    const queue = () => { if (started && !frame) frame = requestAnimationFrame(paint); };
    const timer = setTimeout(() => { started = true; queue(); }, node.firstChild ? 100 : 0);
    scroller.addEventListener("scroll", queue);
    const observer = new ResizeObserver(queue);
    observer.observe(scroller);
    return () => {
      clearTimeout(timer); cancelAnimationFrame(frame); observer.disconnect();
      scroller.removeEventListener("scroll", queue);
      const last = task; task = undefined; last?.cancel();
    };
  }, [page, visible, width, fail]);
  const original = page?.getViewport({ scale: 1 });
  return <div className="pdf-sheet" ref={ref} style={{ width, height: width * (original ? original.height / original.width : ratio) }} />;
}

export default function PdfReader({ src }: { src: string }) {
  const [file, setFile] = useState<{ pdf: PDFDocumentProxy; ratio: number }>();
  const [failed, setFailed] = useState(false);
  const [password, request] = useState<{ submit: (key: string) => void }>();
  const [fail] = useState(() => () => setFailed(true));
  const [current, setCurrent] = useState(1);
  const [size, resize] = useState(0);
  const [zoom, setZoom] = useState(1);
  const pane = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ index: number; x: number; y: number; px: number; py: number } | null>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  useEffect(() => {
    let live = true;
    const assets = new URL("/assets/pdf/", location.href).href;
    const job = getDocument({ url: new URL(src, location.href).href, cMapUrl: assets + "cmaps/", standardFontDataUrl: assets + "standard_fonts/",
      wasmUrl: assets + "wasm/", iccUrl: assets + "iccs/" });
    job.onPassword = (submit: (key: string) => void) => { if (live) request({ submit }); };
    void job.promise.then(async pdf => {
      const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
      if (live) setFile({ pdf, ratio: first.height / first.width });
    }).catch(() => { if (live) fail(); });
    return () => { live = false; void job.destroy(); };
  }, [src, fail]);

  function scale(factor: number, clientX?: number, clientY?: number) {
    const node = pane.current!;
    const bounds = node.getBoundingClientRect();
    const px = clientX === undefined ? node.clientWidth / 2 : clientX - bounds.left;
    const py = clientY === undefined ? node.clientHeight / 2 : clientY - bounds.top;
    const index = Array.from(node.children).findIndex(el => (el as HTMLElement).offsetTop + el.clientHeight >= node.scrollTop + py);
    const sheet = node.children[index] as HTMLElement;
    if (sheet) anchor.current = { index, px, py, x: (px + node.scrollLeft - sheet.offsetLeft) / sheet.offsetWidth,
      y: (py + node.scrollTop - sheet.offsetTop) / sheet.offsetHeight };
    setZoom(old => factor === 0 ? 1 : Math.min(8, Math.max(0.3, old * factor)));
  }
  useLayoutEffect(() => {
    const node = pane.current, a = anchor.current;
    if (!node || !a) return;
    const sheet = node.children[a.index] as HTMLElement;
    node.scrollTo(sheet.offsetLeft + a.x * sheet.offsetWidth - a.px, sheet.offsetTop + a.y * sheet.offsetHeight - a.py);
    anchor.current = null;
  }, [zoom]);
  useEffect(() => {
    const node = pane.current;
    if (!node) return;
    const measure = new ResizeObserver(() => resize(Math.max(0, node.clientWidth - 32)));
    measure.observe(node);
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      scale(Math.exp(-event.deltaY * 0.01), event.clientX, event.clientY);
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => { measure.disconnect(); node.removeEventListener("wheel", wheel); };
  }, [file]);
  if (failed) return <p className="code-empty">{say("无法打开 PDF")}</p>;
  if (password) return <form className="code-empty" onSubmit={event => {
    event.preventDefault(); password.submit(String(new FormData(event.currentTarget).get("key"))); request(undefined);
  }}><input autoFocus type="password" name="key" placeholder={say("PDF 密码")} aria-label={say("PDF 密码")} /></form>;
  if (!file) return <p className="code-empty">{say("正在读取…")}</p>;
  const total = file.pdf.numPages;
  const go = (page: number) => {
    const node = pane.current!, sheet = node.children[Math.min(total, Math.max(1, Math.round(page))) - 1] as HTMLElement;
    if (sheet) node.scrollTop = sheet.offsetTop - 12;
  };
  return <section className="pdf-reader">
    <div className="pdf-controls">
      <button type="button" title={say("上一页")} disabled={current <= 1} onClick={() => go(current - 1)}><Icon name="chevronLeft" size={14} /></button>
      <input key={current} aria-label={say("页码")} inputMode="numeric" defaultValue={current} onFocus={e => e.target.select()}
        onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} onBlur={e => { go(Number(e.target.value)); e.target.value = String(current); }} />
      <span>/ {total}</span>
      <button type="button" title={say("下一页")} disabled={current >= total} onClick={() => go(current + 1)}><Icon name="chevronRight" size={14} /></button>
      <button type="button" title={say("缩小")} disabled={zoom <= 0.3} onClick={() => scale(0.8)}><Icon name="zoomOut" size={15} /></button>
      <button type="button" title={say("适合宽度")} onClick={() => scale(0)}>{Math.round(zoom * 100)}%</button>
      <button type="button" title={say("放大")} disabled={zoom >= 8} onClick={() => scale(1.25)}><Icon name="zoom" size={15} /></button>
    </div>
    <div ref={pane} className="pdf-scroll" tabIndex={0} onScroll={e => {
      const node = e.currentTarget;
      let lo = 0, hi = node.childElementCount;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if ((node.children[mid] as HTMLElement).offsetTop <= node.scrollTop + node.clientHeight / 2) lo = mid + 1;
        else hi = mid;
      }
      setCurrent(Math.max(1, lo));
    }} onPointerDown={e => {
      if (e.button !== 0 || e.pointerType === "touch") return;
      const node = e.currentTarget;
      node.setPointerCapture(e.pointerId);
      drag.current = { x: e.clientX, y: e.clientY, left: node.scrollLeft, top: node.scrollTop };
    }} onPointerMove={e => {
      const d = drag.current;
      if (d) e.currentTarget.scrollTo(d.left + d.x - e.clientX, d.top + d.y - e.clientY);
    }} onLostPointerCapture={() => { drag.current = null; }}>
      {size > 0 && Array.from({ length: total }, (_, i) => <Sheet key={i} pdf={file.pdf} number={i + 1} width={size * zoom} ratio={file.ratio} fail={fail} />)}
    </div>
  </section>;
}
