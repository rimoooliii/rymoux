import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { CustomRendererProps } from "streamdown";
import type { OpenFile } from "./codeLink.js";
import { Icon } from "./Icon.js";
import { onPinch } from "./pinch.js";
import { say } from "../i18n/index.js";

export const FigureContext = createContext<{
  open?: OpenFile;
  save?: (svg: string) => Promise<string>;
}>({});

export function workspaceImagePath(value: string, cwd: string | undefined, origin: string) {
  try {
    const url = new URL(value, origin + "/");
    if (value.startsWith("//") || url.origin !== origin) return;
    const path = decodeURIComponent(url.pathname);
    if (value.startsWith("/")) {
      const root = cwd?.replace(/\/+$/, "") ?? "";
      if (!cwd || !path.startsWith(root + "/")) return;
      return path.slice(root.length + 1);
    }
    // rehype-harden expands relative source URLs to this origin before urlTransform.
    return path.slice(1);
  } catch { return; }
}

/**
 * The figure viewer: fit to the window at first; zoom in or out with the wheel or a pinch (around the pointer), the
 * buttons, or a double click; drag to move the figure at any size; ← and → (or the arrows) step through the figures of the same
 * conversation, in reading order.
 */
export function ImageDialog({ src, label, open, close, from }: { src: string; label: string; open?: () => void; close: () => void; from?: HTMLElement | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [figures] = useState(() => {
    const scope = from?.closest(".thread") ?? from?.closest(".figure-grid, .markdown") ?? undefined;
    const list = scope ? [...scope.querySelectorAll<HTMLImageElement>("img.figure-preview, .file-preview img")].map((img) => ({ src: img.src, label: img.alt || label })) : [];
    return list.some((item) => item.src === new URL(src, location.href).href) ? list : [{ src, label }];
  });
  const [index, setIndex] = useState(() => Math.max(0, figures.findIndex((item) => item.src === new URL(src, location.href).href)));
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; from: { x: number; y: number } }>(undefined);
  const current = figures[index] ?? { src, label };
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => { setView({ scale: 1, x: 0, y: 0 }); }, [index]);
  // Zoom by `factor` keeping the point (px, py) of the stage, relative to its centre, where it is.
  const zoom = (factor: number, px = 0, py = 0) => setView((was) => {
    const scale = Math.min(16, Math.max(0.2, was.scale * factor));
    const k = scale / was.scale;
    return { scale, x: px - (px - was.x) * k, y: py - (py - was.y) * k };
  });
  const step = (by: number) => setIndex((value) => (value + by + figures.length) % figures.length);
  function point(event: { clientX: number; clientY: number }) {
    const box = stage.current!.getBoundingClientRect();
    return [event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2] as const;
  }
  useEffect(() => onPinch(stage.current!, (factor, clientX, clientY) => zoom(factor, ...point({ clientX, clientY }))), []);
  return createPortal(<dialog className="figure-dialog" ref={dialog} aria-label={current.label} onClose={close}
    onKeyDown={(event) => {
      if (event.key === "ArrowRight" && figures.length > 1) { event.preventDefault(); step(1); }
      else if (event.key === "ArrowLeft" && figures.length > 1) { event.preventDefault(); step(-1); }
      else if (event.key === "+" || event.key === "=") zoom(1.25);
      else if (event.key === "-") zoom(0.8);
      else if (event.key === "0") setView({ scale: 1, x: 0, y: 0 });
    }}>
    <div className="figure-toolbar figure-hud">
      <span className="figure-title">{current.label}{figures.length > 1 && ` · ${index + 1} / ${figures.length}`}</span>
      {figures.length > 1 && <>
        <button type="button" aria-label={say("上一张")} title={say("上一张（←）")} onClick={() => step(-1)}><Icon name="chevronLeft" /></button>
        <button type="button" aria-label={say("下一张")} title={say("下一张（→）")} onClick={() => step(1)}><Icon name="chevronRight" /></button>
      </>}
      <button type="button" aria-label={say("缩小")} title={say("缩小（−）")} disabled={view.scale <= 0.2} onClick={() => zoom(0.8)}><Icon name="zoomOut" /></button>
      <button type="button" aria-label={say("适合窗口")} title={say("适合窗口（0）")} onClick={() => setView({ scale: 1, x: 0, y: 0 })}>{Math.round(view.scale * 100)}%</button>
      <button type="button" aria-label={say("放大")} title={say("放大（+）")} onClick={() => zoom(1.25)}><Icon name="zoom" /></button>
      {open && index === figures.findIndex((item) => item.src === new URL(src, location.href).href) &&
        <button type="button" onClick={open}>{/\.svg$/i.test(label) ? say("在访达中显示") : say("用系统程序打开")}</button>}
      <button type="button" aria-label={say("关闭图形")} onClick={() => dialog.current?.close()}><Icon name="close" /></button>
    </div>
    <div ref={stage} className="figure-stage"
      onWheel={(event) => { if (event.ctrlKey) return; const [x, y] = point(event); zoom(Math.exp(-event.deltaY * 0.002), x, y); }}
      onDoubleClick={(event) => { const [x, y] = point(event); if (view.scale !== 1 || view.x || view.y) setView({ scale: 1, x: 0, y: 0 }); else zoom(2.5, x, y); }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, y: event.clientY, from: { x: view.x, y: view.y } };
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (start) setView((was) => ({ ...was, x: start.from.x + event.clientX - start.x, y: start.from.y + event.clientY - start.y }));
      }}
      onPointerUp={() => { drag.current = undefined; }}>
      <img src={current.src} alt={current.label} draggable={false} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }} />
    </div>
  </dialog>, document.body);
}

export function ImageAttachment({ src, name, open }: { src: string; name: string; open?: () => void }) {
  const [expanded, setExpanded] = useState<HTMLElement | null>();
  return <>
    <button type="button" className={open ? "file" : "file-preview"} title={say("放大")} aria-label={say("放大图片：{name}", { name })} onClick={(event) => setExpanded(event.currentTarget)}>
      <img src={src} alt="" />{open && <span>{name}</span>}
    </button>
    {expanded !== undefined && <ImageDialog src={src} label={name} open={open} from={expanded} close={() => setExpanded(undefined)} />}
  </>;
}

function ImageFigure({ src, alt, label, actions, footer, open, onError }: {
  src: string; alt: string; label: string; actions?: ReactNode; footer?: ReactNode; open?: () => void; onError?: () => void;
}) {
  const [expanded, setExpanded] = useState<HTMLElement | null>();
  return <span className="image-figure" role="group" aria-label={label}>
    <img className="figure-preview" src={src} alt={alt || label} onError={onError} onClick={(event) => setExpanded(event.currentTarget)} />
    <span className="figure-actions">
      {actions}
      <button type="button" title={say("放大")} aria-label={say("放大图形：{label}", { label })} onClick={(event) => setExpanded(event.currentTarget)}><Icon name="zoom" inline /></button>
    </span>
    {alt && <span className="figure-caption">{alt}</span>}
    {footer}
    {expanded !== undefined && <ImageDialog src={src} label={label} open={open} from={expanded} close={() => setExpanded(undefined)} />}
  </span>;
}

export function WorkspaceFigure({ src, alt = "" }: { src?: string | Blob; alt?: string }) {
  const { open } = useContext(FigureContext);
  if (typeof src !== "string" || !src.startsWith("/api/sessions/")) return null;
  const path = new URLSearchParams(src.split("?")[1]).get("path");
  if (!path) return null;
  return <FittedImage src={src} alt={alt} label={path} open={open ? () => open(path, { system: true }) : undefined} />;
}
/** Where to load a workspace image from: for an SVG file, a copy with its viewBox fitted to what it draws (see fitSvg). */
export function useFitted(src: string, label: string) {
  const [fitted, setFitted] = useState<string>();
  useEffect(() => {
    if (!/\.svg$/i.test(label)) return;
    let url = "", live = true;
    void fetch(src).then((response) => response.ok ? response.text() : Promise.reject(new Error())).then((text) => {
      const svg = fitSvg(text);
      if (!live || svg === text) return;
      url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
      setFitted(url);
    }).catch(() => undefined);
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [src, label]);
  return fitted ?? src;
}
function FittedImage({ src, alt, label, open }: { src: string; alt: string; label: string; open?: () => void }) {
  return <ImageFigure src={useFitted(src, label)} alt={alt} label={label} open={open} />;
}

/**
 * Models sometimes end an svg fence at </svg> without the closing ```. Markdown then keeps the fence open to the end
 * of the reply, so the rest of the answer turns into SVG source. When prose (not a fence) follows </svg> inside an
 * svg fence, close the fence there. Half-streamed text (nothing, or only backticks, after </svg>) is left alone.
 */
export function closeSvgFences(text: string) {
  return text.replace(/^( {0,3})(`{3,})svg[^\n]*\n(?:(?!\n {0,3}`{3})[\s\S])*?<\/svg>[ \t]*(?=\n)/gm, (block, indent: string, fence: string, offset: number) => {
    const rest = text.slice(offset + block.length);
    const next = /^ {0,3}`{3,}.*$/m.exec(rest);
    if (next && /^ {0,3}`{3,}\s*$/.test(next[0]) && !/\S/.test(rest.slice(0, next.index))) return block;
    return /^\n[ \t]*[^`\s]/.test(rest) ? block + "\n" + indent + fence : block;
  });
}

/**
 * Some generators draw outside their own viewBox (dvisvgm with a wrong bounding box, hand-written viewBoxes), and an
 * <img> clips what lies outside. Measure what is drawn and, when it overflows, make the viewBox fit it. Only a copy
 * without scripts, event handlers, embedded documents or outside links is put on the page (hidden) to be measured.
 */
const fitted = new Map<string, string>();
export function fitSvg(text: string) {
  const known = fitted.get(text);
  if (known !== undefined) return known;
  const result = fitSvgNow(text);
  if (fitted.size > 200) fitted.clear();
  fitted.set(text, result);
  return result;
}
function fitSvgNow(text: string) {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = doc.documentElement;
  if (root.localName !== "svg" || root.getElementsByTagName("parsererror").length) return text;
  const box = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  if (box.length !== 4 || box.some((n) => !Number.isFinite(n)) || box[2] <= 0 || box[3] <= 0) return text;
  const probe = root.cloneNode(true) as Element;
  probe.setAttribute("width", String(box[2]));
  probe.setAttribute("height", String(box[3]));
  for (const node of [probe, ...probe.querySelectorAll("*")]) {
    if (["script", "foreignObject", "iframe", "object", "embed"].includes(node.localName)) { node.remove(); continue; }
    for (const { name, value } of [...node.attributes]) {
      if (/^on/i.test(name) || (/(^|:)href$/i.test(name) && !/^(#|data:image\/)/i.test(value.trim()))) node.removeAttribute(name);
    }
  }
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-10000px;top:0;width:1px;height:1px;overflow:hidden;visibility:hidden;pointer-events:none";
  host.append(document.importNode(probe, true));
  document.body.append(host);
  const [x, y, width, height] = box;
  const slack = Math.max(width, height) * 0.01;
  const fits = (drawn: DOMRect) => drawn.x >= x - slack && drawn.y >= y - slack && drawn.x + drawn.width <= x + width + slack && drawn.y + drawn.height <= y + height + slack;
  let drawn: DOMRect | undefined;
  try {
    const svg = host.firstElementChild as SVGSVGElement;
    drawn = svg.getBBox();
    if (!fits(drawn)) drawn = shownBox(svg);
  } catch { drawn = undefined; } finally { host.remove(); }
  if (!drawn || !drawn.width || !drawn.height || fits(drawn)) return text;
  const pad = Math.max(drawn.width, drawn.height) * 0.02;
  const fitted = [drawn.x - pad, drawn.y - pad, drawn.width + 2 * pad, drawn.height + 2 * pad];
  root.setAttribute("viewBox", fitted.map((n) => +n.toFixed(3)).join(" "));
  // Keep the drawing's scale: width and height grow or shrink with the viewBox.
  for (const [name, size, was] of [["width", fitted[2], width], ["height", fitted[3], height]] as const) {
    const match = /^([\d.]+)([a-z%]*)$/i.exec(root.getAttribute(name) ?? "");
    if (match && match[2] !== "%") root.setAttribute(name, +(Number(match[1]) * size / was).toFixed(3) + match[2]);
  }
  return new XMLSerializer().serializeToString(doc);
}

/**
 * What can be seen of a drawing, in the units of its viewBox: every shape cut to the clip paths over it. getBBox leaves
 * them out, and the curves of a zoomed plot run on far beyond its frame.
 */
function shownBox(root: SVGSVGElement) {
  const home = root.getScreenCTM()!.inverse();
  const boxIn = (shapes: SVGGraphicsElement[], user: SVGGraphicsElement) => {
    const matrix = home.multiply(user.getScreenCTM()!);
    const corners = shapes.map((shape) => shape.getBBox()).filter(({ width, height }) => width || height)
      .flatMap(({ x, y, width, height }) => [[x, y], [x + width, y], [x, y + height], [x + width, y + height]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(matrix)));
    const xs = corners.map(({ x }) => x), ys = corners.map(({ y }) => y);
    return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
  };
  const cuts = new Map<Element, ReturnType<typeof boxIn> | undefined>();
  const cutOf = (node: SVGGraphicsElement) => {
    if (!cuts.has(node)) {
      const id = /^url\(["']?#(.+?)["']?\)/.exec(node.getAttribute("clip-path") ?? node.style.clipPath)?.[1];
      // Only clip paths given in the units of what they cut.
      const clip = id && root.querySelector(`clipPath#${CSS.escape(id)}:not([clipPathUnits="objectBoundingBox"], [transform], :has([transform]))`);
      cuts.set(node, clip ? boxIn([...clip.children] as SVGGraphicsElement[], node) : undefined);
    }
    return cuts.get(node);
  };
  const all = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const shape of root.querySelectorAll<SVGGraphicsElement>("path, rect, circle, ellipse, line, polyline, polygon, text, image, use")) {
    if (shape.closest("defs, clipPath, mask, pattern, marker, symbol")) continue;
    const box = boxIn([shape], shape);
    for (let node: Element = shape; node !== root; node = node.parentElement!) {
      const cut = cutOf(node as SVGGraphicsElement);
      if (cut) { box.left = Math.max(box.left, cut.left); box.top = Math.max(box.top, cut.top); box.right = Math.min(box.right, cut.right); box.bottom = Math.min(box.bottom, cut.bottom); }
    }
    if (box.left > box.right || box.top > box.bottom) continue;
    all.left = Math.min(all.left, box.left); all.top = Math.min(all.top, box.top); all.right = Math.max(all.right, box.right); all.bottom = Math.max(all.bottom, box.bottom);
  }
  return all.left <= all.right ? new DOMRect(all.left, all.top, all.right - all.left, all.bottom - all.top) : undefined;
}

/** A figure's own name: its <title>, else its first few words of text. */
export function svgName(svg: string, fallback: string) {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const title = doc.querySelector("title")?.textContent?.trim();
  if (title) return title.slice(0, 40);
  const nodes = doc.querySelectorAll(".nodeLabel, .node text, text");
  const words = [...nodes].map((node) => node.textContent?.replace(/\s+/g, " ").trim() ?? "").filter((text) => text.length > 1);
  return words.length ? fallback + "：" + [...new Set(words)].slice(0, 2).join(" → ").slice(0, 40) : fallback;
}

// ---- Mermaid diagrams, drawn once into an SVG image and shown like every other figure (fit, zoom, pan, step).
const diagrams = new Map<string, Promise<string>>();
let diagramCount = 0;
function drawDiagram(code: string) {
  const css = getComputedStyle(document.documentElement);
  const color = (name: string) => css.getPropertyValue(name).trim();
  const theme = { primaryColor: color("--surface"), primaryBorderColor: color("--border-strong"), lineColor: color("--muted"),
    primaryTextColor: color("--text"), textColor: color("--text"), fontFamily: color("--sans"), fontSize: "14px" };
  const key = JSON.stringify(theme) + "\0" + code;
  let drawing = diagrams.get(key);
  if (!drawing) {
    // Labels as SVG text (not HTML in foreignObject), so that the diagram also draws inside an <img>.
    drawing = import("./mermaid.mjs").then(({ mermaid }) => mermaid.getMermaid({ theme: "base", securityLevel: "strict", htmlLabels: false, flowchart: { htmlLabels: false },
      themeVariables: theme }).render("rymoux-diagram-" + ++diagramCount, code)).then(({ svg }) => {
      // Give the image its own size: Mermaid writes width="100%" and a max-width style for inline use.
      const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
      const root = doc.documentElement;
      const box = (root.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
      if (box.length === 4 && box[2] > 0 && box[3] > 0) { root.setAttribute("width", String(box[2])); root.setAttribute("height", String(box[3])); root.removeAttribute("style"); }
      return new XMLSerializer().serializeToString(doc);
    });
    diagrams.set(key, drawing);
    drawing.catch(() => diagrams.delete(key));
  }
  return drawing;
}
export function MermaidFence({ code, isIncomplete }: CustomRendererProps) {
  const [drawn, setDrawn] = useState<{ code: string; url?: string; name?: string; error?: string }>();
  const [source, setSource] = useState(false);
  // Drawn only once it comes near the screen: a long history does not draw all its diagrams at once.
  const holder = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const node = holder.current;
    if (near || !node) return;
    const observer = new IntersectionObserver((entries) => { if (entries.some(({ isIntersecting }) => isIntersecting)) setNear(true); }, { rootMargin: "800px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [near, drawn]);
  useEffect(() => {
    if (isIncomplete || !near) return;
    let live = true, url = "";
    void drawDiagram(code).then((svg) => {
      if (!live) return;
      url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
      setDrawn({ code, url, name: svgName(svg, say("流程图")) });
    }, (error: unknown) => { if (live) setDrawn({ code, error: error instanceof Error ? error.message : String(error) }); });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [code, isIncomplete, near]);
  if (isIncomplete) return <FigureSource text={code} />;
  if (drawn?.code !== code) return <div ref={holder} className="figure-pending" aria-busy="true">{say("流程图")}</div>;
  if (!drawn.url) return <details className="activity"><summary role="alert"><Icon name="code" size={14} />{say("流程图无法绘制，查看源码")}<Icon name="chevron" size={13} /></summary><pre>{drawn.error + "\n\n" + code}</pre></details>;
  return <ImageFigure src={drawn.url} alt="" label={drawn.name ?? say("流程图")} actions={<>
    <button type="button" title={say("源码")} aria-label={say("源码")} aria-pressed={source} onClick={() => setSource(!source)}><Icon name="code" inline /></button>
    <button type="button" title={say("复制源码")} aria-label={say("复制源码")} onClick={() => void navigator.clipboard.writeText(code)}><Icon name="copy" inline /></button>
  </>} footer={source && <code className="figure-source">{code}</code>} />;
}

function FigureSource({ text }: { text: string }) { return <pre className="figure-source"><code>{text}</code></pre>; }

function parsesAsSvg(text: string) {
  const root = new DOMParser().parseFromString(text, "image/svg+xml").documentElement;
  return root.localName === "svg" && !root.getElementsByTagName("parsererror").length;
}

/**
 * The SVG text to show, or undefined when even a lenient reading finds no SVG. Models often leave a bare & or an
 * HTML entity in labels: escape stray ampersands first, then let the HTML parser repair the markup and serialize
 * it back as XML. Either way the result is shown only through <img>, which runs no script and loads nothing outside.
 */
export function renderableSvg(code: string) {
  if (parsesAsSvg(code)) return code;
  const escaped = code.replace(/&(?!(?:[a-zA-Z][\w.-]*|#\d+|#x[\da-fA-F]+);)/g, "&amp;");
  if (parsesAsSvg(escaped)) return escaped;
  const svg = new DOMParser().parseFromString(code, "text/html").querySelector("svg");
  const repaired = svg && new XMLSerializer().serializeToString(svg);
  return repaired && parsesAsSvg(repaired) ? repaired : undefined;
}

function SvgFailure({ code }: { code: string }) {
  return <details className="activity">
    <summary role="alert"><Icon name="code" size={14} />{say("SVG 无法解析，查看源码")}<Icon name="chevron" size={13} /></summary>
    <pre>{code}</pre>
  </details>;
}

export function SvgFence({ code, isIncomplete }: CustomRendererProps) {
  const { save } = useContext(FigureContext);
  const [blob, setBlob] = useState<{ code: string; svg?: string; url: string; name?: string }>();
  const [failed, setFailed] = useState<string>();
  const [source, setSource] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 2000);
    return () => clearTimeout(timer);
  }, [status]);
  useEffect(() => {
    // Half-written SVG is not parsed while the reply streams.
    if (isIncomplete) return;
    const readable = renderableSvg(code);
    const svg = readable === undefined ? undefined : fitSvg(readable);
    const url = svg === undefined ? "" : URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    setBlob({ code, svg, url, name: svg === undefined ? undefined : svgName(svg, say("图形")) });
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [code, isIncomplete]);
  if (isIncomplete || blob?.code !== code) return <FigureSource text={code} />;
  if (blob.svg === undefined || failed === blob.url) return <SvgFailure code={code} />;
  const svg = blob.svg;
  return <ImageFigure src={blob.url} alt="" label={blob.name ?? say("图形")} onError={() => setFailed(blob.url)} actions={<>
      <button type="button" title={say("源码")} aria-label={say("源码")} aria-pressed={source} onClick={() => setSource(!source)}><Icon name="code" inline /></button>
      <button type="button" title={say("复制")} aria-label={say("复制")} onClick={() => void navigator.clipboard.writeText(code).then(() => setStatus(say("已复制源码")), () => setStatus(say("无法复制源码")))}><Icon name="copy" inline /></button>
      {save && <button type="button" title={say("保存到工作目录")} aria-label={say("保存到工作目录")} disabled={saving} onClick={() => {
        setSaving(true);
        void save(svg).then((path) => setStatus(say("已保存到 {path}", { path })), (reason) => setStatus(String(reason))).finally(() => setSaving(false));
      }}><Icon name="download" inline /></button>}
  </>} footer={<>
    {source && <code className="figure-source">{code}</code>}
    {status && <span className="figure-feedback" role="status">{status}</span>}
  </>} />;
}
