import { memo, startTransition, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CardInput, CardKind } from "../server/knowledge.js";
import { locate, searchTerms } from "../server/match.js";
import { ReadingRail } from "./ReadingRail.js";
import { selectionText } from "./selection.js";
import { useStable } from "./hooks.js";
import type { Message as ChatMessage, SessionMeta } from "../server/types.js";
import type { Inflight, RuntimeInfo } from "./api.js";
import { Message, QuoteButtons, type QuoteActions } from "./Message.js";
import { modelName } from "./ModelPicker.js";
import { agentLabel } from "../server/agents/index.js";
import { PermissionCard } from "./PermissionCard.js";
import type { OpenFile } from "./codeLink.js";
import { Icon } from "./Icon.js";
import { Musing } from "./Musing.js";
import { ContextMenu, MenuItem } from "./ui.js";
import { say } from "../i18n/index.js";
import { useLanguage } from "./language.js";

export interface Selection { picked: string[]; set: (ids: string[]) => void }

export const MessageList = memo(function MessageList({ target, visible, sessionId, meta, messages, inflight, runtime, runtimes, macros, welcome, pin, open, approve, retry: resend, edit, editing, deleteMessage, disabled, transfer, picking, showChanges, undo, undone, showWorkers, onFormula }: {
  target?: { messageId: string; query?: string };
  visible: boolean; sessionId?: string; meta?: SessionMeta; messages: ChatMessage[]; inflight: Inflight | null;
  runtime?: RuntimeInfo; runtimes: RuntimeInfo[]; macros: Readonly<Record<string, string>>; welcome?: ReactNode;
  pin: (id: string) => void; open: OpenFile; approve: (request: string, option: string) => void;
  deleteMessage?: (id: string) => void;
  retry: (id: string) => Promise<boolean>; disabled: boolean;
  /** Takes the last message back into the composer; `editing`: the one that is there now. */
  edit?: (id: string) => void; editing?: string;
  transfer?: QuoteActions;
  picking?: Selection; showChanges?: (id: string) => void; undo?: (id: string, redo: boolean) => void; undone?: string[]; showWorkers?: (ids: string[]) => void;
  onFormula: (action: "copy" | "quote" | "review", tex: string, source?: string, sourceId?: string) => void;
}) {
  useLanguage();
  const runtimeLabels = useMemo(() => Object.fromEntries(runtimes.map(({ id, label }) => [id, label])), [runtimes]);
  // "Back to latest" only shows while the reader is scrolling far from the bottom, then fades out.
  const [away, setAway] = useState(false);
  const hover = useRef(false);
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(idle.current), []);
  function rest() {
    clearTimeout(idle.current);
    idle.current = setTimeout(() => { if (!hover.current) setAway(false); }, 1400);
  }
  const anchor = useRef<number | undefined>(undefined);
  const pick = useStable((id: string, range: boolean) => {
    if (!picking) return;
    const index = messages.findIndex((item) => item.id === id);
    if (index < 0) return;
    const on = !picking.picked.includes(id);
    let ids = [id];
    if (range && anchor.current !== undefined) {
      const [from, to] = [Math.min(anchor.current, index), Math.max(anchor.current, index)];
      ids = messages.slice(from, to + 1).map((item) => item.id);
    }
    anchor.current = index;
    const next = new Set(picking.picked);
    for (const item of ids) { if (on) next.add(item); else next.delete(item); }
    picking.set(messages.filter((item) => next.has(item.id)).map((item) => item.id));
  });
  const retry = useStable((id: string) => void resend(id));
  const flow = useRef<HTMLDivElement>(null);
  const [image, setImage] = useState<{ x: number; y: number; node: HTMLImageElement; sourceId: string }>();
  function collect(kind: CardKind, messageId: string, text: string, node?: HTMLImageElement) {
    if (!sessionId || messageId === "stream") return;
    // One click: the source and the title come from the message; topic and tags are left for later.
    const where = meta?.title.replace(/\s+/g, " ").trim() || say("会话");
    const title = (kind === "图片" ? node?.alt : [...text.trim().replace(/\s+/g, " ")].slice(0, 36).join("")) || where + " · " + kind;
    const draft: CardInput = { sessionId, messageId, kind, title, topic: "", text, verified: false, links: [], tags: [] };
    if (node) {
      try {
        if (!node.naturalWidth || !node.naturalHeight) throw new Error();
        const canvas = document.createElement("canvas");
        // A drawing is as sharp as it is drawn large, and its own size is often small. (Those made in the page are blobs.)
        const drawing = node.src.startsWith("blob:") || /\.svg(?:&|$)/i.test(node.src), longest = Math.max(node.naturalWidth, node.naturalHeight);
        const scale = Math.min(drawing ? Math.max(1, 2400 / longest) : 1, 4096 / longest);
        canvas.width = Math.max(1, Math.round(node.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(node.naturalHeight * scale));
        canvas.getContext("2d")!.drawImage(node, 0, 0, canvas.width, canvas.height);
        draft.png = canvas.toDataURL("image/png");
        if (!draft.png.startsWith("data:image/png;")) throw new Error();
      } catch {
        window.dispatchEvent(new CustomEvent("rymoux:collect-error", { detail: say("图片尚未载入或无法保存为 PNG") }));
        return;
      }
    }
    window.getSelection()?.removeAllRanges();
    setSelection(undefined);
    window.dispatchEvent(new CustomEvent("rymoux:collect", { detail: draft }));
  }
  const [formula, setFormula] = useState<{ x: number; y: number; tex: string; math: string; source?: string; sourceId?: string }>();
  const [selection, setSelection] = useState<{ text: string; sourceId?: string; x: number; y: number }>();
  useEffect(() => {
    if (!visible) { setSelection(undefined); return; }
    let dragging = false;
    function selectedRange() {
      const current = window.getSelection();
      if (!current?.rangeCount || current.isCollapsed || !flow.current?.contains(current.anchorNode) ||
          !flow.current.contains(current.focusNode)) return;
      const range = current.getRangeAt(0);
      const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
      if (start?.closest("textarea, input, [contenteditable]")) return;
      return { range, article: start?.closest(".message") };
    }
    const copy = (event: ClipboardEvent) => {
      if (!event.clipboardData || (event.target instanceof Element && event.target.closest("textarea, input"))) return;
      const picked = selectedRange();
      if (!picked) return;
      const text = selectionText(picked.range);
      if (text) { event.clipboardData.setData("text/plain", text); event.preventDefault(); }
    };
    const update = () => {
      if (dragging) return;
      const picked = transfer && selectedRange();
      if (!picked?.article?.contains(picked.range.endContainer)) { setSelection(undefined); return; }
      const text = selectionText(picked.range);
      if (!text) { setSelection(undefined); return; }
      const rect = picked.range.getBoundingClientRect();
      setSelection({ text, sourceId: picked.article.getAttribute("data-message") ?? undefined, x: rect.left,
        y: rect.top >= 40 ? rect.top - 38 : Math.min(rect.bottom + 6, window.innerHeight - 38) });
    };
    const down = (event: PointerEvent) => {
      if ((event.target as Element).closest(".selection-quote")) return;
      dragging = true;
      setSelection(undefined);
      if (!(event.target as Element).closest(".katex")) setFormula(undefined);
    };
    const up = () => { if (dragging) { dragging = false; update(); } };
    document.addEventListener("copy", copy);
    document.addEventListener("selectionchange", update);
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
    return () => {
      document.removeEventListener("copy", copy);
      document.removeEventListener("selectionchange", update);
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
    };
  }, [visible, transfer]);
  // Mount long histories from the latest turn backwards, yielding to navigation between batches. Batches are measured
  // in text, not messages: typesetting costs by the formula, and a few long replies weigh more than many short ones.
  // Keep one box per message so the rail can restore an anchor while earlier math is still typesetting.
  const [first, setFirst] = useState<number>();
  const back = (from: number, budget: number, least: number) => {
    let index = from, size = 0;
    while (index > 0 && (from - index < least || size + messages[index - 1].content.length <= budget)) size += messages[--index].content.length;
    return index;
  };
  const begin = first ?? back(messages.length, 12_000, 2);
  const [warming, setWarming] = useState(true);
  useEffect(() => {
    if (!visible || !messages.length || !warming) return;
    const frame = requestAnimationFrame(() => {
      if (begin > 0) startTransition(() => setFirst(back(begin, 3_000, 1)));
      else { setFirst(0); setWarming(false); }
    });
    return () => cancelAnimationFrame(frame);
  }, [begin, visible, warming, messages.length]);
  const positioned = useRef<typeof target>(undefined);
  useEffect(() => {
    if (!target || !visible || warming || !flow.current || positioned.current === target) return;
    const article = flow.current.querySelector<HTMLElement>('article[data-message="' + CSS.escape(target.messageId) + '"]');
    if (!article) return;
    const terms = searchTerms(target.query ?? "");
    const holds = (node: Element) => terms.filter((term) => locate(term, node.textContent ?? "")).length;
    article.querySelector<HTMLButtonElement>('.fold-toggle[aria-expanded="false"]')?.click();
    for (const detail of article.querySelectorAll("details.fold, .report details.activity")) {
      if (!terms.length || holds(detail)) (detail as HTMLDetailsElement).open = true;
    }
    const frame = requestAnimationFrame(() => {
      positioned.current = target;
      const box = flow.current!;
      // The place that holds the most of the query's words.
      const found = [...article.querySelectorAll("p, li, pre, tr, .katex")].map((node) => ({ node, count: holds(node) }));
      const hit = found.reduce<typeof found[number] | undefined>((best, item) => item.count > (best?.count ?? 0) ? item : best, undefined)?.node;
      const rect = (hit || article).getBoundingClientRect();
      box.scrollTop += rect.top - box.getBoundingClientRect().top - Math.max(12, (box.clientHeight - rect.height) / 2);
      box.dispatchEvent(new Event("scroll"));
      article.classList.add("located");
    });
    const timer = setTimeout(() => article.classList.remove("located"), 2600);
    return () => { clearTimeout(timer); cancelAnimationFrame(frame); article.classList.remove("located"); };
  }, [target, visible, warming]);
  const [now, setNow] = useState(Date.now());
  const waiting = inflight && !inflight.text;
  useEffect(() => {
    if (!waiting) return;
    setNow(Date.now());
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(clock);
  }, [Boolean(waiting)]);
  const working: ChatMessage | undefined = inflight ? { id: "stream", role: "assistant", content: inflight.text, createdAt: "", tools: inflight.tools, remarks: inflight.remarks } : undefined;
  const latest = messages.at(-1);
  const latestUser = latest?.role === "user" ? latest : messages.at(-2)?.role === "user" ? messages.at(-2) : undefined;
  return <><div className="scroller" ref={flow} data-session-id={sessionId} onScroll={() => {
    const element = flow.current;
    if (element) {
      const distance = element.scrollHeight - element.clientHeight - element.scrollTop;
      setAway(distance > 320);
      if (distance > 320) rest();
    }
    setSelection(undefined);
    setFormula(undefined);
  }}>
    {welcome}
    <section aria-label={say("对话")} className={"thread" + (picking ? " selecting" : "") + (warming ? " warming" : "")}
      onContextMenuCapture={event => {
        const node = event.target;
        if (!(node instanceof HTMLImageElement) || picking) return;
        const sourceId = node.closest("article")?.dataset.message;
        if (!sourceId || sourceId === "stream") return;
        event.preventDefault(); event.stopPropagation();
        setImage({ x: event.clientX, y: event.clientY, node, sourceId });
      }}
      onClick={event => {
        const target = event.target as Element;
        // A file the agent cited: open it (inside the working folder by its relative path).
        const cite = target.closest<HTMLElement>(".file-cite")?.dataset.path;
        if (cite && !picking) {
          const root = meta?.cwd?.replace(/\/+$/, "");
          open(root && cite.startsWith(root + "/") ? cite.slice(root.length + 1) : cite, { reveal: event.altKey });
          return;
        }
        if (picking || target.closest("a,button") || !window.getSelection()?.isCollapsed) return;
        const node = target.closest(".katex");
        const tex = node?.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
        if (!node || !tex) return;
        const math = node.closest(".katex-display") ? "$$\n" + tex + "\n$$" : "$" + tex + "$";
        setFormula({ x: event.clientX, y: event.clientY, tex, math, sourceId: node.closest("article")?.dataset.message, source: node.closest("article")?.dataset.runtime });
      }}>
      {messages.map((item, index) => index < begin
        ? <div key={item.id} aria-busy="true" style={{ height: 360 }} />
        : <Message key={item.id} item={item}
        picked={picking ? picking.picked.includes(item.id) : undefined} onPick={picking ? pick : undefined} runtime={agentLabel(runtimes, item.runtimeId)}
        modelLabel={modelName(runtimes, item.runtimeId, item.model)} sessionId={sessionId} open={open} macros={macros}
        cwd={meta?.cwd} allowFigureSave={meta?.kind !== "side"}
        pinned={meta?.pinnedMessageIds.includes(item.id)} onPin={inflight ? undefined : pin}
        onDelete={disabled || inflight ? undefined : deleteMessage}
        onEdit={disabled || inflight || item !== latestUser ? undefined : edit} beingEdited={item.id === editing}
        onRetry={disabled || inflight || !latestUser || item !== latest || item.role !== "assistant" ? undefined : retry} transfer={transfer} showChanges={showChanges} undo={disabled || inflight ? undefined : undo} undone={undone?.includes(item.id)}
        showWorkers={showWorkers} runtimeLabels={runtimeLabels} />)}
      {waiting && <p className="turn-wait"><Musing label={inflight.phase === "starting" ? say("正在启动 {value}…", { value: runtime?.label ?? say("模型") }) : undefined}
        seconds={inflight.phase === "starting" ? undefined : Math.max(0, Math.floor((now - inflight.startedAt) / 1000))} /></p>}
      {inflight?.thought && <details className="activity thought"><summary>{say("思考过程")}</summary><pre>{inflight.thought}</pre></details>}
      {working && <Message item={working} runtime={runtime?.label} macros={macros} sessionId={sessionId} cwd={meta?.cwd} open={open} allowFigureSave={meta?.kind !== "side"} streaming />}
      {inflight?.permissions.map((request) => <PermissionCard key={request.requestId} request={request} onSelect={(option) => approve(request.requestId, option)} />)}
    </section>
    {image && <ContextMenu x={image.x} y={image.y} close={() => setImage(undefined)}>
      <MenuItem icon="book" label={say("收藏@@动作")} onSelect={() => collect("图片", image.sourceId, "", image.node)} />
    </ContextMenu>}
    {/* A clicked formula gets the same toolbar as selected text (quote here, to the other window, a new tab), plus its own. */}
    {formula && !picking && transfer && <div className="selection-quote" role="toolbar" aria-label={say("选中的公式")} style={{ top: formula.y >= 50 ? formula.y - 44 : formula.y + 14 }} ref={node => {
        if (node) node.style.left = Math.max(6, Math.min(formula.x - 20, window.innerWidth - node.offsetWidth - 6)) + "px";
      }}
      onMouseDown={(event) => event.preventDefault()}>
      <QuoteButtons actions={transfer} text={formula.math} id={formula.sourceId} done={() => setFormula(undefined)} />
      <button type="button" className="labeled" title={say("复制公式的 TeX 源码")} onClick={() => { onFormula("copy", formula.tex); setFormula(undefined); }}><Icon name="copy" size={14} /><span>{say("复制 TeX")}</span></button>
      <button type="button" className="labeled" title={say("让另一个模型只核对这一步")} onClick={() => { onFormula("review", formula.math, formula.source, formula.sourceId); setFormula(undefined); }}><Icon name="shield" size={14} /><span>{say("核对")}</span></button>
      {formula.sourceId && formula.sourceId !== "stream" && <button type="button" className="labeled" onClick={() => { collect("公式", formula.sourceId!, formula.math); setFormula(undefined); }}><Icon name="book" size={14} /><span>{say("收藏@@动作")}</span></button>}
    </div>}
    {formula && !picking && !transfer && <ContextMenu x={formula.x} y={formula.y} close={() => setFormula(undefined)}>
      <MenuItem icon="copy" label={say("复制 TeX")} onSelect={() => onFormula("copy", formula.tex)} />
      <MenuItem icon="quote" label={say("添加到引用栏")} onSelect={() => onFormula("quote", formula.math, formula.source, formula.sourceId)} />
      {formula.sourceId && formula.sourceId !== "stream" && <MenuItem icon="book" label={say("收藏@@动作")} onSelect={() => collect("公式", formula.sourceId!, formula.math)} />}
      <MenuItem icon="shield" label={say("让另一个模型只核对这一步")} onSelect={() => onFormula("review", formula.math, formula.source, formula.sourceId)} />
    </ContextMenu>}
    <div className={"jump-latest" + (away && !picking ? " show" : "")}>
      <button type="button" aria-label={say("回到最新消息")} title={say("回到最新消息")} tabIndex={away ? 0 : -1}
        onMouseEnter={() => { hover.current = true; clearTimeout(idle.current); }} onMouseLeave={() => { hover.current = false; rest(); }}
        onClick={() => { const element = flow.current; if (element) element.scrollTo({ top: element.scrollHeight, behavior: "smooth" }); setAway(false); }}><Icon name="arrowDown" size={14} /></button>
    </div>
    {selection && transfer && <div className="selection-quote" role="toolbar" aria-label={say("选中的文字")} style={{ top: selection.y }} ref={node => {
        if (node) node.style.left = Math.max(6, Math.min(selection.x, window.innerWidth - node.offsetWidth - 6)) + "px";
      }}
      onMouseDown={(event) => event.preventDefault()}>
      {selection.sourceId && selection.sourceId !== "stream" && <button type="button" className="labeled" onClick={() => collect("文字", selection.sourceId!, selection.text)}>
        <Icon name="book" size={14} />{say("收藏@@动作")}</button>}
      <QuoteButtons actions={transfer} text={selection.text} id={selection.sourceId}
        done={() => { window.getSelection()?.removeAllRanges(); setSelection(undefined); }} />
    </div>}
  </div>
  {visible && sessionId && messages.length > 0 && <ReadingRail begin={begin} flow={flow} sessionId={sessionId} messages={messages}
    pinned={meta?.pinnedMessageIds} picking={!!picking} />}
  </>;
});
