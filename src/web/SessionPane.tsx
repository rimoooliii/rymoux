import { loadDraft, saveDraft } from "./drafts.js";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent as ReactDragEvent, type ReactNode } from "react";
import katex from "katex";
import type { Attachment, Role, SessionMeta, SessionSummary } from "../server/types.js";
import { api, type Inflight, type RuntimeInfo, type SessionView, type Status } from "./api.js";
import { useStable } from "./hooks.js";
import { subscribe } from "./stream.js";
import { callOff, cutIn, cutInNow, isWaiting, watchWaiting } from "./cutIn.js";
import { quotedText, splitQuoted, type Quoted } from "./quoted.js";
import { Composer } from "./Composer.js";
import { desktopHandlers } from "./desktop.js";
import { Icon } from "./Icon.js";
import { SessionMemory } from "./SessionMemory.js";
import { SideWorkspace } from "./ActivityPanel.js";
import { SpecMenu, type SpecScope } from "./Specs.js";
import { rulesOf } from "../server/polishes.js";
import { usePolish, useSpecs } from "./specStore.js";
import { MessageList } from "./MessageList.js";
import { FindBar } from "./FindBar.js";
import { covered as overlaid } from "./shortcuts.js";
import { ModelMenu, ModeMenu, RoleMenu, type ModelChoices } from "./ModelPicker.js";
import { askConfirm, askText, ContextMenu, Dropdown, MenuItem, MenuLabel, MenuSeparator } from "./ui.js";
import type { SidebarProject } from "./ProjectList.js";
import { readPreference, writePreference } from "./preferences.js";
import { agents } from "../server/agents/index.js";
import { confirmMove } from "./moving.js";
import { codeColumn, codeRefLabel, fileName, type CodeRef, type OpenFile } from "./codeLink.js";
import { opaqueFile } from "../server/codeFiles.js";
import { inLanguage, language, locale, say, titled } from "../i18n/index.js";
import { sayWith } from "./language.js";

const emptyRoles: Role[] = [];
const emptyRuntimes: RuntimeInfo[] = [];
const emptyMacros: Readonly<Record<string, string>> = Object.freeze({});
const emptyMessages: SessionView["messages"] = [];
/** formulaSource: an independent check — the side session starts without the main conversation, so the reviewer sees only this. */
export interface DraftQuote { sourceId?: string; id: number; text: string; formulaSource?: string; code?: CodeRef }

function QuoteBar({ quotes, drop }: { quotes: DraftQuote[]; drop: (items: DraftQuote[]) => void }) {
  const [expanded, setExpanded] = useState(false);
  const more = quotes.length > 2;
  return <>
    {more && <button type="button" className="quote-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <Icon name={expanded ? "chevronUp" : "chevron"} size={13} />{say("{value} · {count} 条引用", { value: expanded ? say("收起") : say("展开全部"), count: quotes.length })}</button>}
    <div className="quote-list">
      {(more && !expanded ? quotes.slice(-1) : quotes).map(q =>
        <div key={q.id} className="shared-context draft-quote" aria-label={say("引用内容")}>
          <Icon name={q.formulaSource ? "shield" : q.code ? "code" : "quote"} size={14} />
          <span title={q.text}>{q.formulaSource ? say("公式核对 · ") : q.code ? codeRefLabel(q.code) + " · " : ""}{q.text.replace(/<br\s*\/?>/gi, " · ")}</span>
          <button type="button" aria-label={say("移除引用")} onClick={() => drop([q])}><Icon name="close" size={14} /></button>
        </div>)}
    </div>
  </>;
}

export interface Collaboration {
  parentId: string; parentTitle: string; parentRuntime?: string; history: SessionSummary[];
  /** Side conversations that belong to other conversations of the same project, or of none (`from`: that one's title). */
  others: { aside: SessionSummary; from: string; open: () => void }[]; project: boolean;
  /** `open`: a side session in a tab. */
  hide: () => void; open: (id: string) => void; tabs: ReactNode;
}

/** Those of the project's other conversations: a single line that shows none of them until it is opened. */
function OtherAsides({ others, project }: Pick<Collaboration, "others" | "project">) {
  const [open, setOpen] = useState(false);
  return <>
    <MenuItem label={project ? say("同项目其他会话的侧栏") : say("其他未分组会话的侧栏")} expanded={open} keep trailing={<Icon name={open ? "chevron" : "chevronRight"} size={13} />} onSelect={() => setOpen(!open)} />
    {open && others.map(({ aside, from, open }) => <MenuItem key={aside.id} label={titled(aside.title)} description={from} onSelect={open} />)}
  </>;
}

function previousSelection() {
  const value = readPreference("lastModel");
  return value ? JSON.parse(value) as { runtimeId: string; choices: ModelChoices } : undefined;
}

/** "刚才", "3 小时前", "昨天", "12 月 3 日". */
function when(value?: string) {
  if (!value) return "";
  const minutes = (Date.now() - Date.parse(value)) / 60_000;
  if (minutes < 60) return say("刚才");
  if (minutes < 24 * 60) return say("{value} 小时前", { value: Math.round(minutes / 60) });
  if (minutes < 48 * 60) return say("昨天");
  const date = new Date(value);
  return say("{month} 月 {day} 日", { month: language() === "zh" ? date.getMonth() + 1 : date.toLocaleDateString(locale(), { month: "short" }), day: date.getDate() });
}
/** The new conversation's greeting, by the time of day. */
function greeting(hour = new Date().getHours()) {
  return hour < 5 ? say("夜深了") : hour < 11 ? say("早上好") : hour < 13 ? say("中午好") : hour < 18 ? say("下午好") : hour < 23 ? say("晚上好") : say("夜深了");
}

export function SessionPane({ sessionId, status, roles, refreshStatus, refreshSessions, onSelect, onCreated = onSelect, onProjectRoles, leading, trailing, covered, initialDirectory, projects = [],
  collaboration, quotes = [], dropQuotes, quoteHere, requote, deleted, transfer, newSide, showChanges, showWorkers, manageRoles, visible = true, draftKey, target, recent, openCode, codeShown, away }: {
  /** Out of sight while only the nebula is looked at. */
  away?: boolean;
  target?: { messageId: string; query?: string };
  sessionId?: string; status?: Status; roles: Role[]; refreshStatus: (probe?: string) => Promise<void>; refreshSessions: () => Promise<void>;
  /** onCreated: the first message was sent, and this is the conversation it began. */
  onSelect: (id?: string) => void; onCreated?: (id: string) => void; onProjectRoles?: (roles: Role[]) => void; leading?: ReactNode; trailing?: ReactNode; covered?: boolean;
  initialDirectory?: string; projects?: SidebarProject[];
  collaboration?: Collaboration; quotes?: DraftQuote[]; dropQuotes?: (quotes: DraftQuote[]) => void;
  quoteHere?: (text: string, sourceId?: string) => void;
  /** Puts a message's quotes back before those waiting in the composer; returns their ids. */
  requote?: (quotes: Quoted[]) => number[]; deleted?: (id: string) => void;
  transfer?: (text: string, sourceId?: string) => void; manageRoles: () => void;
  /** Start a separate side tab for a question or an independent formula check. */
  newSide?: (text: string, sourceId?: string, formulaSource?: string) => void;
  /** Open the changes view: the session's uncommitted (or worktree) changes, or one turn's when a reply id is given. */
  showChanges?: (message?: string) => void;
  /** Opens the worker sessions of a delegation in the side panel. */
  showWorkers?: (ids: string[]) => void;
  /** False for a side tab in the background: it keeps receiving its turn but does not lay it out. */
  visible?: boolean;
  /** Where the unsent text and files are kept: the session id, "new", or a side tab's key. */
  draftKey?: string;
  /** A new conversation's page offers the latest conversations of its folder. */
  recent?: SessionSummary[];
  /** Opens a file of the working folder in the code column. */
  openCode?: (path: string, line?: number) => void;
  /** Side conversations: the code column on screen beside them, shared with each message unless turned off. */
  codeShown?: { files: string[]; active?: string };
}) {
  const [view, setView] = useState<SessionView>();
  const [live, setLive] = useState<Inflight | null>(null);
  const liveRef = useRef<Inflight | null>(null);
  const visibleRef = useRef(visible);
  const dirty = useRef(false);
  const [previous] = useState(() => {
    const last = previousSelection();
    // Rymoux's own modes: a side tab never inherits a main chat's right to write.
    return collaboration && last && agents[last.runtimeId]?.modes ? undefined : last;
  });
  const [runtimeOverride, setRuntimeOverride] = useState<string>();
  const [draftChoices, setDraftChoices] = useState<Record<string, ModelChoices>>(() => previous ? { [previous.runtimeId]: previous.choices } : {});
  const [draftRole, setDraftRole] = useState("general");
  const incoming = quotes.at(-1);
  const [draft, setDraft] = useState("");
  const [focusToken, setFocusToken] = useState(0);
  const [freshNative, setFreshNative] = useState(false);
  const [draftSharing, setDraftSharing] = useState(true);
  const [codeSharing, setCodeSharing] = useState(true);
  const [draftCwd, setDraftCwd] = useState(initialDirectory ?? "");
  const [editCwd, setEditCwd] = useState<string>();
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState("");
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [showMemory, setShowMemory] = useState(false);
  // An aside's own actions, from a right click on its tab.
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number }>();
  useEffect(() => {
    const show = (event: Event) => { const { id, x, y } = (event as CustomEvent<{ id: string; x: number; y: number }>).detail; if (id === sessionId) setTabMenu({ x, y }); };
    window.addEventListener("rymoux:tab-menu", show);
    return () => window.removeEventListener("rymoux:tab-menu", show);
  }, [sessionId]);
  useEffect(() => { if (!visible) setShowMemory(false); }, [visible]);
  const [memoryRevision, setMemoryRevision] = useState(0);
  const [project, setProject] = useState<{ macros: Readonly<Record<string, string>>; roles: Role[]; specs?: string[] }>({ macros: emptyMacros, roles: emptyRoles });
  // Specs: the library, and where each is used — this message, this conversation (before it exists: a draft choice), the project.
  const specLibrary = useSpecs(), polish = usePolish();
  const [onceSpecs, setOnceSpecs] = useState<string[]>([]);
  const [draftSpecs, setDraftSpecs] = useState<string[]>([]);
  const created = useRef<SessionMeta | undefined>(undefined);
  const pane = useRef<HTMLElement>(null);
  const [finding, setFinding] = useState<number>();
  const [dropping, setDropping] = useState(false);
  const dragDepth = useRef(0);
  const uploaded = useRef(new Map<File, Attachment>());
  // Editing the last message: it goes back into the composer with its quotes, files and specs. `before`: what the
  // composer held, for calling it off.
  const [editing, setEditing] = useState<{ id: string; attachments: Attachment[]; quotes: number[]; before: { text: string; specs: string[] } }>();
  // The unsent text and files are saved shortly after each change, when the pane goes away and when the page is
  // hidden; they come back when the pane is mounted again, also after a restart.
  const latest = useRef({ text: draft, files });
  latest.current = { text: draft, files };
  const restored = useRef(false);
  /** What was said and not written down when the draft was left: known once its text is back, which it goes after. */
  const [unwritten, setUnwritten] = useState<ArrayBuffer[]>();
  const persist = useStable(() => { if (draftKey && restored.current) void saveDraft(draftKey, latest.current); });
  useEffect(() => {
    let live = true;
    restored.current = false;
    setUnwritten(undefined);
    if (!draftKey) return;
    void loadDraft(draftKey).then((saved) => {
      if (!live) return;
      if (saved) { setDraft((current) => current || saved.text); setFiles((current) => current.length ? current : saved.files); }
      restored.current = true;
      setUnwritten(saved?.speech ?? []);
      // Back before it went out: this pane sends it now.
      if (isWaiting(sessionId)) speakUp();
    });
    const key = draftKey;
    return () => { live = false; if (restored.current) void saveDraft(key, latest.current); };
  }, [draftKey]);
  useEffect(() => {
    if (!restored.current) return;
    const timer = setTimeout(persist, 400);
    return () => clearTimeout(timer);
  }, [draft, files]);
  useEffect(() => {
    window.addEventListener("pagehide", persist);
    return () => window.removeEventListener("pagehide", persist);
  }, []);
  const picker = desktopHandlers()?.chooseWorkspace;
  const path = "/sessions/" + sessionId;
  const meta = view?.meta;
  useEffect(() => { if (!sessionId) setDraftCwd(initialDirectory ?? ""); }, [initialDirectory, sessionId]);
  const cwd = meta ? meta.cwd ?? "" : draftCwd;
  const folder = cwd.split("/").filter(Boolean).pop();
  const folderCharacters = [...(folder ?? "")];
  const folderLabel = folderCharacters.length > 24 ? folderCharacters.slice(0, 23).join("") + "…" : folder;
  const inflight = live;
  const busy = saving || choosing || Boolean(inflight);
  const runningRef = useRef(false);
  runningRef.current = Boolean(inflight);
  const stopRef = useRef(() => {});
  stopRef.current = () => { if (sessionId) void api("/sessions/" + sessionId + "/stop", "POST").catch(report); };
  const runtimes = useMemo(() => (status?.runtimes ?? emptyRuntimes)
    .map((runtime) => collaboration && runtime.sideOptions?.length ? { ...runtime, options: runtime.sideOptions } : runtime), [status?.runtimes, Boolean(collaboration)]);
  const sideDefault = runtimes.find(({ id, available }) => id !== collaboration?.parentRuntime && available) ?? runtimes[0];
  const runtimeId = meta?.runtimeId ?? runtimeOverride ?? (collaboration ? sideDefault?.id : (status?.runtimes.some(({ id }) => id === previous?.runtimeId) ? previous?.runtimeId : undefined) ?? status?.runtime?.id) ?? "";
  const runtime = runtimes.find(({ id }) => id === runtimeId);
  const choices = (meta?.configChoices ?? draftChoices)[runtimeId] ?? {};
  const messages = view?.messages ?? emptyMessages;
  const fresh = !messages.length && !inflight;
  const lastReply = messages.findLast(({ role }) => role === "assistant")?.id;
  const report = (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason));
  const sharing = sessionId ? meta?.parentSyncedSeq !== undefined : draftSharing;

  const modelsUnknown = visible && (!sessionId || !!meta) && runtime?.available && agents[runtime.id]?.asksForModels && !runtime.options.some(option => option.category === "model") ? runtime.id : undefined;
  useEffect(() => {
    if (modelsUnknown) void refreshStatus(modelsUnknown).catch(report);
  }, [modelsUnknown]);

  // ⌘F finds in whichever pane holds the focus (the main pane when nothing in the side panel is focused).
  useEffect(() => {
    const mine = () => {
      const root = pane.current;
      if (!root?.getClientRects().length || root.closest("[hidden]") || root.closest(".side-pane:not(.open)")) return false;
      const focused = document.activeElement?.closest(".side-tab-pane, .side-pane, .code-pane");
      return collaboration ? Boolean(focused && focused.contains(root)) : !focused;
    };
    const open = () => { if (mine()) setFinding((seed) => (seed ?? 0) + 1); };
    const key = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "f" && mine()) {
        event.preventDefault(); open();
      }
      // The model menu holds the reasoning effort too.
      if (event.metaKey && event.shiftKey && !event.altKey && ["i", "e"].includes(event.key.toLowerCase()) && mine() && !overlaid()) {
        event.preventDefault(); pane.current?.querySelector<HTMLButtonElement>(".model-pill")?.click();
      }
      // Esc stops the reply, unless it belongs to something else: a menu or dialog, a field, an input method.
      if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229 && runningRef.current && mine() && !overlaid()
        && !(event.target as Element).closest?.(".sidebar, .find-bar, .activity-panel")) {
        event.preventDefault(); stopRef.current();
      }
    };
    window.addEventListener("keydown", key);
    window.addEventListener("rymoux:find", open);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("rymoux:find", open); };
  }, [Boolean(collaboration)]);

  useEffect(() => {
    if (!incoming?.text.trim()) return;
    if (!sessionId && incoming.formulaSource) {
      setDraftSharing(false); setCodeSharing(false);
      const other = runtimes.find(item => item.available && item.id !== incoming.formulaSource);
      if (other) setRuntimeOverride(other.id);
      else setError(say("没有其他可用的 Agent，请先选择不同的模型再发送。"));
    }
    setFocusToken(value => value + 1);
  }, [incoming?.id]);

  useEffect(() => {
    if (!sessionId) return;
    let active = true;
    // In-flight state lives in a ref, numbered by the server's per-session event count (seq). The pane repaints at
    // most once a frame, and not at all while hidden.
    let frame = 0, latest = 0, catching = false;
    const paint = () => { frame = 0; if (visibleRef.current) setLive(liveRef.current); else dirty.current = true; };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(paint); };
    const now = () => { cancelAnimationFrame(frame); paint(); };
    const adopt = (inflight: Inflight | null | undefined) => {
      // A snapshot older than the newest event already applied would roll the reply back.
      if (inflight === undefined || (inflight && (inflight.seq ?? 0) < latest)) return;
      liveRef.current = inflight; latest = Math.max(latest, inflight?.seq ?? 0); now();
    };
    // A reload (after every reconnection of the event stream, e.g. when the window comes back from another app) keeps
    // the messages that did not change as the same objects, so the conversation is not rendered again from scratch.
    const load = () => void api<SessionView>(path).then((next) => {
      if (!active) return;
      setView((previous) => {
        if (!previous) return next;
        const known = new Map(previous.messages.map((message) => [message.id, message]));
        const messages = next.messages.map((message) => {
          const old = known.get(message.id);
          return old && JSON.stringify(old) === JSON.stringify(message) ? old : message;
        });
        const same = messages.length === previous.messages.length && messages.every((message, index) => message === previous.messages[index]);
        const meta = JSON.stringify(previous.meta) === JSON.stringify(next.meta) ? previous.meta : next.meta;
        return same && meta === previous.meta && String(previous.undone) === String(next.undone) ? previous : { ...next, meta, messages: same ? previous.messages : messages };
      });
      adopt(next.inflight);
    }).catch(report);
    const catchUp = () => {
      if (catching) return;
      catching = true;
      void api<{ inflight: Inflight | null }>(path + "/inflight").then(({ inflight }) => { if (active) adopt(inflight); })
        .catch(report).finally(() => { catching = false; });
    };
    liveRef.current = null; setLive(null);
    const unsubscribe = subscribe(sessionId, (message) => {
      const { event, seq } = message;
      if (event.type === "text" || event.type === "thought") {
        const current = liveRef.current;
        if (seq <= latest) return;
        if (!current || seq !== latest + 1) { catchUp(); return; }
        liveRef.current = event.type === "text" ? { ...current, seq, text: current.text + event.text } : { ...current, seq, thought: current.thought + event.text };
        latest = seq;
        schedule();
        return;
      }
      if (seq >= latest) { latest = seq; liveRef.current = message.inflight ?? null; now(); }
      if (event.type === "title") setView(view => view && { ...view, meta: { ...view.meta, title: event.title } });
      if (event.type === "turn_started" || event.type === "turn_ended") { load(); void refreshSessions().catch(report); }
      if (event.type === "turn_ended") refreshChanges();
      if (event.type === "turn_started" || event.type === "turn_ended" || event.type === "config") void refreshStatus().catch(report);
      if (event.type === "warning") setError(event.message);
    }, () => { load(); void refreshStatus().catch(report); });
    load();
    // Another part of the page changed this session's metadata (e.g. its worktree was removed): read it again.
    const reload = (event: Event) => { if ([sessionId, collaboration?.parentId].includes((event as CustomEvent<string>).detail)) load(); };
    window.addEventListener("rymoux:reload", reload);
    return () => { active = false; unsubscribe(); cancelAnimationFrame(frame); window.removeEventListener("rymoux:reload", reload); };
  }, [sessionId]);
  // A pane coming back into view catches up with everything that arrived while it was hidden.
  useEffect(() => {
    visibleRef.current = visible;
    if (visible && dirty.current) { dirty.current = false; setLive(liveRef.current); }
    if (visible && sessionId && meta) onProjectRoles?.(project.roles);
  }, [visible]);
  // Files changed on disk, for the header button; re-read on open and after every turn.
  const [changeCount, setChangeCount] = useState(0);
  const refreshChanges = useStable(() => {
    if (!sessionId || collaboration || !showChanges) return;
    void api<{ files: unknown[] }>(path + "/changes").then(({ files }) => setChangeCount(files.length)).catch(() => setChangeCount(0));
  });
  useEffect(() => { if (visible) refreshChanges(); }, [sessionId, visible]);
  const showTurnChanges = useStable((id: string) => showChanges?.(id));
  // First what it would touch, then the user's word; files changed again since stay as they are unless ticked.
  const undoTurn = useStable(async (message: string, redo: boolean) => {
    try {
      await codeColumn.flush();
      const { paths, later } = await api<{ paths: string[]; later: string[] }>(path + "/undo", "POST", { message, redo });
      let all = false;
      const names = (list: string[]) => <span className="undo-files">{list.slice(0, 12).join("\n")}{list.length > 12 && say("\n等 {count} 个文件", { count: list.length })}</span>;
      const clean = paths.filter((item) => !later.includes(item));
      if (!paths.length) { setError(redo ? say("这一轮的改动已经在文件里了") : say("这一轮的改动已经不在文件里了")); return; }
      if (!await askConfirm({ title: redo ? say("恢复这一轮的改动？") : say("撤回这一轮？"), confirm: redo ? say("恢复") : say("撤回"), message: <>
        {clean.length > 0 && <>{redo ? say("这些文件会回到撤回前的样子：") : say("这些文件会回到这一轮开始前的样子：")}{names(clean)}</>}
        {later.length > 0 && <>{sayWith("后来又改过的不动：{names}", { names: names(later) })}<label><input type="checkbox" onChange={(event) => { all = event.currentTarget.checked; }} />{" "}{say("也一起改，后来的改动会一并撤掉")}</label></>}</> })) return;
      if (!clean.length && !all) return;
      await api(path + "/undo", "POST", { message, redo, choice: all ? "all" : "untouched" });
      window.dispatchEvent(new CustomEvent("rymoux:reload", { detail: sessionId }));
      window.dispatchEvent(new Event("rymoux:files"));
      refreshChanges();
    } catch (reason) { report(reason); }
  });
  const showDelegated = useStable((ids: string[]) => showWorkers?.(ids));
  // A new conversation in a Git repository can start in its own worktree (a separate checkout on a new branch).
  const [repository, setRepository] = useState<string>();
  const [inWorktree, setInWorktree] = useState(false);
  useEffect(() => {
    if (sessionId || collaboration || !cwd) { setRepository(undefined); return; }
    let live = true;
    void api<{ root?: string }>("/repository?cwd=" + encodeURIComponent(cwd)).then(({ root }) => { if (live) setRepository(root); }).catch(() => undefined);
    return () => { live = false; };
  }, [sessionId, cwd, Boolean(collaboration)]);

  useEffect(() => {
    // A new conversation already offers its folder's own roles before the first message.
    if (sessionId ? !meta : !cwd) { setProject({ macros: emptyMacros, roles: emptyRoles }); onProjectRoles?.(emptyRoles); return; }
    let active = true;
    void api<{ roles: Role[]; macros: string; specs?: string[] }>(sessionId ? path + "/project" : "/project?cwd=" + encodeURIComponent(cwd)).then((data) => {
      if (!active) return;
      const macros: Record<string, string> = Object.create(null);
      if (data.macros) katex.renderToString(data.macros, { macros, globalGroup: true, trust: false, throwOnError: false });
      setProject({ roles: data.roles, macros: data.macros ? Object.freeze(macros) : emptyMacros, specs: data.specs ?? [] });
      onProjectRoles?.(data.roles);
    }).catch((reason) => { if (active) report(reason); });
    return () => { active = false; };
  }, [meta?.id, cwd, lastReply, memoryRevision]);
  useEffect(() => {
    const reload = (e: Event) => { if ((e as CustomEvent<string>).detail === cwd) setMemoryRevision(n => n + 1); };
    window.addEventListener("rymoux:memory", reload);
    return () => window.removeEventListener("rymoux:memory", reload);
  }, [cwd]);

  const speaks = Boolean(agents[runtimeId]?.dictates && runtime?.available);
  const sessionSpecs = meta ? meta.specs ?? [] : draftSpecs;
  const projectSpecs = project.specs ?? [];
  const scopeOf = (id: string): SpecScope => projectSpecs.includes(id) ? "project" : sessionSpecs.includes(id) ? "session" : onceSpecs.includes(id) ? "message" : "none";
  async function chooseSpec(id: string, scope: SpecScope) {
    const without = (list: string[]) => list.filter((item) => item !== id);
    try {
      if (projectSpecs.includes(id) || scope === "project") {
        const next = scope === "project" ? [...without(projectSpecs), id] : without(projectSpecs);
        await api("/projects", "PUT", { path: cwd, specs: next });
        setProject((current) => ({ ...current, specs: next }));
      }
      if (sessionSpecs.includes(id) || scope === "session") {
        const next = scope === "session" ? [...without(sessionSpecs), id] : without(sessionSpecs);
        if (sessionId) await patch({ specs: next }); else setDraftSpecs(next);
      }
      setOnceSpecs((current) => scope === "message" ? [...without(current), id] : without(current));
    } catch (reason) { report(reason); }
  }
  async function patch(fields: object) {
    const updated = await api<SessionMeta>(path, "PATCH", fields);
    setView((current) => current ? { ...current, meta: updated } : current);
    return updated;
  }
  function chooseModel(id: string, option?: { id: string; value: string }) {
    if (id !== runtimeId) setFreshNative(false);
    if (sessionId) void patch({ runtimeId: id, option }).catch(report);
    else {
      setRuntimeOverride(id);
      if (option) setDraftChoices((previous) => ({ ...previous, [id]: { ...previous[id], [option.id]: option.value } }));
    }
  }
  function chooseOption(id: string, value: string | boolean) {
    if (sessionId) void patch({ option: { id, value } }).catch(report);
    else setDraftChoices((previous) => ({ ...previous, [runtimeId]: { ...previous[runtimeId], [id]: value } }));
  }
  async function saveDirectory(directory: string) {
    setEditCwd(undefined);
    if (directory === cwd) return;
    if (sessionId) { if (!await confirmMove(sessionId, directory)) return; await patch({ cwd: directory }); await refreshSessions(); }
    else setDraftCwd(directory);
    uploaded.current.clear();
  }
  async function chooseDirectory() {
    if (!picker) {
      const directory = await askText({ title: say("工作目录"), label: say("绝对路径"), value: cwd, placeholder: "/Users/…/project", confirm: say("使用") });
      if (directory) await saveDirectory(directory).catch(report);
      return;
    }
    setChoosing(true);
    try {
      const destination = await picker.postMessage(cwd);
      if (typeof destination === "string") await saveDirectory(destination);
    } catch (reason) { report(reason); }
    finally { setChoosing(false); }
  }
  /** `during`: written while a reply was running, which breaks off for it. */
  async function send(during = false) {
    if (saving || choosing || (inflight && !during) || !runtimeId || (!draft.trim() && !files.length && !quotes.length && !editing?.attachments.length)) return;
    setSaving(true);
    setError("");
    try {
      await codeColumn.flush();
      if (!sessionId && !created.current) {
        created.current = await api<SessionMeta>("/sessions", "POST", { cwd, runtimeId, roleId: draftRole, choices, parentId: collaboration?.parentId });
        if (collaboration && !draftSharing) {
          created.current = await api<SessionMeta>("/sessions/" + created.current.id, "PATCH", { sharedParent: false });
        }
      }
      const id = sessionId ?? created.current!.id;
      const target = "/sessions/" + id;
      if (created.current && !sessionId) {
        const initial = created.current;
        if ((!collaboration && initial.cwd !== (cwd || undefined)) || initial.runtimeId !== runtimeId || initial.roleId !== draftRole) {
          created.current = await api<SessionMeta>(target, "PATCH", { cwd: collaboration ? undefined : cwd, runtimeId, roleId: draftRole });
        }
      }
      if (!sessionId && !collaboration && inWorktree && repository && !created.current?.worktree) {
        created.current = await api<SessionMeta>(target + "/worktree", "POST", {});
      }
      // Sending an edit replaces the message, unless another turn has come after it meanwhile.
      const replaces = !during && editing && editing.id === messages.findLast(({ role }) => role === "user")?.id ? editing.id : undefined;
      if (during) await api(target + "/cut", "POST");
      const attachments: Attachment[] = [...editing?.attachments ?? []];
      for (const file of files) {
        let attachment = uploaded.current.get(file);
        if (!attachment) {
          const body = new FormData();
          body.append("file", file);
          attachment = await api<Attachment>(target + "/attachments", "POST", body);
          uploaded.current.set(file, attachment);
        }
        attachments.push(attachment);
      }
      const text = [...quotes.map(quotedText), draft].filter(Boolean).join("\n\n");
      if (!sessionId && draftSpecs.length) created.current = await api<SessionMeta>(target, "PATCH", { specs: draftSpecs });
      await api(target + (replaces ? "/revise" : "/turns"), "POST", { ...(replaces && { messageId: replaces }), text, attachments, freshNative, ...(codeShown && codeSharing && { view: codeColumn.view(collaboration!.parentId, codeShown.files, codeShown.active) }), ...((replaces || onceSpecs.length) && { specs: onceSpecs }) });
      setEditing(undefined);
      setOnceSpecs([]);
      const last = Object.fromEntries((runtime?.options ?? []).filter((item) => ["model", "model_config", "thought_level", "mode"].includes(item.category ?? ""))
        .filter(({ id, category }) => category !== "mode" || choices[id] !== undefined)
        .map(({ id, currentValue }) => [id, choices[id] ?? currentValue]));
      if (!collaboration) writePreference("lastModel", JSON.stringify({ runtimeId, choices: last }));
      if (quotes.length) dropQuotes?.(quotes);
      setDraft(current => current === draft ? "" : current); setFiles([]); setFreshNative(false); uploaded.current.clear();
      // Sent: what was typed meanwhile stays, the rest of the saved draft goes (also if this pane is about to close).
      latest.current = { text: latest.current.text === draft ? "" : latest.current.text, files: [] };
      persist();
      if (!sessionId) onCreated(id);
      await refreshSessions();
    } catch (reason) { report(reason); }
    finally { setSaving(false); }
  }
  const sendDuring = useStable(() => send(true));
  const speakUp = () => { if (sessionId) cutIn(sessionId, sendDuring); };
  const held = useSyncExternalStore(watchWaiting, () => isWaiting(sessionId));
  const startEdit = useStable((messageId: string) => {
    const item = messages.find(({ id }) => id === messageId);
    if (!item || busy || editing?.id === messageId) return;
    const { quotes: old, text } = splitQuoted(item.content);
    setEditing({ id: messageId, attachments: item.attachments ?? [], quotes: requote?.(old) ?? [], before: { text: draft, specs: onceSpecs } });
    setDraft([text, draft].filter((part) => part.trim()).join("\n\n"));
    setOnceSpecs((current) => [...new Set([...item.specs ?? [], ...current])]);
    setFocusToken((value) => value + 1);
  });
  function cancelEdit() {
    if (!editing) return;
    dropQuotes?.(quotes.filter(({ id }) => editing.quotes.includes(id)));
    setDraft(editing.before.text); setOnceSpecs(editing.before.specs); setEditing(undefined);
  }
  async function retry(messageId: string) {
    if (busy) return false;
    setSaving(true);
    setError("");
    try {
      await codeColumn.flush();
      await api(path + "/revise", "POST", { messageId }); return true;
    }
    catch (reason) { report(reason); return false; }
    finally { setSaving(false); }
  }

  // A file opens in the code column when that can show it, else with its own app.
  const open = useStable<Parameters<OpenFile>, void>((name, how = {}) => {
    const root = cwd.replace(/\/+$/, ""), local = name && root && name.startsWith(root + "/") ? name.slice(root.length + 1) : name;
    if (local && openCode && !how.reveal && !how.system && !how.app && !opaqueFile.test(local)) return openCode(local, how.line);
    if (sessionId) void api(path + "/open", "POST", { path: name, reveal: how.reveal, app: how.app }).catch(report);
  });
  // Stable handlers and objects for the message list, so typing or a streaming turn never re-renders the history.
  const deleteMessage = useStable(async (messageId: string) => {
    if (!sessionId || busy || !await askConfirm({ title: say("删除这条消息？"), danger: true, confirm: say("删除消息"),
      message: say("仅删除 Rymoux 中的这条消息，后续对话和模型交接将使用剩余记录。其他消息、Agent 原始记录和已导出的文件仍保留。此操作无法撤销。") })) return;
    setSaving(true);
    try {
      await api(path + "/messages/" + messageId, "DELETE");
      deleted?.(messageId);
      window.dispatchEvent(new CustomEvent("rymoux:reload", { detail: sessionId }));
      await refreshSessions();
    } catch (reason) { report(reason); }
    finally { setSaving(false); }
  });
  const retryStable = useStable(retry);
  const pin = useStable((id: string) => void patch({ pin: id }).catch(report));
  const approve = useStable((requestId: string, optionId: string) => void api(path + "/permission", "POST", { requestId, optionId }).catch(report));
  const handOver = useStable((text: string, sourceId?: string) => transfer?.(text, sourceId));
  const askHere = useStable((text: string, sourceId?: string) => quoteHere?.(text, sourceId));
  const askNew = useStable((text: string, sourceId?: string) => newSide?.(text, sourceId));
  const formulaAction = useStable((action: "copy" | "quote" | "review", tex: string, source?: string, sourceId?: string) => {
    if (action === "copy") void navigator.clipboard.writeText(tex).catch(report);
    else if (action === "review") newSide?.(tex, sourceId, source ?? runtimeId);
    else quoteHere?.(tex, sourceId);
  });
  const transferAction = useMemo(() => transfer ? {
    label: collaboration ? say("回主窗") : say("问侧栏"), title: collaboration ? say("引用到主窗口的输入框") : say("引用到侧栏当前标签的输入框，用另一个模型问"), run: handOver, here: askHere,
    newTab: collaboration && newSide ? askNew : undefined,
  } : undefined, [Boolean(transfer), Boolean(collaboration), Boolean(newSide), language()]);
  const picking = useMemo(() => selecting ? { picked, set: setPicked } : undefined, [selecting, picked]);
  const rename = () => {
    if (!meta) return;
    void askText({ title: say("重命名会话"), value: meta.title }).then((title) => title ? patch({ title }).then(refreshSessions) : undefined).catch(report);
  };
  const remove = () => {
    if (!sessionId || !meta) return;
    void askConfirm({ title: say("删除「{title}」？", { title: titled(meta.title) }), message: say("会话记录会被永久删除，无法恢复。"), danger: true, confirm: say("删除") }).then(async (ok) => {
      if (!ok) return;
      await api(path, "DELETE");
      onSelect(); await refreshSessions();
    }).catch(report);
  };
  async function exportChat(format: string, ids?: string[]) {
    const query = "format=" + encodeURIComponent(format) + (ids?.length ? "&ids=" + encodeURIComponent(ids.join(",")) : "");
    const response = await fetch("/api" + path + "/export?" + query);
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? say("导出失败"));
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    const name = (meta?.title ?? "Rymoux").replace(/[\\/:*?"<>|\n\r]+/g, " ").trim().slice(0, 60) || "Rymoux";
    link.href = url;
    link.download = name + (ids?.length ? say("（{count} 条）", { count: ids.length }) : "") + "." + (format === "latex" ? "tex" : format);
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  const exportFormats = [["md", "Markdown"], ["html", "HTML"], ["pdf", "PDF"], ["latex", "LaTeX"], ["jsonl", "JSONL"]] as const;
  function startSelecting() { setPicked([]); setSelecting(true); }
  function stopSelecting() { setSelecting(false); setPicked([]); }

  const binding = meta?.bindings?.[runtimeId];
  const kind = collaboration ? "side" : "main";
  const roleValue = meta?.roleId ?? draftRole;
  const exportItems = sessionId && <><MenuSeparator /><MenuLabel>{say("导出整个对话")}</MenuLabel>
    <div className="menu-chips">{exportFormats.map(([format, label]) =>
      <button type="button" key={format} data-close="" onClick={() => void exportChat(format).catch(report)}>{label}</button>)}</div>
    <MenuItem icon="select" label={say("选择消息导出…")} disabled={!messages.length} onSelect={startSelecting} /></>;
  const title = (meta && titled(meta.title)) ?? (collaboration ? say("侧栏会话") : "");
  const titleMenu = sessionId && !collaboration && <Dropdown label={say("{value} 的操作", { value: (title || say("会话")) })} className="title-button" title={title}
    panelClass="title-menu" trigger={<><span>{title}</span><Icon name="chevron" size={13} /></>}>
    {() => <>
      {meta && <MenuItem icon="history" label={say("会话记忆…")} onSelect={() => setShowMemory(true)} />}
      <MenuItem icon="edit" label={say("重命名")} disabled={busy} onSelect={rename} />
      <MenuItem icon={meta?.pinned ? "unpin" : "pin"} label={meta?.pinned ? say("取消置顶") : say("置顶")} onSelect={() => void patch({ pinned: !meta?.pinned }).then(refreshSessions).catch(report)} />
      {cwd && <MenuItem icon="folder" label={say("在访达中打开目录")} onSelect={() => open()} />}
      {projects.length > 0 && <><MenuSeparator /><MenuLabel>{say("移到项目")}</MenuLabel>
        {projects.map((item) => <MenuItem key={item.path} icon="move" label={item.name} checked={item.path === cwd} disabled={busy}
          onSelect={() => void saveDirectory(item.path).catch(report)} />)}</>}
      {exportItems}
      <MenuSeparator /><MenuItem icon="trash" label={say("删除会话…")} danger disabled={busy} onSelect={remove} />
    </>}
  </Dropdown>;
  // Beside an aside there is only its conversation's record of them; what is done with one is in the menu of its tab.
  const historyMenu = collaboration && <Dropdown label={say("侧栏的历史会话")} title={say("侧栏的历史会话") + "（⌘Y）"} keyName="sideHistory" className="icon-button" panelClass="history-menu" placement="down-end" trigger={<Icon name="history" />}>
    {() => <>
      {collaboration.history.map((item) => <MenuItem key={item.id} label={titled(item.title)} checked={item.id === sessionId} onSelect={() => collaboration.open(item.id)} />)}
      {!collaboration.history.length && <p className="menu-hint">{say("这个会话还没有侧栏记录")}</p>}
      {collaboration.others.length > 0 && <><MenuSeparator /><OtherAsides {...collaboration} /></>}
    </>}
  </Dropdown>;
  const directory = editCwd !== undefined ? <input className="cwd-input" autoFocus aria-label={say("工作目录")} placeholder={say("工作目录（绝对路径）")} value={editCwd}
    onChange={(event) => setEditCwd(event.target.value)} onBlur={() => void saveDirectory(editCwd).catch(report)}
    onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); if (event.key === "Escape") setEditCwd(undefined); }} />
    : <button type="button" className="folder-chip" disabled={busy} aria-label={cwd ? say("工作目录：{cwd}", { cwd }) : say("设置工作目录")} title={cwd ? say("{cwd}\n点击更换", { cwd }) : say("设置工作目录")} onClick={() => void chooseDirectory()}>
      <Icon name="folder" size={14} /><span>{folderLabel ?? say("选择工作目录")}</span>
    </button>;
  const setMode = (id: string, value: string) => chooseOption(id, value);

  const acceptsFiles = (event: ReactDragEvent) => event.dataTransfer.types.includes("Files") && !busy;
  return <main ref={pane} className={"main" + (fresh ? " fresh" : "") + (collaboration ? " side-session" : "")} inert={covered || away}
    onDragEnter={(event) => { if (!acceptsFiles(event)) return; event.preventDefault(); dragDepth.current++; setDropping(true); }}
    onDragOver={(event) => { if (acceptsFiles(event)) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; } }}
    onDragLeave={() => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDropping(false); }}
    onDrop={(event) => {
      dragDepth.current = 0; setDropping(false);
      if (event.defaultPrevented || !event.dataTransfer.files.length || busy || selecting) return;
      event.preventDefault();
      setFiles((previous) => [...previous, ...Array.from(event.dataTransfer.files)]);
      setFocusToken((value) => value + 1);
    }}>
    {finding !== undefined && <FindBar scope={pane} seed={finding} close={() => setFinding(undefined)} />}
    {dropping && <div className="drop-zone" aria-hidden="true"><div><Icon name="paperclip" size={20} /><span>{say("松开以添加到消息")}</span></div></div>}
    <header className="pane-header">
      <div className="pane-lead">{leading}{collaboration ? collaboration.tabs : titleMenu}</div>
      <div className="pane-actions">
        {meta?.worktree && !meta.worktree.removed && <button type="button" className="branch-chip" title={say("独立工作树：{path}\n点击查看改动", { path: meta.worktree.path })}
          onClick={() => showChanges?.()}><Icon name="branch" size={13} /><span>{meta.worktree.branch}</span></button>}
        {changeCount > 0 && showChanges && <button type="button" className="changes-chip" title={say("查看文件改动")} onClick={() => showChanges()}>
          <Icon name="diff" size={14} /><span>{say("{changeCount} 个文件", { changeCount })}</span></button>}
        {!sessionId && repository && !collaboration && <button type="button" className={"worktree-toggle" + (inWorktree ? " on" : "")} aria-pressed={inWorktree}
          title={inWorktree ? say("在新分支的独立目录中工作，原目录不受影响。点击改回当前检出") : say("直接在当前检出中工作。点击改为新建独立工作树")}
          onClick={() => setInWorktree((value) => !value)}><Icon name="branch" size={13} /><span>{inWorktree ? say("独立工作树") : say("当前检出")}</span></button>}
        {historyMenu ?? directory}
        {collaboration && <SideWorkspace session={sessionId} report={report} openCode={openCode} />}
        {collaboration && <button type="button" className="icon-button" aria-label={say("隐藏协作侧栏")} title={say("隐藏侧栏（⌘.）")} onClick={collaboration.hide}><Icon name="side" /></button>}
        {trailing}
      </div>
    </header>
    <MessageList target={target} visible={visible} sessionId={sessionId} meta={meta} messages={messages} inflight={inflight} runtime={runtime} runtimes={runtimes} macros={project.macros}
      retry={retryStable} edit={requote ? startEdit : undefined} editing={editing?.id} deleteMessage={deleteMessage} disabled={busy} transfer={selecting ? undefined : transferAction} onFormula={formulaAction}
      showChanges={collaboration || !showChanges ? undefined : showTurnChanges} undo={undoTurn} undone={view?.undone}
      showWorkers={collaboration || !showWorkers ? undefined : showDelegated}
      picking={picking}
      open={open} pin={pin} approve={approve}
      welcome={fresh && !collaboration ? <div className="welcome">
        <h1>{greeting()}</h1>
        <p className="welcome-line">{folder ? sayWith("在 {folder} 里，今天写点什么？", { folder: <b title={cwd}>{folder}</b> }) : say("今天写点什么？先选一个工作目录，Agent 就能读写其中的文件。")}</p>
      </div> : undefined} />
    {selecting ? <footer className="composer-area"><div className="selection-bar" role="toolbar" aria-label={say("选择要导出的消息")}>
      <span className="selection-count"><Icon name="select" size={16} />{picked.length ? say("已选 {count} 条", { count: picked.length }) : say("点选要导出的消息，按住 Shift 可连选")}</span>
      <button type="button" className="pill" onClick={() => setPicked(picked.length === messages.length ? [] : messages.map(({ id }) => id))}>{picked.length === messages.length ? say("全不选") : say("全选")}</button>
      <span className="selection-spacer" />
      <button type="button" className="pill" onClick={stopSelecting}>{say("取消")}</button>
      <Dropdown label={say("导出所选消息")} className="button primary selection-export" panelClass="export-menu" placement="up-end" disabled={!picked.length}
        trigger={<>{say("导出")}<Icon name="chevron" size={13} /></>}>
        {() => <>{exportFormats.map(([format, label]) => <MenuItem key={format} label={label}
          onSelect={() => void exportChat(format, messages.filter(({ id }) => picked.includes(id)).map(({ id }) => id)).then(stopSelecting).catch(report)} />)}</>}
      </Dropdown>
    </div>{error && <ErrorNotice text={error} close={() => setError("")} />}</footer> :
    <Composer sessionId={sessionId} quoted={quotes.length > 0 || Boolean(editing?.attachments.length)} draft={draft} files={files} update={(value) => { callOff(sessionId); setDraft(value); }} attach={(next) => { if (!saving && !choosing) setFiles((previous) => [...previous, ...next]); }}
      speech={{ draft: draftKey, unwritten, polish: rulesOf(polish) ? polish : undefined, on: speaks, visible, report }}
      focusToken={focusToken} placeholder={fresh ? (collaboration ? say("问点什么…") : say("今天写点什么？")) : say("回复…")}
      leftControls={<>
        <ModeMenu runtime={runtime} choices={choices} kind={kind} disabled={busy} setOption={setMode} />
        <RoleMenu roles={roles} projectRoles={project.roles} value={roleValue} disabled={busy} manage={manageRoles}
          select={(id) => { if (sessionId) void patch({ roleId: id }).catch(report); else setDraftRole(id); }} />
        <SpecMenu specs={specLibrary} scopeOf={scopeOf} choose={(id, scope) => void chooseSpec(id, scope)} project={Boolean(cwd)} polish={speaks} disabled={busy} />
      </>}
      removeFile={(index) => setFiles((previous) => previous.filter((_, i) => i !== index))} submit={() => { if (inflight) speakUp(); else void send(); }}
      stop={stopRef.current} running={Boolean(inflight)} waiting={held} disabled={saving || choosing}
      context={collaboration && (sharing || codeShown) && <div className="shared-row">
        {codeShown && (codeSharing ? <div className="shared-context"><Icon name="code" size={13} /><span title={codeShown.files.join("\n")}>{codeShown.active ? say("共享代码：{file}", { file: fileName(codeShown.active) }) : say("共享代码界面@@状态")}</span><button type="button" aria-label={say("取消共享代码界面")} onClick={() => setCodeSharing(false)}><Icon name="close" size={13} /></button></div>
          : <button type="button" className="shared-context off" title={say("把代码界面里正在看的内容一起发给它")} onClick={() => setCodeSharing(true)}><Icon name="code" size={13} /><span>{say("共享代码界面")}</span></button>)}
        {sharing && <div className="shared-context"><Icon name="quote" size={13} /><span title={collaboration.parentTitle}>{say("共享：{parentTitle}", { parentTitle: collaboration.parentTitle })}</span><button type="button" disabled={busy} aria-label={say("取消共享上下文")}
        onClick={() => { if (sessionId) void patch({ sharedParent: false }).catch(report); else setDraftSharing(false); }}><Icon name="close" size={13} /></button></div>}
      </div>}
      notice={<>
        {editing && <div className="shared-context editing-message" role="status"><Icon name="edit" size={13} /><span>{say("正在修改上一条消息，发送后替换原来的")}</span><button type="button" onClick={cancelEdit}>{say("取消")}</button></div>}
        {editing && editing.attachments.length > 0 && <div className="attachments">{editing.attachments.map((file) => <div className="file" key={file.path}><Icon name="paperclip" inline /><span>{file.name}</span>
          <button type="button" aria-label={say("移除 {name}", { name: file.name })} onClick={() => setEditing({ ...editing, attachments: editing.attachments.filter((item) => item !== file) })}><Icon name="close" size={13} /></button></div>)}</div>}
        {held && <div className="shared-context editing-message" role="status"><Icon name="arrowUp" size={13} /><span>{say("正在运行的工具一结束就送到")}</span>
          <button type="button" onClick={() => void cutInNow(sessionId!)}>{say("立刻打断")}</button><button type="button" onClick={() => callOff(sessionId)}>{say("取消")}</button></div>}
        {quotes.length > 0 && dropQuotes && <QuoteBar quotes={quotes} drop={dropQuotes} />}
        {error && <ErrorNotice text={error} close={() => setError("")} />}
        {runtime && !runtime.available && <p role="status" className="notice">{say("{label} 暂不可用 · {reason}", { label: runtime.label, reason: inLanguage(runtime.reason ?? "") })}</p>}</>}>
      <ModelMenu runtimeId={runtimeId} runtimes={runtimes} choices={choices} disabled={busy}
        select={chooseModel} setOption={chooseOption} freshNative={freshNative}
        setFreshNative={binding && !binding.inFlight && (!cwd || binding.cwd === cwd) ? setFreshNative : undefined} />
    </Composer>}
    {/* Under a new conversation's composer: where it works, and the latest conversations there to pick up again. */}
    {fresh && !collaboration && !sessionId && <nav className="welcome-cards" aria-label={say("开始")}>
      <button type="button" className="welcome-card" onClick={() => void chooseDirectory()} title={cwd || say("选择工作目录")}>
        <Icon name="folder" size={15} /><span><small>{say("工作目录")}</small>{folder ?? say("选择文件夹…")}</span>
      </button>
      {(recent ?? []).filter((item) => !cwd || item.projectPath === cwd || item.cwd === cwd).slice(0, 3).map((item) =>
        <button type="button" key={item.id} className="welcome-card" onClick={() => onSelect(item.id)} title={titled(item.title)}>
          <Icon name="history" size={15} /><span><small>{say("继续 · {when}", { when: when(item.updatedAt) })}</small>{titled(item.title)}</span>
        </button>)}
    </nav>}
    {tabMenu && <ContextMenu {...tabMenu} close={() => setTabMenu(undefined)}>
      <MenuItem icon="edit" label={say("重命名")} disabled={busy} onSelect={rename} />
      <MenuItem icon="history" label={say("会话记忆…")} onSelect={() => setShowMemory(true)} />
      {exportItems}
    </ContextMenu>}
    {visible && showMemory && meta && <SessionMemory macros={project.macros} meta={meta} messages={messages} pin={pin} busy={busy} close={() => setShowMemory(false)} />}
  </main>;
}

/** Errors from tools (pandoc, agents) can be long; show the gist and keep the rest one click away. */
function ErrorNotice({ text, close }: { text: string; close: () => void }) {
  text = inLanguage(text);
  const firstLine = text.split("\n")[0];
  const short = firstLine.length > 140 ? firstLine.slice(0, 140) + "…" : firstLine;
  const long = text.length > short.length;
  return <div role="alert" className="notice error">
    <div className="notice-body"><span>{short}</span>
      {long && <details><summary>{say("详情")}</summary><pre>{text}</pre></details>}</div>
    <button type="button" aria-label={say("关闭错误")} onClick={close}><Icon name="close" size={14} /></button>
  </div>;
}
