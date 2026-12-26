import { Component, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, startTransition } from "react";
import appIcon from "../../desktop/macos/AppIcon.png";
import type { ProjectDisplay, Role, SessionSummary } from "../server/types.js";
import type { CardInput } from "../server/knowledge.js";
import { KnowledgePanel } from "./KnowledgePanel.js";
import { pageSystem } from "../system/page.js";
import { SpecLibrary } from "./Specs.js";
import { HistorySearch } from "./HistorySearch.js";
import { api, type SessionView, type Status } from "./api.js";
import { Icon } from "./Icon.js";
import { desktopHandlers } from "./desktop.js";
import { useStable } from "./hooks.js";
import { collectProjects, ProjectList, type SidebarActions, type SidebarProject } from "./ProjectList.js";
import { runtimeColor } from "./ModelPicker.js";
import { Commands, navigateList } from "./Commands.js";
import type { Command } from "../system/commands.js";
import { covered, neighbour, shortcutFor } from "./shortcuts.js";
import { RunMark, type RunState } from "./RunMark.js";
import { ChangesPanel } from "./Changes.js";
import { ActivityButton } from "./ActivityPanel.js";
import { watchActivity, type Activity } from "./stream.js";
import { readPreference, writePreference } from "./preferences.js";
import { RoleEditor } from "./RoleEditor.js";
import { SessionPane, type DraftQuote } from "./SessionPane.js";
import { unqueue } from "./queued.js";
import { conversationTabs, placeOf, keepPlace, forgetPlace, rememberSideDraft, type SideTab } from "./places.js";
import { dropDrafts, loadDrafts, saveDraft } from "./drafts.js";
import { MemoryPanel } from "./MemoryPanel.js";
import { SettingsPanel } from "./SettingsPanel.js";
import { NebulaView, nextNebula } from "./Nebula.js";
import type { Nebula } from "./nebulae/list.js";
import { askConfirm, askText, DialogHost } from "./ui.js";
import { changeCodeFolders, type CodeRef } from "./codeLink.js";
import type { Quoted } from "./quoted.js";
import { CodePane, type CodeQuote } from "./CodePane.js";
import { closeDoc, refreshDocs } from "./codeDocs.js";
import { inLanguage, say, titled } from "../i18n/index.js";
import { sayWith, useLanguage } from "./language.js";

// A failing preview or terminal must not unmount the conversation and its drafts.
class CodePaneBoundary extends Component<{ children: ReactNode; recover: () => void }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div role="alert" className="code-empty code-start">
      <p>{say("代码栏未能显示。可以返回文件列表，或继续对话。")}</p>
      <button type="button" className="button" onClick={() => {
        this.props.recover();
        this.setState({ failed: false });
      }}>{say("重新打开代码栏")}</button>
    </div>;
  }
}

type SideState = { parent: string; tabs: SideTab[]; active: number };
/** The code column of one main session. `parked`: put away because an agent changes files; it comes back afterwards. */
type CodeState = { files: string[]; active?: string; line?: { number: number; token: number }; open: boolean; parked?: boolean; revision: number; terminal?: boolean };
const noCode: CodeState = { files: [], open: false, revision: 0 };
const mainMinimum = 380;
const left = { min: 200, max: 420, initial: 260 };
const side = { min: 300, initial: 440 };
const code = { min: 400, initial: 620 };
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const stored = (name: string, fallback: number) => Number(readPreference(name)) || fallback;

export function App() {
  useLanguage();
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [selected, setSelected] = useState<string>();
  const [draftKey, setDraftKey] = useState(0);
  const [draftDirectory, setDraftDirectory] = useState("");
  const [projectSettings, setProjectSettings] = useState<Record<string, ProjectDisplay>>({});
  const [status, setStatus] = useState<Status>();
  const [roles, setRoles] = useState<Role[]>([]);
  const [projectRoles, setProjectRoles] = useState<Role[]>([]);
  const [knowledge, setKnowledge] = useState<{ card?: string }>();
  // The card just collected: a short note offers to look at it or take it back.
  const [collected, setCollected] = useState<{ id: string; hash: string }>();
  useEffect(() => {
    if (!collected) return;
    const timer = setTimeout(() => setCollected(undefined), 8000);
    return () => clearTimeout(timer);
  }, [collected]);
  // The spec library: from the sidebar or the composer's spec menu.
  const [specLibrary, setSpecLibrary] = useState(false);
  useEffect(() => {
    const show = () => setSpecLibrary(true);
    window.addEventListener("rymoux:spec-library", show);
    return () => window.removeEventListener("rymoux:spec-library", show);
  }, []);
  useEffect(() => {
    // 收藏 saves at once and stays out of the way; topic and tags can be added later in the collection.
    const collect = (e: Event) => void api<{ id: string; hash: string }>("/knowledge", "POST", (e as CustomEvent<CardInput>).detail)
      .then(setCollected).catch((reason) => setError(reason instanceof Error ? reason.message : String(reason)));
    const failure = (e: Event) => setError((e as CustomEvent<string>).detail);
    window.addEventListener("rymoux:collect", collect);
    window.addEventListener("rymoux:collect-error", failure);
    return () => {
      window.removeEventListener("rymoux:collect", collect);
      window.removeEventListener("rymoux:collect-error", failure);
    };
  }, []);
  const [memory, setMemory] = useState<SidebarProject>();
  const [commandsOpen, setCommandsOpen] = useState(false);
  const returnTo = useRef<HTMLElement | null>(null);
  const [panel, setPanel] = useState<"settings" | "runtimes" | "advanced" | "roles">();
  const [sidebar, setSidebar] = useState(() => readPreference("sidebar") !== "closed");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  // Side panel: one set of tabs per main session; each tab is its own side session (and its own agent process).
  const [sides, setSides] = useState<Record<string, SideState>>({});
  const tabKey = useRef(pageSystem.command ? Date.now() : 0);
  const [sideVisible, setSideVisible] = useState(false);
  const [sideHistory, setSideHistory] = useState<Record<string, SessionSummary[]>>({});
  const [leftWidth, setLeftWidth] = useState(() => clamp(stored("leftWidth", left.initial), left.min, left.max));
  const [sideWidth, setSideWidth] = useState(() => Math.max(side.min, stored("sideWidth2", side.initial)));
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
  const [resizing, setResizing] = useState<"left" | "code" | "side">();
  // Main conversations use their id. A side tab has a stable numeric key even before its first send.
  const [quotes, setQuotes] = useState<(DraftQuote & { target: string | number })[]>([]);
  const quoteId = useRef(0);
  function enqueue(target: string | number, text: string, sourceId?: string, formulaSource?: string, code?: CodeRef) {
    if (typeof target === "string") unqueue(target);
    else if (selected) unqueue(sides[selected]?.tabs.find(tab => tab.key === target)?.id);
    const quote = { id: ++quoteId.current, target, text, sourceId, formulaSource, code };
    setQuotes(current => [...current, quote]);
  }
  // Quoted passages waiting in a conversation's composer are part of its draft: kept with it across restarts. A side
  // tab that has not been sent yet (a numeric target) keeps them only while its tab exists.
  const quotesRestored = useRef(false);
  const savedTargets = useRef(new Set<string>());
  useEffect(() => {
    void dropDrafts((key) => key.startsWith("side:") && !rememberSideDraft(key)).then(() => loadDrafts()).then((drafts) => {
      const restoredQuotes = Object.entries(drafts ?? {}).flatMap(([target, draft]) => (draft.quotes ?? []).map((quote) => ({ ...quote, id: ++quoteId.current, target })));
      setQuotes((current) => [...restoredQuotes, ...current]);
      for (const { target } of restoredQuotes) savedTargets.current.add(target);
      quotesRestored.current = true;
    });
  }, []);
  useEffect(() => {
    if (!quotesRestored.current) return;
    const targets = new Set(quotes.flatMap(({ target }) => typeof target === "string" ? [target] : []));
    for (const target of new Set([...targets, ...savedTargets.current])) {
      void saveDraft(target, { quotes: quotes.filter((quote) => quote.target === target).map(({ text, sourceId, formulaSource, code }) => ({ text, sourceId, formulaSource, code })) });
    }
    savedTargets.current = targets;
  }, [quotes]);
  function quoteProps(target: string | number) {
    return {
      quotes: quotes.filter(q => q.target === target),
      dropQuotes: (items: DraftQuote[]) => setQuotes(current => current.filter(q => !items.includes(q))),
      quoteHere: (text: string, sourceId?: string) => enqueue(target, text, sourceId),
      requote: (list: Quoted[]) => {
        const back = list.map((quote) => ({ ...quote, id: ++quoteId.current, target }));
        setQuotes(current => [...back, ...current]);
        return back.map(({ id }) => id);
      },
      deleted: (id: string) => setQuotes(current => current.filter(q => q.sourceId !== id)),
    };
  }
  const app = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState<{ sessionId: string; messageId: string; query?: string }>();
  const navigation = useRef(0);
  const loadId = useRef(0);
  const changed = useRef(false);

  const report = (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason));

  // ---- background turns: what is running, waiting for a permission, or finished while the user looked elsewhere.
  const [activity, setActivity] = useState<Activity>({});
  const [activityOpen, setActivityOpen] = useState(false);
  const [unread, setUnread] = useState<string[]>(() => { try { return JSON.parse(readPreference("unread") ?? "[]"); } catch { return []; } });
  const seen = useRef(new Set<string>());
  const previousActivity = useRef<Activity>({});
  useEffect(() => { try { localStorage.setItem("rymoux.unread", JSON.stringify(unread)); } catch { /* storage unavailable: unread marks last for this window only */ } }, [unread]);
  useEffect(() => {
    let refresh: ReturnType<typeof setTimeout> | undefined;
    const stop = watchActivity((next, message) => {
      const finished = Object.entries(previousActivity.current).filter(([id]) => !next[id]);
      previousActivity.current = next;
      setActivity(next);
      if (message?.event.type === "title") {
        const { sessionId, event } = message;
        const rename = (list: SessionSummary[]) => list.map(item => item.id === sessionId ? { ...item, title: event.title } : item);
        const parent = next[sessionId]?.parentId;
        if (parent) setSideHistory(history => history[parent] ? { ...history, [parent]: rename(history[parent]) } : history);
        else setSessions(rename);
      }
      const fresh = finished.flatMap(([id, { parentId }]) => [id, parentId ?? ""]).filter((id) => id && !seen.current.has(id));
      if (fresh.length) setUnread((list) => [...new Set([...list, ...fresh])]);
      // A runtime's model list was read again (a new CLI version): the pickers show it now.
      if (message?.event.type === "models") void refreshStatus().catch(report);
      if (message?.event.type === "specs") window.dispatchEvent(new Event("rymoux:specs"));
      if (message?.event.type === "turn_started" || message?.event.type === "turn_ended") {
        clearTimeout(refresh);
        refresh = setTimeout(() => void refreshSessions().catch(report), 300);
      }
    });
    return () => { stop(); clearTimeout(refresh); };
  }, []);
  // Recently opened conversations stay mounted (hidden) so switching back is instant and nothing is recomputed.
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => { if (selected) setRecent((list) => [selected, ...list.filter((id) => id !== selected)].slice(0, 4)); }, [selected]);
  async function refreshSessions() {
    const id = ++loadId.current;
    const result = await api<SessionSummary[]>("/sessions");
    if (id === loadId.current) setSessions(result);
    return result;
  }
  // Every mounted conversation asks for the status after a reconnection: one request serves them all.
  const statusRequest = useRef<Promise<void>>(undefined);
  function refreshStatus(probe?: string) {
    if (probe) return loadStatus(probe);
    statusRequest.current ??= loadStatus().finally(() => { statusRequest.current = undefined; });
    return statusRequest.current;
  }
  async function loadStatus(probe?: string) {
    const next = await api<Status>(probe ? "/status?probe=" + encodeURIComponent(probe) : "/status");
    const deepseek = next.runtimes.find(({ id }) => id === "deepseek");
    if (deepseek && deepseek.reason === "请设置 DEEPSEEK_API_KEY" && await desktopHandlers()?.deepseekKey?.postMessage("status").catch(() => false)) {
      deepseek.available = true;
      delete deepseek.reason;
    }
    setStatus(next);
    if (next.firstRun) setPanel("runtimes");
  }
  async function refreshRoles() { setRoles(await api<Role[]>("/roles")); }
  async function updateProject(path: string, change: Partial<ProjectDisplay>) {
    setProjectSettings(await api<Record<string, ProjectDisplay>>("/projects", "PUT", { path, ...change }));
  }
  async function chooseFolder(current = "") {
    const picker = desktopHandlers()?.chooseWorkspace;
    return picker ? picker.postMessage(current) : askText({ title: say("选择文件夹"), label: say("文件夹（绝对路径）"), value: current, placeholder: "/Users/…/my-book", confirm: say("选择") });
  }
  async function newProject() {
    const directory = await chooseFolder();
    if (!directory) return;
    await updateProject(directory, { collapsed: false });
  }
  function select(id?: string) {
    navigation.current++; setTarget(undefined);
    changed.current = true;
    if (pageSystem.command && id && id !== selected) restoreWorkspace(id, drawer);
    else if (drawer) setSideVisible(false);
    setSelected(id);
    setPanel(undefined);
    if (!id) { setDraftDirectory(""); setDraftKey((value) => value + 1); }
  }
  function newInProject(path: string) {
    select();
    setDraftDirectory(path);
  }
  function showSidebar(open: boolean) { setKeepLeft(open); setSidebar(open); writePreference("sidebar", open ? "open" : "closed"); }

  // Behind each new conversation, another nebula. It fades once the first message is sent; going to a conversation that
  // was already there takes it away at once.
  const [loaded, setLoaded] = useState(false);
  const [sky, setSky] = useState(false);
  const [nebula, setNebula] = useState<{ item: Nebula; leaving?: boolean }>();
  useEffect(() => {
    if (selected || nebula?.leaving) { setSky(false); return; }
    if (!nebula) return;
    function viewSky(event: KeyboardEvent) {
      if (event.isComposing || covered()) return;
      const toggle = pageSystem.skyShortcut(event);
      if (!toggle && !sky) return;
      if (!toggle && event.key === "F11") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      if (toggle || event.key === "Escape") setSky(!sky);
      else if (sky && event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && event.key.toLowerCase() === "n") {
        setNebula({ item: nextNebula() });
      }
    }
    window.addEventListener("keydown", viewSky, true);
    return () => window.removeEventListener("keydown", viewSky, true);
  }, [nebula, selected, sky]);
  useEffect(() => {
    if (!sky) return;
    const previous = document.activeElement;
    if (previous instanceof HTMLElement) previous.blur();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true }); };
  }, [sky]);
  const begun = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (!selected) { if (loaded) setNebula({ item: nextNebula() }); }
    else setNebula((shown) => shown && selected === begun.current ? { ...shown, leaving: true } : undefined);
  }, [loaded, selected, draftKey]);

  // ---- layout: the main column keeps at least mainMinimum; the side panel shrinks first, then becomes a drawer.
  const sideState = selected ? sides[selected] : undefined;
  const sideOpen = Boolean(sideState && sideVisible);
  // Whatever is on screen counts as read.
  const activeSide = sideOpen ? sideState?.tabs.find(({ key }) => key === sideState.active)?.id : undefined;
  seen.current = new Set([selected, activeSide].filter((id): id is string => Boolean(id)));
  useEffect(() => { setUnread((list) => list.some((id) => seen.current.has(id)) ? list.filter((id) => !seen.current.has(id)) : list); }, [selected, activeSide]);
  const runState = (id?: string): RunState | undefined => {
    if (!id) return;
    const states = [activity[id]?.state, ...Object.values(activity).filter(({ parentId }) => parentId === id).map(({ state }) => state)];
    return states.includes("permission") ? "permission" : states.some(Boolean) ? "running" : unread.includes(id) ? "done" : undefined;
  };
  // ---- the code column, between the conversation and the side panel (or, by preference, a tab of the side panel).
  const [codes, setCodes] = useState<Record<string, CodeState>>({});
  const [codeLayout, setCodeLayout] = useState(() => readPreference("codeLayout") === "side" ? "side" : "column");
  useEffect(() => {
    const change = () => setCodeLayout(readPreference("codeLayout") === "side" ? "side" : "column");
    window.addEventListener("rymoux:code-layout", change);
    return () => window.removeEventListener("rymoux:code-layout", change);
  }, []);
  const [codeWidth, setCodeWidth] = useState(() => Math.max(code.min, stored("codeWidth", code.initial)));
  const codeState = (selected && codes[selected]) || noCode;
  function updateCode(id: string, change: (state: CodeState) => Partial<CodeState>) {
    setCodes((previous) => { const state = previous[id] ?? noCode; return { ...previous, [id]: { ...state, ...change(state) } }; });
  }
  const codeOpen = codeLayout === "column" && Boolean(selected) && codeState.open;
  // Closing plays the doors shut first; the column's room goes to the conversation when they have met.
  const [closing, setClosing] = useState<string>();
  const codeShown = codeOpen || (closing !== undefined && closing === selected && codeLayout === "column");
  const closeCode = (id: string, parked = false) => {
    if (codeOpen && id === selected && !matchMedia("(prefers-reduced-motion: reduce)").matches) setClosing(id);
    updateCode(id, () => ({ open: false, parked }));
  };
  // A narrow window has no room for the session list beside three columns: it steps aside unless the user asks for it.
  const [keepLeft, setKeepLeft] = useState(false);
  useEffect(() => { setKeepLeft(false); }, [codeOpen, selected]);
  // The conversation can step aside for the code. It comes back by itself when it is needed: an agent working, a
  // question waiting there, a message to it.
  const [mainFolded, setMainFolded] = useState(false);
  const full = codeOpen && mainFolded;
  const waiting = selected ? activity[selected]?.state === "permission" : false;
  useEffect(() => { setMainFolded(false); }, [selected, waiting]);
  const floor = full ? 0 : mainMinimum;
  const crowded = codeOpen && !keepLeft && windowWidth - leftWidth < floor + code.min + (sideOpen ? side.min : 0);
  const leftOpen = sidebar && !crowded;
  const leftTrack = leftOpen ? Math.min(leftWidth, Math.max(left.min, windowWidth - (full ? code.min : mainMinimum))) : 0;
  const codeRoom = windowWidth - leftTrack - floor;
  const codeTrack = codeShown ? clamp(codeWidth, Math.min(code.min, codeRoom), Math.max(code.min, codeRoom - (sideOpen && codeRoom - code.min >= side.min ? side.min : 0))) : 0;
  const sideRoom = full ? codeRoom - code.min : codeRoom - codeTrack;
  const drawer = sideOpen && sideRoom < side.min;
  const split = sideOpen && !drawer;
  const sideTrack = split ? clamp(sideWidth, side.min, sideRoom) : 0;
  const drawerWidth = Math.min(sideWidth, windowWidth - Math.max(40, leftTrack));

  useEffect(() => {
    const node = app.current;
    if (!node) return;
    // While the window is being resized the width is only a hint for the layout: update it at most once a frame, and
    // let React treat it as a transition so typing and clicks stay ahead of it.
    let frame = 0, width = 0;
    const observer = new ResizeObserver(([entry]) => {
      width = entry.contentRect.width;
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; startTransition(() => setWindowWidth(width)); });
    });
    observer.observe(node);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, []);
  function startResize(which: "left" | "code" | "side", event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    document.getSelection()?.removeAllRanges();
    document.body.classList.add("resizing");
    setResizing(which);
  }
  function moveResize(which: "left" | "code" | "side", event: ReactPointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId) || !app.current) return;
    const box = app.current.getBoundingClientRect();
    if (which === "left") setLeftWidth(clamp(event.clientX - box.left, left.min, Math.min(left.max, box.width - (full ? code.min : mainMinimum + codeTrack) - sideTrack)));
    else if (which === "code") setCodeWidth(clamp(box.right - sideTrack - event.clientX, code.min, Math.max(code.min, box.width - leftTrack - sideTrack - mainMinimum)));
    else setSideWidth(clamp(box.right - event.clientX, side.min, Math.max(side.min, box.width - leftTrack - (full ? code.min : codeTrack + mainMinimum))));
  }
  function endResize(which: "left" | "code" | "side") {
    document.body.classList.remove("resizing");
    setResizing(undefined);
    if (which === "left") writePreference("leftWidth", String(Math.round(leftWidth)));
    else if (which === "code") writePreference("codeWidth", String(Math.round(codeWidth)));
    else writePreference("sideWidth2", String(Math.round(sideWidth)));
  }
  const handle = (which: "left" | "code" | "side", reset: () => void) => <div className={"resize-handle " + which} role="separator" aria-orientation="vertical"
    style={which === "left" ? { left: leftTrack - 5 } : { right: (which === "code" ? codeTrack : 0) + sideTrack - 5 }}
    aria-label={which === "left" ? say("调整左侧边栏宽度") : which === "code" ? say("调整代码栏宽度") : say("调整右侧栏宽度")} title={say("拖动调整宽度，双击恢复")}
    onPointerDown={(event) => startResize(which, event)} onPointerMove={(event) => moveResize(which, event)}
    onLostPointerCapture={() => endResize(which)} onDoubleClick={reset} />;

  // ---- side panel
  const hideSide = () => setSideVisible(false);
  async function refreshSide(parent: string) {
    const history = await api<SessionSummary[]>("/sessions?parent=" + encodeURIComponent(parent));
    setSideHistory((previous) => ({ ...previous, [parent]: history }));
    return history;
  }
  function updateSide(parent: string, change: (state: SideState) => SideState) {
    setSides((previous) => previous[parent] ? { ...previous, [parent]: change(previous[parent]) } : previous);
  }
  async function openSide(text?: string, sourceId?: string, ref?: CodeRef) {
    if (!selected) return;
    let key = sideState?.active;
    if (!sideState) {
      key = ++tabKey.current;
      const tab = key;
      setSides(previous => ({ ...previous, [selected]: { parent: selected, tabs: [{ key: tab }], active: tab } }));
      const history = await refreshSide(selected);
      // Keep a draft created while history was loading. Never default to a delegated worker.
      const id = history.find(s => !s.worker)?.id;
      if (id) updateSide(selected, state => ({ ...state, tabs: state.tabs.map(t => t.key === tab && !t.id ? { ...t, id } : t) }));
    } else if (text && sideState.tabs.find(tab => tab.key === key && (tab.changes || tab.code))) {
      // From the changes view or the code tab: the question goes to the conversation beside it, or a new one.
      const beside = sideState.tabs.findLast(tab => !tab.changes && !tab.code);
      const fresh = beside?.key ?? ++tabKey.current;
      updateSide(selected, state => ({ ...state, tabs: beside ? state.tabs : [...state.tabs, { key: fresh }], active: fresh }));
      key = fresh;
    }
    setSideVisible(true);
    if (text && key !== undefined) enqueue(key, text, sourceId, undefined, ref);
  }
  // "新标签" opens one new side tab; further quotes join it until it is sent. Formula checks (independent, without
  // sharing) always get a tab of their own.
  const quotedTab = useRef<number>(undefined);
  function openQuotedTab(text: string, sourceId?: string, formulaSource?: string, ref?: CodeRef) {
    if (!selected) return;
    const reuse = !formulaSource && sideState?.tabs.find((tab) => tab.key === quotedTab.current && !tab.id && !tab.changes && !tab.code);
    if (reuse) {
      updateSide(selected, (state) => ({ ...state, active: reuse.key }));
      setSideVisible(true);
      enqueue(reuse.key, text, sourceId, undefined, ref);
      return;
    }
    const key = ++tabKey.current;
    if (!formulaSource) quotedTab.current = key;
    if (!sideState) void refreshSide(selected).catch(report);
    setSides(previous => ({ ...previous, [selected]: { parent: selected, tabs: [...previous[selected]?.tabs ?? [], { key }], active: key } }));
    setSideVisible(true);
    enqueue(key, text, sourceId, formulaSource, ref);
  }
  async function openChanges(message?: string) {
    if (!selected) return;
    const state = sides[selected];
    const existing = state?.tabs.find((tab) => tab.changes && tab.changes.message === message);
    if (existing) updateSide(selected, (current) => ({ ...current, active: existing.key }));
    else {
      const key = ++tabKey.current;
      const tab: SideTab = { key, changes: { message } };
      if (!state) { await refreshSide(selected); setSides((previous) => ({ ...previous, [selected]: { parent: selected, tabs: [tab], active: key } })); }
      else updateSide(selected, (current) => ({ ...current, tabs: [...current.tabs, tab], active: key }));
    }
    setSideVisible(true);
  }
  const lineToken = useRef(0);
  /** Opens the code column, at a file and a line when given. */
  function openCode(path?: string, line?: number) {
    if (!selected) return;
    openInCode(selected, path, line);
  }
  function openInCode(session: string, path?: string, line?: number) {
    updateCode(session, (state) => ({ open: true, parked: false, ...(path && { files: state.files.includes(path) ? state.files : [...state.files, path], active: path }),
      line: line ? { number: line, token: ++lineToken.current } : undefined }));
    if (codeLayout !== "side") return;
    const existing = sides[session]?.tabs.find((tab) => tab.code), key = existing?.key ?? ++tabKey.current;
    if (!sides[session]) void refreshSide(session).catch(report);
    setSides((previous) => { const tabs = previous[session]?.tabs ?? []; return { ...previous, [session]: { parent: session, tabs: existing ? tabs : [...tabs, { key, code: true }], active: key } }; });
    setSideVisible(true);
  }
  const showUnsaved = useStable((event: Event) => {
    const { session, path, message } = (event as CustomEvent<{ session: string; path: string; message: string }>).detail;
    select(session);
    setMainFolded(false);
    openInCode(session, path);
    setError(message);
  });
  async function closeCodeFile(path: string) {
    if (!selected) return;
    const id = selected;
    if (!await closeDoc(id, path)) { updateCode(id, () => ({ active: path })); return; }
    updateCode(id, (state) => {
      const at = state.files.indexOf(path), files = state.files.filter((item) => item !== path);
      return { files, line: undefined, active: state.active === path ? files[Math.max(0, at - 1)] : state.active };
    });
  }
  // An agent of this conversation (its own, a side one, a worker) that starts changing files gets the room; afterwards
  // the column comes back at the first change. Files that only a command rewrote are read again when the turn ends.
  const related = (id: string, entry?: Activity[string]) => id === selected || entry?.parentId === selected;
  const editing = Object.entries(activity).some(([id, entry]) => entry.editing && related(id, entry));
  const wasEditing = useRef({ session: selected, editing });
  useEffect(() => {
    const before = wasEditing.current;
    wasEditing.current = { session: selected, editing };
    if (!selected) return;
    const switched = before.session !== selected;
    if (editing) { if (!switched && !before.editing && codeOpen) { setMainFolded(false); closeCode(selected, true); } }
    // Also when the work ended while another conversation was on screen.
    else if (codeState.parked || (!switched && before.editing)) void reread(selected, true).catch(report);
  }, [editing, selected]);
  async function reread(id: string, back: boolean) {
    const change = codes[id]?.files.length ? await refreshDocs(id) : undefined;
    updateCode(id, (state) => ({ revision: state.revision + 1, ...(back && state.parked && { open: true, parked: false }),
      ...(change && back && { active: change.path, line: { number: change.line, token: ++lineToken.current } }) }));
  }
  const rereadRef = useRef(reread);
  rereadRef.current = reread;
  useEffect(() => watchActivity((next, message) => {
    // A turn that changed files is followed up when `editing` ends, above.
    if (message?.event.type !== "turn_ended" || !selected || wasEditing.current.editing) return;
    const parent = next[message.sessionId]?.parentId ?? previousActivity.current[message.sessionId]?.parentId;
    if (message.sessionId === selected || parent === selected || sides[selected]?.tabs.some(({ id }) => id === message.sessionId)) void rereadRef.current(selected, false).catch(report);
  }), [selected, sides]);
  // Another program may have changed the files while the window was in the background; or a turn was taken back.
  useEffect(() => {
    const back = () => { if (selected && codes[selected]) void rereadRef.current(selected, false).catch(report); };
    window.addEventListener("focus", back);
    window.addEventListener("rymoux:files", back);
    return () => { window.removeEventListener("focus", back); window.removeEventListener("rymoux:files", back); };
  }, [selected, codes]);
  const codeQuote: CodeQuote = {
    here: (text, ref) => { if (selected) { setMainFolded(false); enqueue(selected, text, undefined, undefined, ref); } },
    side: (text, ref) => void openSide(text, undefined, ref).catch(report),
    newTab: (text, ref) => openQuotedTab(text, undefined, undefined, ref),
  };
  const setTerminal = (id: string, on: boolean) => updateCode(id, () => ({ terminal: on }));
  /** The code on screen, for the side conversations beside it: in its column, or in a tab of theirs. */
  const codeOnScreen = codeOpen || (codeLayout === "side" && sideState?.tabs.some((tab) => tab.code)) ? { files: codeState.files, active: codeState.active } : undefined;
  const codeFolder = sessions.find(({ id }) => id === selected)?.cwd;
  const codePane = (tabs?: ReactNode, close?: () => void) => selected && <CodePaneBoundary key={pageSystem.command ? selected + ":" + codeFolder : selected}
    recover={() => updateCode(selected, state => state.terminal ? { terminal: false } : { active: undefined, line: undefined })}>
    <CodePane session={selected} cwd={codeFolder} files={codeState.files} active={codeState.active} line={codeState.line} locked={editing} revision={codeState.revision}
      pending={pendingCode} done={() => setPendingCode(undefined)} blank={() => updateCode(selected, () => ({active: undefined, line: undefined}))}
      quote={codeQuote} select={(path) => openCode(path)} closeFile={(path) => void closeCodeFile(path).catch(report)} close={close ?? (() => closeCode(selected))} tabs={tabs}
      terminal={Boolean(codeState.terminal)} setTerminal={(on) => setTerminal(selected, on)} folded={full} fold={tabs ? undefined : () => setMainFolded(!mainFolded)} leading={full && !leftOpen ? sidebarButton : undefined}
      drop={(paths) => void api<string[]>("/sessions/" + selected + "/dropped", "POST", { paths }).then((names) => { if (names.length) for (const name of names) openCode(name); else setError(say("只能打开文件，不能打开文件夹")); }).catch(report)}
      ask={(text) => { setMainFolded(false); void api("/sessions/" + selected + "/turns", "POST", { text }).catch(report); }} report={report}
      system={(path, how) => void api("/sessions/" + selected + "/open", "POST", { path, reveal: how?.reveal, app: how?.app }).catch(report)} />
  </CodePaneBoundary>;
  function newTab() {
    if (!selected) return;
    const key = ++tabKey.current;
    if (!sideState) void refreshSide(selected).catch(report);
    setSides(previous => ({ ...previous, [selected]: { parent: selected, tabs: [...previous[selected]?.tabs ?? [], { key }], active: key } }));
    setSideVisible(true);
  }
  function openInTab(id?: string) {
    if (!sideState) return;
    const existing = sideState.tabs.find((tab) => tab.id === id);
    if (existing) { updateSide(sideState.parent, (state) => ({ ...state, active: existing.key })); return; }
    const key = ++tabKey.current;
    updateSide(sideState.parent, (state) => ({ ...state, tabs: [...state.tabs, { key, id }], active: key }));
  }
  async function closeTab(key: number) {
    if (!sideState) return;
    const parent = sideState.parent;
    const tab = sideState.tabs.find((item) => item.key === key);
    if (tab?.id) await api("/sessions/" + tab.id + "/close-side", "POST", {});
    setQuotes(current => current.filter(q => q.target !== key));
    const rest = sideState.tabs.filter((item) => item.key !== key);
    if (!rest.length) {
      const fresh = ++tabKey.current;
      updateSide(parent, (state) => ({ ...state, tabs: [{ key: fresh }], active: fresh }));
      setSideVisible(false);
    } else {
      const index = sideState.tabs.findIndex((item) => item.key === key);
      updateSide(parent, (state) => ({ ...state, tabs: rest, active: state.active === key ? rest[Math.max(0, index - 1)].key : state.active }));
    }
    await refreshSide(parent);
  }

  // Load only the selected conversation. Keep a saved side layout until its tabs have been checked
  // against this parent's history. Never reopen terminals or execute a command on startup.
  const loadingTabs = useRef(new Set<string>());
  function restoreWorkspace(id: string, narrow: boolean) {
    const place = placeOf(id);
    if (!codes[id] && place.code) updateCode(id, () => place.code!);
    setSideVisible(!narrow && Boolean(place.side?.open));
    const saved = place.side;
    if (!saved || sides[id] || loadingTabs.current.has(id)) return;
    loadingTabs.current.add(id);
    void refreshSide(id).then(history => {
      const tabs = saved.tabs.filter(t => !t.id || history.some(s => s.id === t.id));
      const active = tabs.find(t => t.key === saved.active) ?? tabs[0];
      if (active) setSides(previous => previous[id] ? previous : { ...previous, [id]: { parent: id, tabs, active: active.key } });
      else keepPlace(id, { side: undefined });
    }).catch(report).finally(() => loadingTabs.current.delete(id));
  }
  useEffect(() => {
    void refreshSessions().then(result => {
      if (changed.current) { setLoaded(true); return; }
      const raw = pageSystem.command && readPreference("lastWorkspace");
      const last: { id?: string; files?: string[]; active?: string; code: boolean; side?: SideState } | null = raw ? JSON.parse(raw) : null;
      const id = last && (!last.id || result.some(item => item.id === last.id)) ? last.id : result.find(item => !item.empty)?.id;
      if (pageSystem.command && id) {
        if (last?.id === id && last.files && !placeOf(id).code) keepPlace(id, {
          code: { files: last.files, active: last.active, open: last.code },
          side: last.side && { tabs: last.side.tabs, active: last.side.active, open: true },
        });
        restoreWorkspace(id, false);
      }
      setSelected(id);
      setLoaded(true);
    }).catch(error => { setLoaded(true); report(error); });
    void refreshStatus().catch(report);
    void refreshRoles().catch(report);
    void api<Record<string, ProjectDisplay>>("/projects").then(setProjectSettings).catch(report);
  }, []);
  useEffect(() => {
    if (!loaded || !pageSystem.command) return;
    // Persist identifiers and layout only. Never reopen a terminal or run a command on startup.
    const files = codeState.files.filter(path => !/^(?:[A-Za-z]:|[\\/])/.test(path));
    const active = codeState.active && files.includes(codeState.active) ? codeState.active : undefined;
    localStorage.setItem("rymoux.lastWorkspace", JSON.stringify({ id: selected }));
    if (selected) keepPlace(selected, {
      code: { files, active, open: codeOpen || !!codeState.parked },
      ...(sideState && { side: { tabs: sideState.tabs, active: sideState.active, open: sideOpen } }),
    });
  }, [loaded, selected, codeOpen, codeState.parked, codeState.files, codeState.active, sideOpen, sideState]);
  /** A delegation line under a reply opens the activity panel; its rows open the workers in the side panel. */
  function showWorkers() { setActivityOpen(true); }
  function showSideResult(parent: string, id: string) {
    select(parent);
    const key = ++tabKey.current;
    setSides(previous => {
      const tabs = previous[parent]?.tabs ?? [];
      const found = tabs.find(tab => tab.id === id);
      return { ...previous, [parent]: { parent, tabs: found ? tabs : [...tabs, { key, id }], active: found?.key ?? key } };
    });
    setSideVisible(true);
    void refreshSide(parent).catch(report);
  }
  useEffect(() => {
    const start = () => select();
    const notice = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      void api<{ meta: SessionSummary }>("/sessions/" + encodeURIComponent(id)).then(({ meta }) => {
        if (meta.parentId) showSideResult(meta.parentId, id);
        else { select(id); setSideVisible(false); }
      }).catch(report);
    };
    const settings = () => setPanel("settings");
    const contact = () => setPanel("advanced");
    const toggle = () => showSidebar(!sidebar);
    window.addEventListener("rymoux:new-conversation", start);
    window.addEventListener("rymoux:notice", notice);
    window.addEventListener("rymoux:settings", settings);
    window.addEventListener("rymoux:contact", contact);
    window.addEventListener("rymoux:sidebar", toggle);
    return () => {
      window.removeEventListener("rymoux:new-conversation", start);
      window.removeEventListener("rymoux:notice", notice);
      window.removeEventListener("rymoux:settings", settings);
      window.removeEventListener("rymoux:contact", contact);
      window.removeEventListener("rymoux:sidebar", toggle);
    };
  }, [sidebar]);
  async function locate(sessionId: string, messageId?: string, query?: string) {
    const ticket = ++navigation.current;
    try {
      const { meta, messages } = await api<SessionView>("/sessions/" + encodeURIComponent(sessionId));
      if (ticket !== navigation.current) return;
      if (messageId && !messages.some(m => m.id === messageId)) throw new Error(say("原消息已移除"));
      setKnowledge(undefined);
      if (meta.parentId) showSideResult(meta.parentId, sessionId);
      else { select(sessionId); setSideVisible(false); }
      if (messageId) setTarget({ sessionId, messageId, query });
    } catch (e) { if (ticket === navigation.current) report(e); }
  }
  useEffect(() => {
    const host = window as Window & { rymouxSource?: [string, string] };
    const open = () => {
      const ids = host.rymouxSource;
      delete host.rymouxSource;
      if (ids) void locate(...ids);
    };
    open();
    window.addEventListener("rymoux:source", open);
    return () => window.removeEventListener("rymoux:source", open);
  }, []);
  useEffect(() => {
    if (!status?.locked && !status?.sideLocked) return;
    const watch = setInterval(() => void refreshStatus().catch(report), 1200);
    return () => clearInterval(watch);
  }, [status?.locked, status?.sideLocked]);
  useEffect(() => {
    // A file dropped outside a conversation pane must not make the web view open it.
    const guard = (event: DragEvent) => { if (event.dataTransfer?.types.includes("Files")) event.preventDefault(); };
    window.addEventListener("dragover", guard);
    window.addEventListener("drop", guard);
    return () => { window.removeEventListener("dragover", guard); window.removeEventListener("drop", guard); };
  }, []);
  function dismissCommands() {
    setCommandsOpen(false);
    returnTo.current?.focus({ preventScroll: true });
  }
  function execute(action: Command) {
    const root = app.current!;
    const focused = document.activeElement;
    const inSide = !!focused?.closest(".side-pane"), inCode = !!focused?.closest(".code-pane-body");
    const sideTab = sideState?.tabs.find(t => t.key === sideState.active);
    const visibleCode = codeOpen || !!(sideOpen && sideTab?.code);
    const codeRoot = root.querySelector<HTMLElement>(".code-pane .code-pane-body,.side-pane.open .side-tab-pane:not([hidden]) .code-pane-body");
    const conversation = inSide && !inCode ? ".side-pane.open .side-tab-pane:not([hidden]) .side-session" : ".main:not(.side-session)";
    const current = [...root.querySelectorAll<HTMLElement>(conversation)].find(el => el.offsetWidth);
    const jump = (selector: string) => requestAnimationFrame(() => {
      const element = [...root.querySelectorAll<HTMLElement>(selector)].find(el => el.offsetWidth);
      element?.focus({ preventScroll: true });
      element?.scrollIntoView({ block: "nearest" });
    });
    const switchAside = () => { if (sideOpen) hideSide(); else void openSide().catch(report); };
    switch (action) {
      case "palette":
        returnTo.current = focused as HTMLElement;
        setCommandsOpen(true); break;
      case "new": select(); break;
      case "settings": returnTo.current = focused as HTMLElement; setPanel("settings"); break;
      case "find": window.dispatchEvent(new Event("rymoux:find")); break;
      case "focusList": showSidebar(true); jump(".sidebar .session.selected .nav-main,.sidebar:not(:has(.selected.session)) .new-chat"); break;
      case "focusMain": setMainFolded(false); if (drawer) hideSide(); jump(".main:not(.side-session) .composer textarea"); break;
      case "focusSide": case "history": {
        if (!selected) return;
        const enter = () => requestAnimationFrame(() => {
          const pane = root.querySelector(".side-pane.open .side-tab-pane:not([hidden])");
          if (action === "history") pane?.querySelector<HTMLButtonElement>(".side-history")?.click();
          else (pane?.querySelector("textarea") ?? pane?.querySelector<HTMLElement>(".side-tab.active"))?.focus();
        });
        if (action === "history" && (sideTab?.code || sideTab?.changes)) {
          const chat = sideState?.tabs.find(t => !t.changes && !t.code);
          if (chat) updateSide(selected, s => ({ ...s, active: chat.key })); else newTab();
          setSideVisible(true); enter();
        } else void openSide().then(enter).catch(report);
        break;
      }
      case "focusCode": case "tree": case "blank": {
        if (!selected) return;
        if (!visibleCode) openCode(codeState.active);
        const operate = (pane: HTMLElement) => {
          if (action === "focusCode") (pane.querySelector<HTMLElement>(".cm-content") ?? pane.querySelector<HTMLElement>(".tree-row,.code-tabs button"))?.focus();
          else if (action === "blank" || visibleCode || !pane.querySelector(".code-tree")) pane.querySelector<HTMLButtonElement>(action === "tree" ? ".tree-toggle" : ".code-new")?.click();
        };
        if (codeRoot) operate(codeRoot);
        else setPendingCode(action);
        break;
      }
      case "run": case "preview": codeRoot?.querySelector<HTMLButtonElement>(action === "run" ? ".file-run" : ".file-preview")?.click(); break;
      case "closeSide": case "closeCode": case "close":
        if (sideState && sideOpen && (action === "closeSide" || (action === "close" && inSide && !inCode && !sideTab?.code))) {
          void closeTab(sideState.active).catch(report);
        } else if (visibleCode && action !== "closeSide") {
          if (!codeState.active && codeState.files.length) openCode(codeState.files.at(-1));
          else if (codeState.active) void closeCodeFile(codeState.active).catch(report);
          else if (codeOpen && selected) closeCode(selected); else hideSide();
        } else if (action === "close" && sideOpen && sideState) void closeTab(sideState.active).catch(report);
        break;
      case "nextTab": case "prevTab": {
        const delta = action === "nextTab" ? 1 : -1;
        if (inSide && !inCode && !sideTab?.code && sideState && selected) {
          const { tabs, active } = sideState;
          const key = tabs[(tabs.findIndex(t => t.key === active) + delta + tabs.length) % tabs.length].key;
          updateSide(selected, state => ({ ...state, active: key }));
          jump(".side-pane.open .side-tab-pane:not([hidden]) .side-tab.active");
        } else if (visibleCode && codeState.files.length) {
          const { files, active } = codeState;
          openCode(files[(files.indexOf(active ?? "") + delta + files.length) % files.length]);
        }
        break;
      }
      case "compose": current?.querySelector("textarea")?.focus(); break;
      case "attach": case "model": current?.querySelector<HTMLButtonElement>(action === "attach" ? ".attach" : ".model-pill")?.click(); break;
      case "up": case "down": {
        const scroller = current?.querySelector(".scroller");
        if (!scroller) return;
        const top = scroller.getBoundingClientRect().top + 12;
        const items = [...scroller.querySelectorAll<HTMLElement>("article[data-message]")];
        const item = action === "up" ? items.findLast(el => el.getBoundingClientRect().top < top - 3) : items.find(el => el.getBoundingClientRect().top > top + 3);
        if (item) scroller.scrollBy({ top: item.getBoundingClientRect().top - top });
        else scroller.scrollTop = action === "up" ? 0 : scroller.scrollHeight;
        break;
      }
      case "sky":
        if (selected) select();
        setSky(true);
        break;
      case "search": showSidebar(true); requestAnimationFrame(() => search.current?.focus()); break;
      case "sidebar": showSidebar(!leftOpen); break;
      case "side": switchAside(); break;
      case "code": if (selected) { if (codeOpen) closeCode(selected); else if (visibleCode) hideSide(); else openCode(codeState.active); } break;
      case "main": if (codeOpen) setMainFolded(!mainFolded); break;
      case "terminal": if (selected) { setTerminal(selected, !(visibleCode && codeState.terminal)); if (!visibleCode) openCode(codeState.active); } break;
      case "sideChat": newTab(); break;
      case "changes":
        if (sideOpen && sideTab?.changes) hideSide();
        else if (sessions.find(item => item.id === selected)?.projectPath) void openChanges().catch(report);
        break;
      case "next": case "previous": {
        const id = neighbour(action === "next" ? 1 : -1, selected, sessions, collectProjects(sessions, projectSettings));
        if (id && id !== selected) select(id);
      }
    }
  }
  const [pendingCode, setPendingCode] = useState<"focusCode" | "tree" | "blank">();
  useEffect(() => {
    if (!pageSystem.command) return;
    function changed(event: Event) {
      const ids = (event as CustomEvent<string[]>).detail;
      for (const id of ids) {
        const side = conversationTabs(placeOf(id).side);
        keepPlace(id, { code: undefined, side });
        for (const tab of side?.tabs ?? []) if (tab.id) window.dispatchEvent(new CustomEvent("rymoux:reload", { detail: tab.id }));
      }
      setCodes(previous => {
        const next = { ...previous };
        for (const id of ids) delete next[id];
        return next;
      });
      setSides(previous => {
        const next = { ...previous };
        for (const id of ids) {
          const side = conversationTabs(previous[id]);
          if (side) next[id] = side;
          else delete next[id];
        }
        return next;
      });
      if (selected && ids.includes(selected)) {
        setPendingCode(undefined);
        setClosing(undefined);
        setMainFolded(false);
      }
    }
    window.addEventListener("rymoux:folders", changed);
    window.addEventListener("rymoux:unsaved", showUnsaved);
    return () => {
      window.removeEventListener("rymoux:folders", changed);
      window.removeEventListener("rymoux:unsaved", showUnsaved);
    };
  }, [selected, showUnsaved]);
  useEffect(() => {
    const toggle = () => execute("side");
    function shortcut(event: KeyboardEvent) {
      if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
      const target = event.target as HTMLElement;
      if (pageSystem.command) {
        if (sky) return;
        if (target.closest?.(".terminal-view") && event.ctrlKey && /^[a-z]$/i.test(event.key)) return;
        navigateList(event);
        if (event.defaultPrevented) return;
        if (event.key === "F5" || event.ctrlKey && !event.altKey && event.key.toLowerCase() === "p") event.preventDefault();
        if (event.key === "Escape" && panel && !document.querySelector(".menu,.dialog-backdrop,dialog[open]")) {
          event.preventDefault(); event.stopPropagation(); setPanel(undefined); returnTo.current?.focus(); return;
        }
      }
      const action = pageSystem.command?.(event) ?? shortcutFor(event);
      if (!action) return;
      if (pageSystem.command && action === "find" && target.closest?.(".cm-editor")) return;
      event.preventDefault();
      if (pageSystem.command) event.stopImmediatePropagation();
      if (event.repeat || covered()) return;
      execute(action);
    }
    const capture = Boolean(pageSystem.command);
    const palette = () => { if (pageSystem.command && !covered() && !sky) execute("palette"); };
    window.addEventListener("rymoux:commands", palette);
    window.addEventListener("rymoux:collaboration", toggle);
    window.addEventListener("keydown", shortcut, capture);
    return () => { window.removeEventListener("rymoux:commands", palette); window.removeEventListener("rymoux:collaboration", toggle); window.removeEventListener("keydown", shortcut, capture); };
  });


  const projects = collectProjects(sessions, projectSettings);
  async function patchSession(id: string, fields: object) {
    const save = () => api("/sessions/" + id, "PATCH", fields);
    if ("cwd" in fields) await changeCodeFolders([id], save);
    else await save();
    window.dispatchEvent(new CustomEvent("rymoux:reload", { detail: id }));
    await refreshSessions();
  }
  async function folderAction(action: "path" | "open" | "move" | "detach" | "trash" | "delete", item: SidebarProject | SessionSummary) {
    const session = "id" in item ? item : undefined;
    const path = "path" in item ? item.path : item.cwd ?? "";
    const location = <div style={{ overflowWrap: "anywhere", userSelect: "text" }}>{path}</div>;
    if (action === "path") {
      if (await askConfirm({ title: say("文件夹路径"), message: location, confirm: say("复制路径") })) await navigator.clipboard.writeText(path);
      return;
    }
    if (action === "open") {
      if (session) await api("/sessions/" + session.id + "/open", "POST", {});
      else await api("/projects/folder", "POST", { path, action });
      return;
    }
    const destination = action === "move" ? await chooseFolder(path) : undefined;
    if (action === "move" && (!destination || destination === path)) return;
    if (session && action !== "trash") {
      if (action === "detach" && !await askConfirm({ title: say("解除文件夹关联？"), message: sayWith("会话将移至未分组，原文件夹和文件保留。{location}", { location }), confirm: say("解除关联") })) return;
      return patchSession(session.id, { cwd: destination ?? "" });
    }
    const source = session?.projectPath ?? path;
    if (session && source !== path) throw new Error(say("请从项目菜单确认实际目录后再移到废纸篓"));
    const members = (await api<SessionSummary[]>("/sessions")).filter(s => s.projectPath === source).map(s => s.id);
    if (session && members.length !== 1) throw new Error(say("多个会话共用此文件夹，请从项目菜单操作，或只解除当前会话的关联"));
    const count = say("{count} 个主会话及其侧栏会话", { count: members.length });
    let trash = action === "trash";
    if (action === "delete" && "name" in item && !await askConfirm({
      title: say("删除项目「{name}」？", { name: item.name }), danger: true, confirm: say("删除项目"),
      message: <>{members.length ? say("{count}将永久删除。要保留会话，请改用解除关联。", { count }) : say("此项目没有会话。")}{location}
        <label><input type="checkbox" onChange={e => { trash = e.currentTarget.checked; }} />{" "}{say("同时将整个文件夹移到废纸篓")}</label></>,
    })) return;
    if (action === "move" && !await askConfirm({ title: say("更换项目文件夹？"), confirm: say("更换"),
      message: <>{pageSystem.command
        ? say("{count}将关联到下列目录。会话文件夹核对后移入新项目，旧版会话只复制附件和插图。原项目的其他文件保留。", { count })
        : say("{count}将关联到下列目录，已有项目会合并。只复制会话附件和插图，原文件夹保留。", { count })}<div style={{ overflowWrap: "anywhere" }}>{destination}</div></> })) return;
    if (action === "detach" && !await askConfirm({ title: say("解除项目文件夹关联？"), confirm: say("解除关联"),
      message: sayWith("{count}将移至未分组。项目从列表移除，原文件夹和文件保留。{location}", { count, location }) })) return;
    if (trash && !await askConfirm({ title: say("将整个文件夹移到废纸篓？"), danger: true, confirm: say("移到废纸篓"),
      message: sayWith("{location}包括所有子目录和与会话无关的文件。{count}{value}", { location, count, value: action === "delete" ? say("将永久删除。")
        : pageSystem.command ? say("将移至未分组。先保留会话文件夹，旧版会话只复制附件和插图。") : say("将保留并移至未分组。") }) })) return;
    setProjectSettings(await changeCodeFolders(members, () => api<Record<string, ProjectDisplay>>("/projects/folder", "POST", {
      path: source, action: action === "delete" && trash ? "deleteAndTrash" : action,
      destination, members, sessionId: session?.id, confirmPath: trash ? source : undefined,
    })));
    if (action === "delete") {
      for (const id of members) forgetPlace(id);
      if (selected && members.includes(selected)) select();
      setRecent(previous => previous.filter(id => !members.includes(id)));
    } else {
      for (const id of members) window.dispatchEvent(new CustomEvent("rymoux:reload", { detail: id }));
    }
    if (draftDirectory === source) setDraftDirectory(destination ?? "");
    await refreshSessions();
  }
  const actions: SidebarActions = {
    open: (id) => select(id),
    openSide: showSideResult,
    create: newInProject,
    createProject: () => void newProject().catch(report),
    project: (path, change) => void updateProject(path, change).catch(report),
    memory: setMemory,
    renameProject: (project) => void askText({ title: say("重命名项目"), value: project.name }).then((name) => name ? updateProject(project.path, { name }) : undefined).catch(report),
    folder: (action, item) => void folderAction(action, item).catch(report),
    pin: (session) => void patchSession(session.id, { pinned: !session.pinned }).catch(report),
    rename: (session) => void askText({ title: say("重命名会话"), value: session.title }).then((title) => title ? patchSession(session.id, { title }) : undefined).catch(report),
    move: (session, path) => void patchSession(session.id, { cwd: path }).catch(report),
    remove: (session) => {
      let trashFiles = false;
      void askConfirm({ title: say("删除「{title}」？", { title: titled(session.title) }),
        message: <>{say("会话记录会被永久删除，无法恢复。")}
          {session.fileArea && !session.parentId && <label><input type="checkbox" onChange={e => { trashFiles = e.currentTarget.checked; }} />
            {" "}{say("同时将本会话的文件夹移到废纸篓")}<br /><small>{session.fileArea}</small></label>}</>,
        danger: true, confirm: say("删除") }).then(async ok => {
          if (!ok) return;
          await changeCodeFolders([session.id], () => api("/sessions/" + session.id + (trashFiles ? "?trashFiles=1" : ""), "DELETE"));
          forgetPlace(session.id);
          if (session.id === selected) select();
          await refreshSessions();
        }).catch(report);
    },
  };

  const sidebarButton = <button type="button" className="icon-button" aria-controls="session-sidebar" aria-expanded={leftOpen}
    aria-label={leftOpen ? say("隐藏侧边栏") : say("显示侧边栏")} title={(leftOpen ? say("隐藏侧边栏") : say("显示侧边栏")) + pageSystem.words("（⌘B）")} onClick={() => showSidebar(!leftOpen)}><Icon name="panel" /></button>;
  const leading = !leftOpen && <>{sidebarButton}
    <button type="button" className="icon-button" aria-label={say("新会话")} title={say("新会话（⌘N）")} onClick={() => select()}><Icon name="compose" /></button></>;
  const sideButton = <>
    {selected && <ActivityButton session={selected} runtimes={status?.runtimes ?? []} open={activityOpen} setOpen={setActivityOpen} activity={activity} report={report}
      openCode={openCode} openWorker={showSideResult} openChanges={(parent, scope) => { select(parent); void openChanges(scope).catch(report); }} />}
    {selected && (editing ? <button type="button" className="ai-editing" title={say("AI 正在改文件。点击查看代码（只能看）")} onClick={() => codeOpen ? closeCode(selected) : openCode()}><RunMark state="running" /><span>{say("AI 操作中")}</span></button>
      : <button type="button" className={"icon-button" + (codeOpen ? " on" : "")} aria-label={say("代码")} aria-pressed={codeOpen} title={(codeOpen ? say("合上代码栏") : say("打开代码栏")) + pageSystem.words("（⌘J）")} onClick={() => codeOpen ? closeCode(selected) : openCode()}><Icon name="code" /></button>)}
    {!sideOpen && selected && <button type="button" className="icon-button" aria-label={say("打开协作侧栏")}
      title={say("协作侧栏（⌘.）")} onClick={() => void openSide().catch(report)}><Icon name="side" /></button>}
  </>;
  return <div ref={app} data-sky={sky || undefined} className={"app" + (leftOpen ? "" : " sidebar-hidden") + (split ? " split" : "") + (full ? " main-folded" : "") + (drawer ? " drawer" : "") + (resizing ? " resizing" : "") + (nebula ? " with-nebula" : "")}
    data-narrow-main={windowWidth - leftTrack - codeTrack - sideTrack <= 560 || undefined}
    style={{ gridTemplateColumns: full ? `${leftTrack}px 0px minmax(0, 1fr) ${sideTrack}px` : `${leftTrack}px minmax(0, 1fr) ${codeTrack}px ${sideTrack}px` }}>
    <aside className="sidebar" id="session-sidebar" inert={!leftOpen} aria-hidden={!leftOpen}>
      <div className="sidebar-inner">
        <div className="sidebar-top">
          <span className="brand"><img src={appIcon} alt="" />Rymoux</span>
          {sidebarButton}
        </div>
        <button type="button" className="nav-row new-chat" onClick={() => select()}><span className="new-chat-icon"><Icon name="compose" size={16} /></span>{say("新会话")}</button>
        <label className="nav-row search"><Icon name="search" size={15} />
          <input ref={search} aria-label={say("搜索会话")} type="search" placeholder={say("搜索全部对话")} value={query} onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Escape") { setQuery(""); event.currentTarget.blur(); } }} />
          <kbd>{pageSystem.words("⌘K")}</kbd>
        </label>
        <button type="button" className="nav-row" onClick={() => setKnowledge({})}><Icon name="book" size={15} />{say("收藏")}</button>
        <button type="button" className="nav-row" onClick={() => setSpecLibrary(true)}><Icon name="spec" size={15} />{say("规范")}</button>
        {query.trim() ? <HistorySearch key={query.trim()} query={query.trim()} jump={locate} openCard={(card) => setKnowledge({ card })} sessions={sessions} sideHistory={sideHistory} /> :
          <ProjectList projects={projects} sessions={sessions} selected={selected}
          sideMatches={[]} parents={sessions} activeSide={activeSide} searching={false} actions={actions} runState={runState}
            runNote={(id) => activity[id]?.delegates ? say("下派 {delegates} 项", { delegates: activity[id].delegates }) : undefined} />}
        <div className="sidebar-foot">
          <button type="button" className={"nav-row" + (panel === "roles" ? " selected" : "")} onClick={() => setPanel(panel === "roles" ? undefined : "roles")}><Icon name="persona" size={15} />{say("角色")}</button>
          <button type="button" className={"nav-row" + (panel === "settings" ? " selected" : "")} onClick={() => setPanel(panel === "settings" ? undefined : "settings")}><Icon name="gear" size={15} />{say("设置")}</button>
        </div>
      </div>
    </aside>
    {leftOpen && handle("left", () => { setLeftWidth(left.initial); writePreference("leftWidth", String(left.initial)); })}
    {nebula && <NebulaView key={nebula.item.id} nebula={nebula.item} leaving={nebula.leaving} gone={() => setNebula(undefined)} />}
    {recent.filter((id) => id === selected || sessions.some((session) => session.id === id)).map((id) => <div key={id} className="pane-slot" hidden={id !== selected} inert={id !== selected}>
      <SessionPane target={target?.sessionId === id ? target : undefined} sessionId={id} visible={id === selected && !full} status={status} roles={roles} initialDirectory={draftDirectory} projects={projects}
        refreshStatus={refreshStatus} refreshSessions={async () => { await refreshSessions(); }} onSelect={select} onProjectRoles={id === selected ? setProjectRoles : undefined}
        {...quoteProps(id)} draftKey={id} manageRoles={() => setPanel("roles")}
        transfer={(text, sourceId) => void openSide(text, sourceId).catch(report)} newSide={openQuotedTab}
        showChanges={(message) => void openChanges(message).catch(report)}
        showWorkers={showWorkers} openCode={openCode}
        leading={leading} trailing={sideButton} covered={drawer && sideOpen} />
    </div>)}
    {!selected && <SessionPane key={"draft-" + draftKey} status={status} roles={roles} initialDirectory={draftDirectory} projects={projects}
      refreshStatus={refreshStatus} refreshSessions={async () => { await refreshSessions(); }} onSelect={select} onCreated={(id) => { begun.current = id; select(id); }} onProjectRoles={setProjectRoles}
      {...quoteProps("new")} draftKey="new" manageRoles={() => setPanel("roles")} recent={sessions.filter((item) => !item.empty && !item.worker)}
      leading={leading} trailing={sideButton} covered={drawer && sideOpen} />}
    {codeOpen && !full && handle("code", () => { setCodeWidth(code.initial); writePreference("codeWidth", String(code.initial)); })}
    {codeShown && <aside className={"code-pane" + (codeOpen ? "" : " closing")} aria-label={say("代码栏")} inert={!codeOpen} onAnimationEnd={(event) => { if (event.target === event.currentTarget && !codeOpen) setClosing(undefined); }}>{codePane()}</aside>}
    {split && handle("side", () => { setSideWidth(side.initial); writePreference("sideWidth2", String(side.initial)); })}
    {drawer && <button type="button" className="scrim" style={{ left: leftTrack }} aria-label={say("关闭协作侧栏")} onClick={hideSide} />}
    <aside className={"side-pane" + (sideOpen ? " open" : "")} style={drawer ? { width: drawerWidth } : undefined} aria-label={say("协作侧栏")} inert={!sideOpen} aria-hidden={!sideOpen}>
      {sideState && (() => {
        const parent = sessions.find(({ id }) => id === sideState.parent);
        const history = sideHistory[sideState.parent] ?? [];
        const tabs = <div className="side-tabs" role="tablist" aria-label={say("侧栏会话")}>
          {sideState.tabs.map((tab) => {
            const summary = history.find(({ id }) => id === tab.id);
            const active = tab.key === sideState.active;
            return <div key={tab.key} role="tab" aria-selected={active} tabIndex={0} className={"side-tab" + (active ? " active" : "")} title={(summary && titled(summary.title)) ?? say("新对话")}
              onClick={() => updateSide(sideState.parent, (state) => ({ ...state, active: tab.key }))}
              onKeyDown={(event) => { if (event.key === "Enter") updateSide(sideState.parent, (state) => ({ ...state, active: tab.key })); }}>
              {tab.changes || tab.code ? <Icon name={tab.code ? "code" : "diff"} size={13} /> : <span className="agent-dot" style={{ background: runtimeColor(summary?.runtimeId) }} />}
              <span className="side-tab-label">{tab.code ? say("代码") : tab.changes ? tab.changes.message ? say("本轮改动") : say("改动") : (summary && titled(summary.title)) ?? say("新对话")}</span>
              <RunMark state={runState(tab.id)} />
              <button type="button" aria-label={say("关闭标签")} title={say("关闭（结束它的 Agent 进程，记录保留）")} onClick={(event) => { event.stopPropagation(); void closeTab(tab.key).catch(report); }}><Icon name="close" size={12} /></button>
            </div>;
          })}
          <button type="button" className="icon-button side-new" aria-label={say("新建侧栏标签")} title={say("新建侧栏标签")} onClick={newTab}><Icon name="plus" size={15} /></button>
        </div>;
        return sideState.tabs.map((tab) => <div key={tab.key} className="side-tab-pane" hidden={tab.key !== sideState.active} inert={tab.key !== sideState.active}>
          {tab.code ? codePane(tabs, hideSide) : tab.changes ? <ChangesPanel sessionId={sideState.parent} message={tab.changes.message} header={tabs} hide={hideSide}
            repoRoot={parent?.worktree?.repoRoot ?? parent?.projectPath} onRemoved={() => { void refreshSessions().catch(report); window.dispatchEvent(new CustomEvent("rymoux:reload", { detail: sideState.parent })); }} /> : <SessionPane target={target?.sessionId === tab.id ? target : undefined} key={tab.id ?? "draft-" + tab.key} sessionId={tab.id} visible={sideOpen && tab.key === sideState.active} status={status} roles={roles}
            refreshStatus={refreshStatus} refreshSessions={async () => { await refreshSide(sideState.parent); }} manageRoles={() => setPanel("roles")}
            onSelect={(id) => updateSide(sideState.parent, (state) => ({ ...state, tabs: state.tabs.map((item) => item.key === tab.key ? { ...item, id } : item) }))}
            initialDirectory={parent?.cwd ?? ""}
            collaboration={{ parentId: sideState.parent, parentTitle: titled(parent?.title ?? ""), parentRuntime: parent?.runtimeId, history,
              hide: hideSide, open: openInTab, tabs }}
            {...quoteProps(tab.key)} draftKey={tab.id ?? `side:${sideState.parent}:${tab.key}`}
            newSide={openQuotedTab} openCode={openCode} codeShown={codeOnScreen}
            transfer={(text, sourceId) => { select(sideState.parent); enqueue(sideState.parent, text, sourceId); }} />}
        </div>);
      })()}
    </aside>
    {error && <p className="toast error" role="alert" onClick={() => setError("")}>{inLanguage(error)}<button type="button" aria-label={say("关闭")}>×</button></p>}
    {collected && !error && <p className="toast" role="status">{say("已收藏")}<button type="button" className="toast-action" onClick={() => { setKnowledge({ card: collected.id }); setCollected(undefined); }}>{say("查看")}</button>
      <button type="button" className="toast-action" onClick={() => {
        setCollected(undefined);
        void api("/knowledge/" + collected.id + "?hash=" + collected.hash, "DELETE").catch(report);
      }}>{say("撤销")}</button></p>}
    {commandsOpen && <Commands close={dismissCommands} run={action => {
      dismissCommands();
      requestAnimationFrame(() => execute(action));
    }} />}
    {panel && <div className="modal" onMouseDown={(event) => { if (event.target === event.currentTarget) setPanel(undefined); }}>
      {panel && panel !== "roles" ? <SettingsPanel key={panel} initialTab={panel === "settings" ? "general" : panel} desktopVersion={status?.desktopVersion} contact={status?.contact} runtimes={status?.runtimes ?? []} busy={Boolean(status?.locked || status?.sideLocked)} close={() => setPanel(undefined)} refresh={refreshStatus} report={report} />
        : <RoleEditor roles={roles} projectRoles={projectRoles} refresh={refreshRoles} close={() => setPanel(undefined)} report={report} />}
    </div>}
    {specLibrary && <SpecLibrary close={() => setSpecLibrary(false)} />}
    {knowledge && <KnowledgePanel card={knowledge.card} close={() => setKnowledge(undefined)} locate={locate} />}
    {memory && <MemoryPanel status={status} refresh={refreshStatus} project={memory} projects={projects} close={() => setMemory(undefined)} />}
    <DialogHost />
  </div>;
}
