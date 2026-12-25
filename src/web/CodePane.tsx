// The code column: the open files as tabs, the editor, and a file list that slides out of the way. Loaded when first used.
import { openSearchPanel } from "@codemirror/search";
import { EditorView } from "@codemirror/view";
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type DragEvent, type ReactNode } from "react";
import type { FolderEntry } from "../server/code.js";
import { api } from "./api.js";
import { docOf, docsVersion, lockDocs, openDoc, resolveClash, retrySave, showLine, subscribeDocs, textNow, type Doc } from "./codeDocs.js";
import { codeColumn, fileName, type CodeRef, type OpenFile } from "./codeLink.js";
import { Icon } from "./Icon.js";
import { QuoteButtons } from "./Message.js";
import { filePlace, keepFilePlace } from "./places.js";
import { readPreference, writePreference } from "./preferences.js";
import { askConfirm, askText, MenuItem, MenuSeparator } from "./ui.js";
import { desktopHandlers } from "./desktop.js";
import { FileMenu } from "./FileMenu.js";
import { clearRun, runOf, runsVersion, startRun, stopRun, subscribeRuns } from "./codeRuns.js";
import { codeFile } from "../server/codeFiles.js";
import type { FolderResults } from "../server/folders.js";
import { ImagePreview, isMarkdown, isPage, isTable, MarkdownPreview, PagePreview, PdfPreview, TablePreview } from "./CodePreview.js";
import { focusColumn, fold, walk } from "./keyboard.js";
import { type Label, inLanguage, locale, say } from "../i18n/index.js";

const TerminalView = lazy(() => import("./TerminalView.js").then(({ TerminalView }) => ({ default: TerminalView })));

export interface CodeQuote { here: (text: string, ref: CodeRef) => void; side: (text: string, ref: CodeRef) => void; newTab: (text: string, ref: CodeRef) => void }

function FileTree({ session, active, revision, open, menu }: { session: string; active?: string; revision: number; open: (path: string) => void; menu: (x: number, y: number, path: string, file: boolean) => void }) {
  const [folders, setFolders] = useState<Record<string, FolderEntry[] | string>>({});
  const [expanded, setExpanded] = useState<string[]>(() => active ? active.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/")) : []);
  useEffect(() => {
    if (active) setExpanded((current) => [...new Set([...current, ...active.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"))])]);
  }, [active]);
  useEffect(() => {
    let live = true;
    for (const folder of ["", ...expanded]) {
      void api<FolderEntry[]>(`/sessions/${session}/tree?path=${encodeURIComponent(folder)}`).catch((error: Error) => error.message)
        .then((entries) => { if (live) setFolders((current) => ({ ...current, [folder]: entries })); });
    }
    return () => { live = false; };
  }, [session, expanded, revision]);
  function level(folder: string, depth: number): ReactNode {
    const entries = folders[folder];
    if (entries === undefined) return null;
    if (typeof entries === "string") return <li className="tree-note">{entries}</li>;
    if (!entries.length) return <li className="tree-note" style={{ paddingLeft: 10 + depth * 12 }}>{say("空文件夹")}</li>;
    return entries.map((entry) => {
      const path = folder ? folder + "/" + entry.name : entry.name;
      const shown = entry.folder && expanded.includes(path);
      return <li key={path}>
        <button type="button" className={"tree-row" + (path === active ? " active" : "")} style={{ paddingLeft: 8 + depth * 12 }} title={path} aria-expanded={entry.folder ? shown : undefined}
          onClick={() => entry.folder ? setExpanded((current) => shown ? current.filter((item) => item !== path) : [...current, path]) : open(path)}
          onContextMenu={(event) => { event.preventDefault(); menu(event.clientX, event.clientY, path, !entry.folder); }}>
          {entry.folder ? <Icon name={shown ? "chevron" : "chevronRight"} size={12} /> : <span className="tree-indent" />}<span>{entry.name}</span>
        </button>
        {shown && <ul>{level(path, depth + 1)}</ul>}
      </li>;
    });
  }
  return <nav className="code-tree" aria-label={say("文件")} onKeyDown={(event) => {
    if (!walk(event, event.currentTarget, ".tree-row")) fold(event, (node) => node.closest("ul")?.parentElement?.querySelector<HTMLElement>(":scope > .tree-row"));
  }}><ul>{level("", 0)}</ul></nav>;
}

/** The last line that was asked for and shown: coming back to the file later leaves it where it was then. */
let shownLine = 0;
function Editor({ doc, line, quote }: { doc: Doc; line?: { number: number; token: number }; quote: CodeQuote }) {
  const holder = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<{ x: number; y: number; text: string; ref: CodeRef }>();
  useEffect(() => {
    const view = new EditorView({ parent: holder.current!, state: doc.state! });
    doc.view = view;
    const { top } = filePlace(doc.session, doc.path);
    if (top) requestAnimationFrame(() => { view.scrollDOM.scrollTop = top; });
    return () => { doc.state = view.state; doc.view = undefined; view.destroy(); };
  }, [doc]);
  // After the effect that made the view: a new target scrolls it, also when the same line is asked for again.
  useEffect(() => { if (line && line.token > shownLine) { shownLine = line.token; requestAnimationFrame(() => { if (doc.view) showLine(doc.view, line.number); }); } }, [doc, line?.token]);
  useEffect(() => {
    const node = holder.current!, { scrollDOM } = doc.view!;
    let dragging = false;
    const update = () => {
      const view = doc.view, range = view?.state.selection.main;
      if (dragging || !view || !range || range.empty || !view.hasFocus || !view.state.sliceDoc(range.from, range.to).trim()) { setSelection(undefined); return; }
      const from = view.state.doc.lineAt(range.from), last = view.state.doc.lineAt(range.to);
      // A selection that ends at the start of a line does not include that line.
      const to = last.from === range.to && last.number > from.number ? last.number - 1 : last.number;
      const at = view.coordsAtPos(range.from), box = node.getBoundingClientRect();
      if (!at) { setSelection(undefined); return; }
      setSelection({ text: view.state.sliceDoc(range.from, range.to), ref: { path: doc.path, from: from.number, to }, x: at.left, y: at.top - 38 >= box.top ? at.top - 38 : at.bottom + 6 });
    };
    const down = (event: PointerEvent) => { if (!(event.target as Element).closest(".selection-quote")) { dragging = true; setSelection(undefined); } };
    const up = () => { if (dragging) { dragging = false; setTimeout(update); } };
    const clear = () => setSelection(undefined), scrolled = () => { clear(); keepFilePlace(doc.session, doc.path, { top: scrollDOM.scrollTop }); };
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointerup", up);
    node.addEventListener("keyup", update);
    node.addEventListener("focusout", clear);
    scrollDOM.addEventListener("scroll", scrolled);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("pointerup", up); node.removeEventListener("keyup", update); node.removeEventListener("focusout", clear); scrollDOM.removeEventListener("scroll", scrolled); };
  }, [doc]);
  useEffect(() => {
    // ⌘L takes the selection to the conversation.
    const take = (event: Event) => { if (selection) { event.preventDefault(); quote.here(selection.text, selection.ref); setSelection(undefined); } };
    window.addEventListener("rymoux:quote-code", take);
    return () => window.removeEventListener("rymoux:quote-code", take);
  }, [selection]);
  const act = (run: (text: string, ref: CodeRef) => void) => () => { if (selection) run(selection.text, selection.ref); };
  return <>
    <div ref={holder} className="code-editor" />
    {selection && <div className="selection-quote" role="toolbar" aria-label={say("选中的代码")} style={{ top: selection.y }} ref={(node) => {
      if (node) node.style.left = Math.max(6, Math.min(selection.x, window.innerWidth - node.offsetWidth - 6)) + "px";
    }} onMouseDown={(event) => event.preventDefault()}>
      <QuoteButtons text={selection.text} done={() => setSelection(undefined)} actions={{ label: say("问侧栏"), title: say("引用到侧栏当前标签的输入框，带上文件名和行号"), run: act(quote.side), here: act(quote.here), newTab: act(quote.newTab) }} />
    </div>}
  </>;
}

const clock = (at: number) => new Date(at).toLocaleString(locale(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const seconds = (ms: number) => ms < 50 ? say("不到 0.1 秒") : say("{value} 秒", { value: (ms < 9950 ? (ms / 1000).toFixed(1) : Math.round(ms / 1000)) });
/** What the last run printed, under the code. */
function RunOutput({ session, edit, askAgent, height, handle }: { session: string; edit: () => void; askAgent: () => void; height?: CSSProperties; handle: ReactNode }) {
  const run = runOf(session)!;
  const output = useRef<HTMLPreElement>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (run.state !== "running") return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [run.state]);
  // Follows the output unless the reader scrolled up.
  const follow = useRef(true);
  useEffect(() => { const node = output.current; if (node && follow.current) node.scrollTop = node.scrollHeight; }, [run.out]);
  const state = run.state === "running" ? say("运行中 {value} 秒", { value: Math.max(0, Math.floor((now - run.started) / 1000)) }) : run.state === "done" ? say("完成，{seconds}", { seconds: seconds(run.ms) }) : run.state === "stopped" ? say("已停止") : say("失败（退出码 {value}）", { value: run.exit ?? say("未知") });
  return <section className="run-output" aria-label={say("运行结果")} style={height}>{handle}
    <header><span className={"run-state " + run.state} role="status">{state}</span><button type="button" className="run-command" title={say("修改命令")} disabled={run.state === "running"} onClick={edit}>{run.command}</button>
      {run.state === "failed" && <button type="button" className="run-button" onClick={askAgent}>{say("交给 AI")}</button>}
      {run.state !== "running" && <button type="button" className="icon-button" aria-label={say("关闭运行结果")} title={say("关闭")} onClick={() => clearRun(session)}><Icon name="close" size={13} /></button>}</header>
    {run.out && <pre ref={output} onScroll={(event) => { const node = event.currentTarget; follow.current = node.scrollHeight - node.clientHeight - node.scrollTop < 30; }}>{run.out}</pre>}
  </section>;
}

/** A long name gives way in its middle: what kind of file it is always shows. */
function TabName({ name }: { name: string }) {
  const dot = name.lastIndexOf("."), stem = dot > 0 ? name.slice(0, dot) : name;
  return <><span className="tab-stem">{stem}</span>{name.slice(stem.length)}</>;
}

const statusText: Record<Doc["status"], Label> = { saved: "已保存", dirty: "正在保存…", saving: "正在保存…", conflict: "有两个版本", error: "没有保存" };
const kindText: Record<string, Label> = { loading: "正在读取…", other: "这个文件不是文字，代码栏打不开。", large: "文件超过 2 MB，请用本机程序打开。" };

/** Nothing open here yet: a file is made, chosen from the list, or dropped from the Finder. */
function BlankTab({ locked, listed, list, create }: { locked: boolean; listed: boolean; list: () => void; create: (path: string) => Promise<void> }) {
  const [path, setPath] = useState(""), [problem, setProblem] = useState<string>();
  return <div className="code-empty blank-tab">
    <form onSubmit={(event) => { event.preventDefault(); if (path.trim() && !locked) void create(path).catch((error: Error) => setProblem(error.message)); }}>
      <input className="blank-path" type="text" aria-label={say("新文件的路径")} placeholder={say("新文件的路径，例如 src/a.py")} spellCheck={false} autoComplete="off" value={path} disabled={locked} onChange={(event) => { setPath(event.target.value); setProblem(undefined); }} />
      <button type="submit" className="button" disabled={locked || !path.trim()}>{say("新建文件")}</button>
    </form>
    {problem && <p className="blank-problem" role="alert">{problem}</p>}
    {!listed && <button type="button" className="button" onClick={list}>{say("打开文件")}</button>}
    <p>{locked ? say("AI 正在改文件，先不能新建；可以打开来看。") : listed ? say("也可以从左边的列表选一个，或把文件从访达拖到这里。") : say("也可以把文件从访达拖到这里。")}</p>
  </div>;
}
export function CodePane({ session, cwd, files, active, line, locked, revision, quote, select, show, closeFile, close, system, ask, report, tabs, terminal, setTerminal, folded, fold, leading, drop, create }: {
  /** The open files; "" is the blank tab, where one is chosen or made. */
  session: string; cwd?: string; files: string[]; active?: string; line?: { number: number; token: number }; locked: boolean;
  /** Counts up after every turn: the file list is read again. */
  revision: number;
  quote: CodeQuote; /** `show`: goes to one of the open tabs. */
  select: (path: string) => void; show: (path: string) => void; closeFile: (path: string) => void; close: () => void;
  /** Opens a file with another program, or shows it in the Finder. */
  system: OpenFile;
  /** Under the code: the terminal, or else the last run's output. */
  terminal: boolean; setTerminal: (on: boolean) => void;
  /** Whether the conversation has stepped aside, and the button for it (not in the side panel). */
  folded: boolean; fold?: () => void; leading?: ReactNode;
  /** Files dropped from the Finder, by their paths. */
  drop: (paths: string[]) => void;
  /** Makes a file, or opens the one that is there. */
  create: (path: string) => Promise<void>;
  /** Sends a message in the main conversation. */
  ask: (text: string) => void; report: (reason: unknown) => void;
  /** In the side panel: its tabs, above this pane's own. */
  tabs?: ReactNode;
}) {
  useSyncExternalStore(subscribeDocs, docsVersion);
  const [listed, showList] = useState(() => !files.length || readPreference("codeList") === "open");
  const setListed = (open: boolean) => { showList(open); writePreference("codeList", open ? "open" : "closed"); };
  const [menu, setMenu] = useState<{ x: number; y: number; path: string; file: boolean }>();
  const pane = useRef<HTMLElement>(null);
  useEffect(() => { for (const path of files) if (path) openDoc(session, path); }, [session, files]);
  useEffect(() => { lockDocs(session, locked); }, [session, locked]);
  useEffect(() => { if (!files.length) showList(true); }, [files.length]);
  // A pane that gets narrow puts its list away, which would cover the code there; wide again, it is as the user left it.
  const empty = useRef(!files.length);
  empty.current = !files.length;
  useEffect(() => {
    let narrow = false;
    const observer = new ResizeObserver(([entry]) => {
      const now = entry.contentRect.width > 0 && entry.contentRect.width < 520;
      if (now !== narrow && entry.contentRect.width > 0 && !empty.current) showList(!now && readPreference("codeList") === "open");
      narrow = now;
    });
    observer.observe(pane.current!);
    return () => observer.disconnect();
  }, []);
  const doc = active ? docOf(session, active) : undefined;
  useEffect(() => {
    // The app's 查找 menu goes to whichever part of the window has the focus.
    const find = () => { if (doc?.view && pane.current?.contains(document.activeElement)) openSearchPanel(doc.view); };
    window.addEventListener("rymoux:find", find);
    return () => window.removeEventListener("rymoux:find", find);
  }, [doc]);
  // Running the file, and the results of the folder (an agent's too): out of date once code was changed by hand.
  useSyncExternalStore(subscribeRuns, runsVersion);
  const run = runOf(session), running = run?.state === "running";
  const [results, setResults] = useState<FolderResults>();
  const [dismissed, setDismissed] = useState<number>();
  const [changed, setChanged] = useState(0);
  // The tab in front stays in view, also when the buttons beside the tabs leave them less room.
  useEffect(() => { pane.current!.querySelector('.code-tabs [aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [active, files, doc?.kind, locked, running]);
  const resultsAt = running ? undefined : doc?.hash;
  useEffect(() => {
    let live = true;
    void api<FolderResults>("/sessions/" + session + "/results").then((next) => { if (live) setResults(next); }).catch(() => undefined);
    return () => { live = false; };
  }, [session, revision, resultsAt, changed]);
  // What is under the code can be pulled higher or lower; both share the height.
  const body = useRef<HTMLDivElement>(null);
  const [belowHeight, setBelowHeight] = useState(() => Number(readPreference("belowHeight")) || undefined);
  const height = belowHeight ? { height: belowHeight, maxHeight: "calc(100% - 90px)" } : undefined;
  const pull = <div className="below-resize" role="separator" aria-orientation="horizontal" aria-label={say("调整高度")} title={say("拖动调整高度，双击恢复")}
    onPointerDown={(event) => { if (event.button) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); document.body.classList.add("resizing", "rows"); }}
    onPointerMove={(event) => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId) || !body.current) return;
      const section = event.currentTarget.parentElement!.getBoundingClientRect();
      setBelowHeight(Math.round(Math.max(80, Math.min(section.bottom - event.clientY, body.current.clientHeight - 90))));
    }}
    onLostPointerCapture={() => { document.body.classList.remove("resizing", "rows"); if (belowHeight) writePreference("belowHeight", String(belowHeight)); }}
    onDoubleClick={() => { setBelowHeight(undefined); writePreference("belowHeight", ""); }} />;
  // Files from the Finder: taken before the editor would paste their contents into the code.
  const [dropping, setDropping] = useState(false);
  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");
  async function dropped() {
    const paths = await desktopHandlers()?.droppedFiles?.postMessage(null);
    if (paths?.length) drop(paths); else report(new Error(say("只有 Mac 版的 Rymoux 能从访达拖入文件")));
  }
  // Tables show as tables, Markdown as it reads and pages as code, until switched.
  const switched = Boolean(doc && filePlace(session, doc.path).switched), [, redraw] = useState(0);
  const preview = doc?.kind === "text" && doc.status !== "conflict" && (isTable(doc.path) || isMarkdown(doc.path) ? !switched : isPage(doc.path) && switched);
  async function runFile(path: string, edit = false) {
    try {
      const known = await api<{ command?: string; confirmed: boolean }>(`/sessions/${session}/command?path=${encodeURIComponent(path)}`);
      const command = known.confirmed && !edit ? known.command! : await askText({ title: say("运行 {fileName}", { fileName: fileName(path) }), label: say("在工作目录里运行这条命令，以后点“运行”直接用它"), value: known.command ?? "", placeholder: "python3 " + path, confirm: say("运行") });
      if (!command) return;
      await codeColumn.flush();
      setDismissed(undefined);
      setTerminal(false);
      await startRun(session, path, command);
      setChanged((count) => count + 1);
    } catch (reason) { report(reason); }
  }
  async function settle() {
    const old = results!.old, remove = new Set(old.filter(({ replaced }) => replaced).map(({ path }) => path));
    if (!await askConfirm({ title: say("就用这一版？"), confirm: say("就用这一版"), message: <>{say("勾选的旧结果移到废纸篓，没勾的保留。更早的撤回记录也一起清掉。")}<span className="old-results">{old.map(({ path, at }) => <label key={path}><input type="checkbox" defaultChecked={remove.has(path)} onChange={(event) => { if (event.currentTarget.checked) remove.add(path); else remove.delete(path); }} /><span>{path}</span><small>{clock(at)}</small></label>)}</span></> })) return;
    try { setResults(await api<FolderResults>("/sessions/" + session + "/results", "POST", { remove: [...remove] })); for (const path of remove) if (files.includes(path)) closeFile(path); setChanged((count) => count + 1); }
    catch (reason) { report(reason); }
  }
  async function trash(path: string) {
    if (!results?.old.some((item) => item.path === path) && !await askConfirm({ title: say("移到废纸篓？"), message: path, confirm: say("移到废纸篓") })) return;
    try { await api("/sessions/" + session + "/trash", "POST", { path }); if (files.includes(path)) closeFile(path); setChanged((count) => count + 1); } catch (reason) { report(reason); }
  }
  const askAgent = () => ask(say("我在代码栏运行 `{command}` 失败了（退出码 {value}）。请找出原因并修好，再运行一遍确认。如果是缺少库，先说明要装什么，再装进这个项目自己的环境。\n\n````\n{value2}\n````", { command: run!.command, value: run!.exit ?? say("未知"), value2: run!.out.slice(-4000).trim() }));
  const made = results?.at !== undefined && dismissed !== results.at && (results.files.length > 0 || results.old.length > 0);
  const resultBar = results && made && !running && <div className="result-bar">
    {results.stale ? <span className="result-stale">{say("代码已改，结果还是旧的")}</span> : results.files.length > 0 && <span>{say("结果")}</span>}
    <span className="result-files">{results.files.slice(0, 8).map((path) => <button type="button" key={path} title={path} onClick={() => select(path)}>{fileName(path)}</button>)}{results.files.length > 8 && <small>{say("等 {count} 个", { count: results.files.length })}</small>}</span>
    {results.old.length > 0 && <button type="button" className="result-old" onClick={() => void settle()}>{say("旧结果 {count} 个…", { count: results.old.length })}</button>}
    {!run && <button type="button" className="icon-button" aria-label={say("收起结果")} title={say("收起")} onClick={() => setDismissed(results.at)}><Icon name="close" size={13} /></button>}
  </div>;
  const note = doc && (doc.kind === "missing" ? inLanguage(doc.message) : kindText[doc.kind] && say(kindText[doc.kind]));
  const fileTabs = <div className="side-tabs code-tabs" role="tablist" aria-label={say("打开的文件")}>
      <button type="button" className={"icon-button" + (listed ? " on" : "")} data-key="files" aria-label={say("文件列表")} aria-pressed={listed} title={(listed ? say("收起文件列表") : say("展开文件列表")) + "（⌘O）"} onClick={() => setListed(!listed)}><Icon name="folder" size={15} /></button>
      {files.map((path) => <div key={path} role="tab" tabIndex={0} aria-selected={path === active} className={"side-tab" + (path === active ? " active" : "")} title={path || say("新标签@@代码")} onContextMenu={(event) => { event.preventDefault(); if (path) setMenu({ x: event.clientX, y: event.clientY, path, file: !path.startsWith("/") }); }}
        onClick={() => show(path)} onKeyDown={(event) => { if (event.key === "Enter") show(path); }}>
        <span className="side-tab-label">{path ? <TabName name={fileName(path)} /> : say("新标签@@代码")}</span>
        <button type="button" aria-label={say("关闭 {fileName}", { fileName: path ? fileName(path) : say("新标签@@代码") })} title={say("关闭") + (path === active ? "（⌘W）" : "")} onClick={(event) => { event.stopPropagation(); closeFile(path); }}><Icon name="close" size={12} /></button>
      </div>)}
      <button type="button" className="icon-button side-new" aria-label={say("新标签@@代码")} title={say("新标签：新建或打开文件")} onClick={() => { select(""); focusColumn(tabs ? "side" : "code"); }}><Icon name="plus" size={15} /></button>
    </div>;
  return <section ref={pane} className="main side-session code-pane-body" aria-label={say("代码")}
    onDragOverCapture={(event) => { if (!hasFiles(event)) return; event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = "copy"; setDropping(true); }}
    onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false); }}
    onDropCapture={(event) => { if (!hasFiles(event)) return; event.preventDefault(); event.stopPropagation(); setDropping(false); void dropped().catch(report); }}>
    {dropping && <div className="drop-zone" aria-hidden="true"><div><Icon name="code" size={20} /><span>{say("松开以在代码栏打开")}</span></div></div>}
    <header className="pane-header">
      <div className="pane-lead">{leading}{fold && <button type="button" className="icon-button" aria-label={folded ? say("展开主会话") : say("收起主会话")} title={(folded ? say("展开主会话") : say("收起主会话")) + "（⌘⇧J）"} onClick={fold}><Icon name={folded ? "showMain" : "foldMain"} /></button>}{tabs ?? fileTabs}</div>
      <div className="pane-actions">
        {locked ? <span className="code-status">{say("AI 操作中，只能看")}</span> : doc?.kind === "text" && <span className={"code-status " + doc.status} role="status">{say(statusText[doc.status])}</span>}
        {doc?.kind === "text" && (isTable(doc.path) || isPage(doc.path) || isMarkdown(doc.path)) && <button type="button" className="run-button" data-key="source" title={say("切换显示方式（⌘⇧V）")} onClick={() => { keepFilePlace(session, doc.path, { switched: !switched }); redraw((count) => count + 1); }}>
          {isMarkdown(doc.path) ? preview ? say("看源文件") : say("看渲染后") : preview ? isTable(doc.path) ? say("看文字") : say("看代码") : isTable(doc.path) ? say("看表格") : say("预览")}</button>}
        <button type="button" className={"icon-button" + (terminal ? " on" : "")} aria-label={say("终端")} aria-pressed={terminal} title={terminal ? say("收起终端，里面的程序继续运行（⌃`）") : say("终端（⌃`）")} onClick={() => setTerminal(!terminal)}><Icon name="terminal" size={15} /></button>
        {running ? <button type="button" className="run-button" data-key="run" title={say("停止运行（⌘R）")} onClick={() => void stopRun(session).catch(report)}><Icon name="stop" size={12} />{say("停止")}</button>
          : doc?.kind === "text" && codeFile.test(doc.path) && <button type="button" className="run-button" data-key="run" title={say("运行这个文件（⌘R）")} onClick={() => void runFile(doc.path)}><Icon name="play" size={12} />{say("运行")}</button>}
        <button type="button" className="icon-button" aria-label={tabs ? say("隐藏侧栏") : say("合上代码栏")} title={tabs ? say("隐藏侧栏（⌘.）") : say("合上代码栏（⌘J）")} onClick={close}><Icon name={tabs ? "side" : "close"} /></button>
      </div>
    </header>
    <div ref={body} className={"code-body" + (listed ? " listed" : "")}>
      {tabs && <div className="code-subhead">{fileTabs}</div>}
      {doc?.status === "conflict" && <div className="code-notice" role="alert"><span>{say("这个文件在别处也被改过。红色是别处的版本，绿色是你的，留哪一份？")}</span>
        <button type="button" className="button" onClick={() => resolveClash(doc, false)}>{say("用别处的")}</button><button type="button" className="button" onClick={() => resolveClash(doc, true)}>{say("留我的")}</button></div>}
      {doc?.status === "error" && <div className="code-notice error" role="alert"><span>{say("没有保存：{message}", { message: inLanguage(doc.message ?? "") })}</span><button type="button" className="button" onClick={() => retrySave(doc)}>{say("重试")}</button></div>}
      <div className="code-split">
        {listed && <FileTree session={session} active={active} revision={revision + changed} open={(path) => { select(path); if (pane.current!.clientWidth < 520) showList(false); }} menu={(x, y, path, file) => setMenu({ x, y, path, file })} />}
        <div className="code-view">
          {!doc ? <BlankTab locked={locked} listed={listed} list={() => setListed(true)} create={async (path) => { await create(path); setChanged((count) => count + 1); }} />
            : preview && isTable(doc.path) ? <TablePreview key={doc.path} session={session} path={doc.path} text={textNow(doc)} />
            : preview && isMarkdown(doc.path) ? <MarkdownPreview key={doc.path} session={session} cwd={cwd} path={doc.path} text={textNow(doc)} open={(path, how) => path && !how?.system && !how?.reveal ? select(path) : system(path, how)} />
            : preview ? <PagePreview session={session} path={doc.path} version={doc.hash} />
            : doc.kind === "pdf" ? <PdfPreview key={doc.path} session={session} path={doc.path} version={revision + changed} open={() => system(doc.path)} />
            : doc.kind === "text" && doc.state ? <Editor key={doc.path} doc={doc} line={line} quote={quote} />
            : doc.kind === "image" ? <ImagePreview key={doc.path} session={session} path={doc.path} version={revision + changed} open={() => system(doc.path)} />
            : <div className="code-empty"><p>{note}</p>{["other", "large"].includes(doc.kind) && <button type="button" className="button" onClick={() => system(doc.path)}>{say("用本机程序打开")}</button>}</div>}
        </div>
      </div>
      {terminal && <section className="run-output terminal" aria-label={say("终端")} style={height}>{pull}
        <header><span className="run-state">{say("终端")}</span>{run && <button type="button" className="run-button" onClick={() => setTerminal(false)}>{say("看运行结果")}</button>}<span className="run-command" />
          <button type="button" className="icon-button" aria-label={say("结束终端")} title={say("结束终端和里面的程序")} onClick={() => { void api("/sessions/" + session + "/terminal/close", "POST", {}).catch(report); setTerminal(false); }}><Icon name="close" size={13} /></button></header>
        <Suspense><TerminalView session={session} ended={() => setTerminal(false)} report={report} /></Suspense>
      </section>}
      {run && !terminal && <RunOutput key={run.started} session={session} height={height} handle={pull} edit={() => void runFile(run.path, true)} askAgent={askAgent} />}
      {resultBar}
    </div>
    {menu && <FileMenu at={menu} session={session} cwd={cwd} open={system} close={() => setMenu(undefined)}>
      {menu.file && <><MenuSeparator /><MenuItem icon="trash" label={say("移到废纸篓")} danger onSelect={() => void trash(menu.path)} /></>}
    </FileMenu>}
  </section>;

}
