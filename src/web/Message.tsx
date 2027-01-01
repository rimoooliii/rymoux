import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Streamdown } from "streamdown";
import { createPortal } from "react-dom";
import type { Root, RootContent } from "hast";
import { code } from "@streamdown/code";
import { cjk } from "@streamdown/cjk";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { harden } from "rehype-harden";
import { escapeCurrencyDollars, normalizeMathDelimiters } from "@assistant-ui/react-markdown";
import { pageSystem } from "../system/page.js";
import { api, fileUrl } from "./api.js";
import { insideFolder, linkTarget, urlPath } from "./paths.js";
import { Icon } from "./Icon.js";
import { Musing } from "./Musing.js";
import { Deliverables } from "./Files.js";
import { SpecNote } from "./Specs.js";
import { ContextMenu, MenuItem, MenuLabel, MenuSeparator, useDismiss } from "./ui.js";
import { ReferenceMark, referenceLinks } from "./References.js";
import { runtimeColor } from "./ModelPicker.js";
import { closeSvgFences, FigureContext, MermaidFence, ImageAttachment, SvgFence, WorkspaceFigure, workspaceImagePath } from "./Figure.js";
import { protectTableMathPipes } from "./protectTableMathPipes.js";
import { isolateDisplayMath, slashNotation } from "./displayMath.js";
import { inkMarks, remarkInk } from "./ink.js";
import { youngTableaux } from "./tableau.js";
import { plainLayers, splitLayers, type Segment } from "./layers.js";
import { codeFile } from "../server/codeFiles.js";
import { codeLocation, type OpenFile } from "./codeLink.js";
import { EditNote } from "./Changes.js";
import type { Message as ChatMessage } from "../server/types.js";
import "katex/dist/katex.min.css";
import "streamdown/styles.css";
import { builtIn, inLanguage, type Label, locale, say } from "../i18n/index.js";
import { useLanguage } from "./language.js";

const emptyMacros = Object.freeze({});
const count = (value: number) => value.toLocaleString(locale());
type RenderOptions = Omit<ComponentProps<typeof RenderMarkdown>, "text" | "streaming">;
const foldKey = (id: string) => "rymoux.fold." + id;
function openFolds(id: string): number[] { try { return JSON.parse(localStorage.getItem(foldKey(id)) ?? "[]"); } catch { return []; } }
function rememberFold(id: string, index: number, open: boolean) {
  try {
    const next = new Set(openFolds(id));
    if (open) next.add(index); else next.delete(index);
    if (next.size) localStorage.setItem(foldKey(id), JSON.stringify([...next])); else localStorage.removeItem(foldKey(id));
  } catch { /* storage unavailable: folds simply start closed next time */ }
}

/** One folded detail: its sentence always shows; the body opens on click and stays open across visits. */
function Fold({ id, index, segment, streaming, render }: { id: string; index: number; segment: Extract<Segment, { kind: "detail" }>; streaming: boolean; render: RenderOptions }) {
  const [initial] = useState(() => openFolds(id).includes(index));
  const warns = !segment.auto && /:warn\[/.test(segment.body);
  return <details className={"fold" + (segment.auto ? " auto" : "")} open={initial} onToggle={(event) => rememberFold(id, index, event.currentTarget.open)}>
    <summary>
      <Icon name="chevronRight" size={14} />
      <span className="fold-label">{segment.auto ? segment.label : <RenderMarkdown {...render} verify={false} text={segment.label} />}</span>
      {warns && <span className="fold-warn" role="img" aria-label={say("里面有注意事项")} title={say("里面有注意事项")} />}
      {streaming && segment.open && <span className="fold-writing">{say("正在写细节…")}</span>}
    </summary>
    <div className="fold-body markdown"><RenderMarkdown {...render} text={segment.body} streaming={streaming && segment.open} /></div>
  </details>;
}

/** A reply as core sentences and folded details (see layers.ts); a reply without folds renders as before. */
function Layered({ id, text, streaming, render }: { id: string; text: string; streaming?: boolean; render: RenderOptions }) {
  const segments = useMemo(() => splitLayers(closeSvgFences(text)), [text]);
  if (segments.length === 1 && segments[0].kind === "text") return <div className="markdown"><RenderMarkdown {...render} text={text} streaming={streaming} /></div>;
  const last = segments.length - 1;
  return <div className="layered">{segments.map((segment, index) => segment.kind === "text"
    ? <div key={"t" + index} className="markdown"><RenderMarkdown {...render} text={segment.text} streaming={Boolean(streaming) && index === last} /></div>
    : <Fold key={"d" + index} id={id} index={index} segment={segment} streaming={Boolean(streaming) && index === last} render={render} />)}</div>;
}

/** "缓存 82%", with the token counts one hover away. */
function UsageNote({ usage }: { usage: NonNullable<ChatMessage["usage"]> }) {
  if (!usage.input) return null;
  const share = Math.round((usage.cached / usage.input) * 100);
  const detail = [say("本轮输入 {count} tokens，其中缓存命中 {count2}（{share}%）", { count: count(usage.input), count2: count(usage.cached), share }),
    usage.cacheWrite ? say("写入缓存 {count}", { count: count(usage.cacheWrite) }) : "", say("输出 {count}", { count: count(usage.output) })].filter(Boolean).join(" · ");
  return <span className="usage" title={detail}>{say("· 缓存 {share}%", { share })}</span>;
}
/** A reply's :remember[…] lines (conventions the user asked to keep), taken out of the text and shown as tags. */
export function splitConventions(source: string) {
  // Replies from before 0.5.21 may hold a title line that came after a remark; it is not part of the text.
  const content = source.replace(/(?<!`)RYMOUX_TITLE[:：][^\n]*(?:\n|$)/, "\n\n");
  const conventions: string[] = [];
  const body = content.replace(/^[ \t]*:remember\[(.*)\][ \t]*$/gm, (_line, text: string) => { if (text.trim()) conventions.push(text.trim()); return ""; });
  return { body: conventions.length ? body.replace(/\n{3,}$/, "\n") : content, conventions };
}
/** A convention the reply proposes: written to AGENTS.md's "## 约定" only when the user presses 记下, and undoable. */
function ConventionTag({ sessionId, text }: { sessionId?: string; text: string }) {
  const [state, setState] = useState<"idle" | "saved" | "busy" | "error">("busy");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!sessionId) { setState("idle"); return; }
    let live = true;
    void api<{ remembered: boolean }>("/sessions/" + sessionId + "/remember", "POST", { text, check: true })
      .then(({ remembered }) => { if (live) setState(remembered ? "saved" : "idle"); }, () => { if (live) setState("idle"); });
    return () => { live = false; };
  }, [sessionId, text]);
  async function toggle(undo: boolean) {
    setState("busy"); setError("");
    try { await api("/sessions/" + sessionId + "/remember", "POST", { text, undo }); setState(undo ? "idle" : "saved"); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); setState("error"); }
  }
  return <div className="remember-tag" title={error || say("记下后追加到 AGENTS.md 的“## 约定”")}>
    <Icon name="pin" size={13} /><span>{say("约定：{text}", { text })}</span>
    {state === "saved" ? <button type="button" onClick={() => void toggle(true)}>{say("已记下 · 撤销")}</button>
      : <button type="button" disabled={state === "busy" || !sessionId} onClick={() => void toggle(false)}>{state === "error" ? say("重试") : say("记下")}</button>}
  </div>;
}

const reportStatus: Record<string, Label> = { done: "完成", needs_input: "需要输入", failed: "失败", timeout: "超时", cancelled: "已停止", interrupted: "中断" };
/** The round and per-item summaries of a delegation report (its JSON block); the rest stays in the folded full text. */
export function delegationReport(content: string) {
  const round = /（(自动续第 \d+ 轮)/.exec(content)?.[1];
  try {
    const body = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(content)?.[1] ?? "") as { done?: { id: string; status: string; summary?: string }[] };
    return { round, items: (body.done ?? []).map(({ id, status, summary }) => ({ id, status, summary: (summary ?? "").slice(0, 160) })) };
  } catch { return { round, items: [] }; }
}
const statusLabels: Record<string, Label | ""> = { complete: "", cancelled: "已停止", failed: "失败", interrupted: "上次运行中断" };
const figureRenderers = [{ language: "svg", component: SvgFence }, { language: "mermaid", component: MermaidFence }];
// Streamdown compares `plugins` by identity and its blocks compare plugin lists by identity: keep them stable, or
// every render re-parses every block (and re-runs KaTeX) of every message.
// Convert only an attribute-free break in a table cell. Keep raw HTML disabled everywhere.
function tableBreaks() {
  return (root: import("mdast").Root) => {
    function visit(node: import("mdast").Root | import("mdast").RootContent, cell = false) {
      if (!("children" in node)) return;
      for (const [index, child] of node.children.entries()) {
        if ("children" in child) visit(child, cell || node.type === "tableCell");
        else if ((cell || node.type === "tableCell") && child.type === "html" && /^<br\s*\/?>$/i.test(child.value)) {
          node.children[index] = { type: "break" };
        }
      }
    }
    visit(root);
  };
}
const remarkPlugins = [remarkGfm, tableBreaks, [remarkMath, { singleDollarTextMath: true }], ...remarkInk] as NonNullable<ComponentProps<typeof Streamdown>["remarkPlugins"]>;
const basePlugins = { code, cjk, renderers: figureRenderers };
function MessageLink({ href, title, children, "data-reference": claim }: ComponentProps<"a"> & { "data-reference"?: string }) {
  const { open } = useContext(FigureContext);
  if (!href) return <>{children}</>;
  if (href.startsWith("/api/sessions/")) {
    const query = new URLSearchParams(href.split("?")[1]), path = query.get("path"), line = Number(query.get("line")) || undefined;
    return path && open ? <button type="button" className="workspace-link" title={path + (line ? say(" 第 {line} 行", { line }) : "")} onClick={() => open(path, { line })}>{children}</button> : <>{children}</>;
  }
  const desktop = typeof document !== "undefined" && document.documentElement.dataset.desktop !== undefined;
  return <><a href={href} title={title} target={desktop ? undefined : "_blank"} rel="noopener noreferrer">{children}</a>
    {claim !== undefined && <ReferenceMark key={href} href={href} claim={claim} />}</>;
}
// Streamdown renders **bold** as <span class="font-semibold"> (a Tailwind class this app doesn't ship); use real elements.
const Strong = ({ children }: ComponentProps<"strong">) => <strong>{children}</strong>;
const figureComponents = { img: WorkspaceFigure, a: MessageLink, strong: Strong };

function resolveMessageLinks({ sessionId, cwd, origin, documentPath }: { sessionId?: string; cwd?: string; origin: string; documentPath?: string }) {
  const root = urlPath(cwd);
  const base = origin + root.split("/").map(encodeURIComponent).join("/") + "/" + (documentPath ?? "").split("/").map(encodeURIComponent).join("/");
  return (tree: Root) => {
    function visit(node: RootContent) {
      if (node.type !== "element" || node.tagName === "pre") return;
      for (const name of ["href", "src"]) if (typeof node.properties[name] === "string") node.properties[name] = linkTarget(cwd, node.properties[name]);
      if (documentPath && node.tagName === "img" && typeof node.properties.src === "string") {
        const src = node.properties.src;
        delete node.properties.src;
        if (src && !/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(src)) {
          try {
            const url = new URL(src, base);
            if (url.origin === origin && url.pathname.startsWith(root + "/")) node.properties.src = origin + url.pathname.slice(root.length);
          } catch { /* Invalid image path. */ }
        }
      }
      // `src/a.py:12` in a reply opens the code column at that line.
      const only = node.tagName === "code" && node.children.length === 1 && node.children[0].type === "text" ? node.children[0].value : "";
      if (sessionId && only && /^[^\s'"`$<>|;&*?=()]+$/.test(only) && codeFile.test(codeLocation(only).path) && !/^(?:[a-z][a-z\d+.-]*:\/\/|~|\.\.)/i.test(only)) {
        const { path, line } = codeLocation(only);
        const local = insideFolder(cwd, path)?.replace(/^\.\//, "");
        if (local !== undefined) {
          node.children = [{ type: "element", tagName: "a", properties: { href: origin + fileUrl(sessionId, local) + (line ? "&line=" + line : "") }, children: node.children }];
          return;
        }
      }
      if (node.tagName === "a" && typeof node.properties.href === "string") {
        const at = codeLocation(node.properties.href.trim());
        const coded = !/^[a-z]+:\/\//i.test(at.path) && codeFile.test(at.path);
        const source = coded ? at.path : node.properties.href.trim();
        let href = "";
        try {
          if (/^(?:https?:\/\/|\/\/)/i.test(source)) {
            const external = new URL(source, "https://localhost");
            if (external.origin !== origin) href = external.href;
          } else if (sessionId && cwd && source && !source.startsWith("#") && !/^[a-z][a-z\d+.-]*:/i.test(source)) {
            const url = new URL(source, base);
            const path = decodeURIComponent(url.pathname);
            if (url.origin === origin && path.startsWith(root + "/") && path.length > root.length + 1) {
              href = origin + fileUrl(sessionId, path.slice(root.length + 1)) + (coded && at.line ? "&line=" + at.line : "");
            }
          }
        } catch (error) { if (!(error instanceof TypeError || error instanceof URIError)) throw error; }
        if (href) node.properties.href = href;
        else { node.tagName = "span"; node.properties = {}; }
      }
      for (const child of node.children) visit(child);
    }
    for (const node of tree.children) visit(node);
  };
}

function renderKatex(base: Readonly<Record<string, string>>) {
  return (...args: Parameters<ReturnType<typeof rehypeKatex>>) => {
    // Tableaux are drawn from rewritten TeX; the formula's annotation (what copying and quoting take) keeps the reply's own.
    const originals = new Map<string, string>();
    const texts = (node: Root | RootContent, change: (value: string, parent: string) => string, parent = "") => {
      if (!("children" in node)) return;
      const name = node.type === "element" ? /\bmath-(?:inline|display)\b|\blanguage-math\b/.test(String(node.properties.className)) ? "math" : node.tagName : "";
      for (const child of node.children) {
        if (child.type === "text") child.value = change(child.value, name || parent);
        else if (child.type !== "doctype") texts(child, change, name === "math" ? name : "");
      }
    };
    texts(args[0], (value, parent) => {
      const drawn = parent === "math" ? youngTableaux(value) : value;
      if (drawn !== value) originals.set(drawn, value);
      return drawn;
    });
    rehypeKatex({ macros: { "\\slashed": "{\\mathrlap{\\,/}{#1}}", ...base }, trust: false, errorColor: "inherit" })(...args);
    if (originals.size) texts(args[0], (value, parent) => parent === "annotation" ? originals.get(value) ?? value : value);
  };
}

export function RenderMarkdown({ text, streaming = false, macros = emptyMacros, sessionId, codeControls = true, cwd, documentPath, open, allowFigureSave = false, verify = false }: {
  verify?: boolean;
  documentPath?: string;
  text: string; streaming?: boolean; macros?: Readonly<Record<string, string>>; sessionId?: string; codeControls?: boolean;
  cwd?: string; open?: OpenFile; allowFigureSave?: boolean;
}) {
  const [rendered, setRendered] = useState(text);
  useEffect(() => {
    if (!streaming) { setRendered(text); return; }
    const timer = setInterval(() => setRendered(current.current), 100);
    return () => clearInterval(timer);
  }, [streaming]);
  const current = useLatest(text);
  const source = streaming ? rendered : text;
  const normalized = useMemo(() => protectTableMathPipes(isolateDisplayMath(inkMarks(slashNotation(escapeCurrencyDollars(normalizeMathDelimiters(closeSvgFences(source))))))), [source]);
  const origin = typeof location === "undefined" ? "http://127.0.0.1:4317" : location.origin;
  const canSave = Boolean(sessionId && cwd && allowFigureSave);
  const figures = useMemo(() => ({ open, save: canSave ? async (svg: string) => {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId!)}/figures`, { method: "POST", headers: { "Content-Type": "image/svg+xml" }, body: svg });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? say("保存图形失败"));
    return result.path as string;
  } : undefined }), [open, canSave, sessionId]);
  // Mermaid diagrams are drawn by MermaidFence (into an image, cached), not by Streamdown's own plugin.
  const plugins = basePlugins;
  const controls = useMemo(() => ({ table: false, code: codeControls, mermaid: { copy: true, fullscreen: true, panZoom: false, download: false } }), [codeControls]);
  const rehypePlugins = useMemo(() => [[renderKatex, macros], [resolveMessageLinks, { sessionId, cwd, origin, documentPath }],
    [harden, { defaultOrigin: origin,
      allowDataImages: false, allowedImagePrefixes: sessionId ? [origin + "/"] : [],
      allowedLinkPrefixes: ["*"], linkBlockPolicy: "text-only", imageBlockPolicy: "remove" }], ...(verify && !streaming ? [referenceLinks] : [])] as NonNullable<ComponentProps<typeof Streamdown>["rehypePlugins"]>,
  [macros, sessionId, cwd, origin, documentPath, verify, streaming]);
  const urlTransform = useCallback((url: string, key: string) => {
    if (key === "href") return url.startsWith(origin + "/api/sessions/") ? url.slice(origin.length) : /^https?:\/\//i.test(url) ? url : "";
    if (!sessionId || !url) return "";
    const image = workspaceImagePath(url, cwd, origin);
    return image ? fileUrl(sessionId, image) : "";
  }, [sessionId, cwd, origin]);
  return <FigureContext.Provider value={figures}><Streamdown
    plugins={plugins}
    components={figureComponents}
    controls={controls}
    mode={streaming ? "streaming" : "static"}
    isAnimating={streaming}
    skipHtml
    remarkPlugins={remarkPlugins}
    rehypePlugins={rehypePlugins}
    urlTransform={urlTransform}
  >{normalized}</Streamdown></FigureContext.Provider>;
}

function useLatest<T>(value: T) {
  const [ref] = useState(() => ({ current: value }));
  ref.current = value;
  return ref;
}

function SourceDialog({ src, name, close }: { src: string; name: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState(say("正在读取…"));
  useEffect(() => {
    dialog.current?.showModal();
    const controller = new AbortController();
    void fetch(src, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error(say("读取附件失败"));
      setText(await response.text());
    }).catch(() => { if (!controller.signal.aborted) setText(say("读取附件失败，请检查文件是否仍在工作目录中。")); });
    return () => controller.abort();
  }, [src]);
  return createPortal(<dialog ref={dialog} className="figure-dialog source-dialog" aria-label={name} onClose={close}>
    <div className="figure-toolbar"><span>{name}</span>
      <button type="button" aria-label={say("关闭源码")} onClick={() => dialog.current?.close()}><Icon name="close" /></button>
    </div>
    <pre>{text}</pre>
  </dialog>, document.body);
}

function HandoffInfo({ text }: { text: string }) {
  const details = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useDismiss(open, () => { if (details.current) details.current.open = false; }, () => [details.current]);
  return <details ref={details} className="handoff-info" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary title={say("查看这一轮实际发给模型的上下文")} aria-label={say("查看交接上下文")}><Icon name="info" size={13} /></summary>
    <pre>{text}</pre>
  </details>;
}

function UserBubble({ children }: { children: ReactNode }) {
  const body = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const node = body.current!;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setLong(entry.contentRect.height > 8 * parseFloat(getComputedStyle(node).lineHeight));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return <div className="bubble">
    <div className={expanded ? "user-body" : "user-body folded"} onFocusCapture={() => setExpanded(true)}>
      <div ref={body} className="markdown">{children}</div>
    </div>
    {long && <button type="button" className="fold-toggle" aria-expanded={expanded} onClick={() => {
      if (expanded) body.current?.scrollIntoView({ block: "start" });
      setExpanded(!expanded);
    }}>
      {expanded ? say("收起") : say("展开全文")}
    </button>}
  </div>;
}

type Quote = (text: string, sourceId?: string) => void;
/** `label` and `title`: the short name and the full description of `run` (to the side panel, or back to the main window). */
export interface QuoteActions { label: string; title: string; run: Quote; here: Quote; newTab?: Quote }
// Each quote joins the target composer's list; several passages go out together as one message.
export function QuoteButtons({ actions, text, id, done }: { actions: QuoteActions; text: string; id?: string; done?: () => void }) {
  function button(label: string, title: string, icon: "quote" | "side" | "compose", run: Quote) {
    return <button type="button" className="labeled" title={title} aria-label={title}
      onClick={() => { run(text, id); done?.(); }}><Icon name={icon} size={done ? 14 : 15} /><span>{label}</span></button>;
  }
  return <>
    {button(say("引用"), say("引用到本会话的输入框，可连续引用多段"), "quote", actions.here)}
    {button(actions.label, actions.title, "side", actions.run)}
    {actions.newTab && button(say("新标签"), say("引用到一个新的侧栏标签；还没发出前，再引用的段落都进这个标签"), "compose", actions.newTab)}
  </>;
}

/** Memoised: with the stable, id-taking handlers MessageList passes, history messages never re-render while a reply
 * streams or the user types. */
function commandResults(tools: NonNullable<import("../server/types.js").Message["tools"]>) {
  let zero = 0, failed = 0, unknown = 0, earlier = 0;
  for (const tool of tools) {
    if (tool.exitCode === undefined) { if (tool.command) unknown++; continue; }
    if (tool.exitCode !== 0) failed++;
    else if (tool.beforeEdit) earlier++;
    else zero++;
  }
  return [zero && say("退出码 0 × {count}", { count: zero }), failed && say("非零退出 × {count}", { count: failed }),
    earlier && say("修改前执行 × {count}", { count: earlier }), unknown && say("无退出码 × {count}", { count: unknown })].filter(Boolean).join(" · ");
}

export const Message = memo(function Message({ item, runtime, modelLabel, streaming, macros, onPin: pinById, onDelete, onRetry: retryById, onEdit: editById, beingEdited, pinned, sessionId, open, transfer, cwd, allowFigureSave, picked, onPick: pickById, showChanges, undo, undone, showWorkers, runtimeLabels }: {
  item: ChatMessage; runtime?: string; modelLabel?: string; streaming?: boolean; macros?: Readonly<Record<string, string>>;
  onPin?: (id: string) => void; onDelete?: (id: string) => void; onRetry?: (id: string) => void; onEdit?: (id: string) => void; beingEdited?: boolean;
  pinned?: boolean; sessionId?: string; open?: OpenFile;
  transfer?: QuoteActions;
  cwd?: string; allowFigureSave?: boolean;
  picked?: boolean; onPick?: (id: string, range: boolean) => void;
  showChanges?: (id: string) => void;
  /** Takes the turn's changes back, or (`undone`) brings them forward again. */
  undo?: (id: string, redo: boolean) => void; undone?: boolean;
  showWorkers?: (ids: string[]) => void; runtimeLabels?: Readonly<Record<string, string>>;
}) {
  useLanguage();
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  function messageMenu(event: ReactMouseEvent) {
    if (!onDelete || picking || !transfer?.newTab || !window.getSelection()?.isCollapsed ||
        (event.target as Element).closest("a,button,input,textarea,img,pre,code")) return;
    event.preventDefault();
    setMenu({ x: event.clientX, y: event.clientY });
  }
  const remove = onDelete && <>
    <button type="button" title={say("从 Rymoux 删除消息")} aria-label={say("删除消息")}
      onClick={() => onDelete(item.id)}><Icon name="trash" size={15} /></button>
    {menu && <ContextMenu {...menu} close={() => setMenu(undefined)}>
      <MenuItem icon="trash" danger label={say("删除消息…")} onSelect={() => onDelete(item.id)} />
    </ContextMenu>}
  </>;
  const onPin = pinById && (() => pinById(item.id));
  const onRetry = retryById && (() => retryById(item.id));
  const onEdit = editById && (() => editById(item.id));
  const onPick = pickById && ((range: boolean) => pickById(item.id, range));
  const [copied, setCopied] = useState<"" | "ok" | "fail">("");
  const [preview, setPreview] = useState<{ src: string; name: string }>();
  const label = item.status && statusLabels[item.status];
  const status = item.stopReason === "interjected" ? say("插话，停在这里") : label && say(label);
  const conventions = useMemo(() => item.role === "assistant" ? splitConventions(item.content) : { body: item.content, conventions: [] }, [item.content, item.role]);
  const picking = onPick !== undefined;
  const pickProps = picking ? {
    role: "checkbox", "aria-checked": Boolean(picked), tabIndex: 0,
    onClickCapture: (event: ReactMouseEvent) => { event.preventDefault(); event.stopPropagation(); onPick!(event.shiftKey); },
    onKeyDown: (event: ReactKeyboardEvent) => { if (event.key === " " || event.key === "Enter") { event.preventDefault(); onPick!(event.shiftKey); } },
  } : {};
  const check = picking && <span className="pick" aria-hidden="true"><Icon name={picked ? "circleCheck" : "circle"} size={18} /></span>;
  const source = [runtime ?? item.runtimeId ?? say("助手"), modelLabel].filter(Boolean).join(" · ");
  const files = sessionId && item.attachments && item.attachments.length > 0 && <div className="attachments">
    {item.attachments.map(file => {
      const src = fileUrl(sessionId, file.path);
      if (file.kind === "image") return <ImageAttachment key={file.path} src={src} name={file.name} open={() => open?.(file.path, { system: true })} />;
      const source = file.mimeType === "text/plain" && !/\.(txt|qmd)$/i.test(file.path);
      const title = source ? say("查看源码") : /\.(docx?|xlsx?|pptx?|zip|bin)$/i.test(file.path) ? say("在访达中显示") : say("用系统程序打开");
      return <button type="button" key={file.path} className="file" title={title}
        onClick={() => source ? setPreview({ src, name: file.name }) : open?.(file.path, { system: true })}>
        <Icon name="paperclip" inline /><span>{file.name}</span>
      </button>;
    })}
    {preview && <SourceDialog {...preview} close={() => setPreview(undefined)} />}
  </div>;
  // Delegation results that Rymoux handed the main agent: a compact card, not something the user said.
  if (item.role === "user" && item.origin === "delegation") {
    const report = delegationReport(item.content);
    return <article onContextMenu={messageMenu} data-message={item.id} className={"message assistant report" + (picking ? " pickable" : "") + (picked ? " picked" : "")} {...pickProps}>
      {check}
      <div className="meta"><Icon name="agents" size={14} /><span className="source">{say("后台任务报告")}</span>{report.round && <span className="role">· {report.round}</span>}</div>
      {report.items.length > 0 && <div className="activity"><ul>{report.items.map((entry) =>
        <li key={entry.id} data-status={entry.status === "done" ? "completed" : "failed"}><span className="dot" />#{entry.id}{entry.summary && " · " + inLanguage(entry.summary)}<small>{reportStatus[entry.status] ? say(reportStatus[entry.status]) : entry.status}</small></li>)}</ul></div>}
      <details className="activity"><summary>{say("完整报告")}<Icon name="chevron" size={13} /></summary>
        <RenderMarkdown text={item.content} macros={macros} sessionId={sessionId} cwd={cwd} open={open} codeControls={false} />
      </details>
      {!picking && remove && <div className="message-actions">{remove}</div>}
    </article>;
  }
  if (item.role === "user") return <article onContextMenu={messageMenu} data-message={item.id} className={"message user" + (beingEdited ? " being-edited" : "") + (pinned ? " pinned" : "") + (picking ? " pickable" : "") + (picked ? " picked" : "")} {...pickProps}>
    {check}
    {files}
    {item.content && <UserBubble><RenderMarkdown text={item.content} macros={macros} sessionId={sessionId} cwd={cwd} open={open} codeControls={false} /></UserBubble>}
    {item.edits && item.edits.length > 0 && <EditNote edits={item.edits} />}
    {item.view && <p className="view-note" title={say("这条消息附上了当时代码界面里的内容")}><Icon name="code" size={13} />{item.view.active ? say("代码界面：{file}", { file: item.view.active.slice(item.view.active.lastIndexOf("/") + 1) }) : say("代码界面")}</p>}
    {item.specs && item.specs.length > 0 && <SpecNote ids={item.specs} at={item.createdAt} />}
    {!picking && (onPin || onEdit || onDelete) && <div className="message-actions">
      {onEdit && <button type="button" title={say("放回输入框修改")} aria-label={say("编辑")} onClick={onEdit}><Icon name="edit" size={15} /></button>}
      {onPin && <button type="button" className={pinned ? "on" : ""} title={pinned ? say("取消固定") : say("固定为本会话要点（交接时一定会带上）")} aria-label={say("固定")} onClick={onPin}><Icon name="pin" size={15} /></button>}
      {remove}
    </div>}
  </article>;
  return <article onContextMenu={messageMenu} data-message={item.id} className={"message assistant" + (pinned ? " pinned" : "") + (streaming ? " streaming" : "") + (picking ? " pickable" : "") + (picked ? " picked" : "")}
    data-runtime={item.runtimeId} data-chars={streaming ? item.content.length : undefined} {...pickProps}>
    {check}
    <div className="meta"><span className="agent-dot" style={{ background: runtimeColor(item.runtimeId) }} /><span className="source">{source}</span>{item.roleName && <span className="role">· {builtIn(item.roleName)}</span>}
      {item.session === "new" && <span className="session-tag" title={say("这一轮新开了 Agent 的 CLI 会话，之前的对话通过交接单带上")}>{say("新会话@@CLI")}</span>}
      {item.usage && <UsageNote usage={item.usage} />}
      {item.sentContext && <HandoffInfo text={item.sentContext} />}
    </div>
    {item.tools && item.tools.length > 0 && <details className="activity">
      <summary><Icon name="wrench" size={14} />{say("使用了 {count} 个工具", { count: item.tools.length })}
        {pageSystem.command && !streaming && <span className="exit-summary" title={say("仅记录命令退出码，测试结果请核对实际输出")}>{commandResults(item.tools)}</span>}<Icon name="chevron" size={13} /></summary>
      <ul>{item.tools.map((tool) => <li key={tool.id} data-status={tool.status}><span className="dot" /><span className="tool-name">{inLanguage(tool.title)}</span><small>{pageSystem.command && tool.exitCode !== undefined
        ? [say("退出码 {code}", { code: tool.exitCode }), tool.beforeEdit && say("修改前")].filter(Boolean).join(" · ")
        : pageSystem.command && tool.command && !streaming ? say("无退出码")
        : pageSystem.command && tool.status === "completed" ? say("完成")
        : pageSystem.command && tool.status === "failed" ? say("失败") : tool.status}</small></li>)}</ul>
    </details>}
    <Layered id={item.id} text={conventions.body} streaming={streaming} render={{ verify: true, macros, sessionId, cwd, open, allowFigureSave }} />
    {!streaming && conventions.conventions.map((text) => <ConventionTag key={text} sessionId={sessionId} text={text} />)}
    {sessionId && item.figures?.length ? <section className="generated-figures" aria-label={say("本轮生成的图")}>
      <h3>{say("本轮生成的图")}</h3>
      <FigureContext.Provider value={{ open }}>
        {item.figures.map((path) => <WorkspaceFigure key={path} src={fileUrl(sessionId, path)} alt={path.split("/").at(-1)} />)}
      </FigureContext.Provider>
    </section> : null}
    {sessionId && open && item.files?.length ? <Deliverables files={item.files} session={sessionId} cwd={cwd} open={open} /> : null}
    {streaming && item.content && <span className="typing"><Musing /></span>}
    {files}
    {showChanges && !streaming && item.changes && item.changes.before !== item.changes.after &&
      <div className="turn-changes-row"><button type="button" className="turn-changes" title={undone ? say("这一轮的改动已撤回，点击查看") : say("查看这一轮改了哪些文件")} onClick={() => showChanges(item.id)}><Icon name="diff" size={14} />{undone ? say("已撤回") : say("改动")}<Icon name="chevronRight" size={13} /></button>
        {undo && <button type="button" className="turn-changes" title={undone ? say("把这一轮的改动放回来") : say("把文件改回这一轮开始前的样子")} onClick={() => undo(item.id, Boolean(undone))}><Icon name={undone ? "redo" : "undo"} size={13} />{undone ? say("恢复") : say("撤回")}</button>}</div>}
    {showWorkers && !streaming && item.delegations?.map((note, index) => {
      // A delegate call lists the items it queued; a delivery lists the results this turn received and what they changed.
      // Notes written by 0.5.8 (DLG1) had no item ids.
      if (!note.items) return null;
      const items = note.items.map((id) => "#" + id).join(say("、"));
      const files = new Set(note.changes?.flatMap(({ files }) => files.map(({ path }) => path))).size;
      return <button type="button" key={index} className="turn-changes" title={say("打开下派活动")} onClick={() => showWorkers(note.items)}>
        <Icon name="agents" size={14} />{note.workers.length ? say("收到 {items} 的结果", { items }) : say("下派 {count} 项 · {items}", { count: note.items.length, items })}
        {files > 0 && say(" · 改了 {files} 个文件", { files })}{note.truncated ? say(" · 未全部完成") : ""}<Icon name="chevronRight" size={13} /></button>;
    })}
    {status && <p role="status" className={"turn-status " + (item.status ?? "")}>{status}{item.error ? " · " + inLanguage(item.error) : ""}</p>}
    {!streaming && !picking && <div className={"message-actions" + (onRetry ? " latest" : "")}>
      {item.content && <button type="button" title={copied === "fail" ? say("复制失败") : say("复制 Markdown")} aria-label={say("复制")} onClick={async () => {
        try { await navigator.clipboard.writeText(plainLayers(item.content)); setCopied("ok"); }
        catch { setCopied("fail"); }
        setTimeout(() => setCopied(""), 1500);
      }}><Icon name={copied === "ok" ? "check" : "copy"} size={15} /></button>}
      {onRetry && <button type="button" title={say("重新生成")} aria-label={say("重试")} onClick={onRetry}><Icon name="retry" size={15} /></button>}
      {onPin && <button type="button" className={pinned ? "on" : ""} title={pinned ? say("取消固定") : say("固定为本会话要点（交接时一定会带上）")} aria-label={say("固定")} onClick={onPin}><Icon name="pin" size={15} /></button>}
      {transfer && item.content && <QuoteButtons actions={transfer} text={item.content} id={item.id} />}
      {remove}
    </div>}
  </article>;
});
