import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, startTransition } from "react";
import appIcon from "../../desktop/macos/AppIcon.png";
import type { ProjectDisplay, Role, SessionSummary } from "../server/types.js";
import type { CardInput } from "../server/knowledge.js";
import { KnowledgePanel } from "./KnowledgePanel.js";
import { SpecLibrary } from "./Specs.js";
import { HistorySearch } from "./HistorySearch.js";
import { api, type SessionView, type Status } from "./api.js";
import { Icon } from "./Icon.js";
import { desktopHandlers } from "./desktop.js";
import { collectProjects, ProjectList, type SidebarActions, type SidebarProject } from "./ProjectList.js";
import { agentColour } from "../server/agents/index.js";
import { covered, neighbour, shortcutFor, uncover } from "./shortcuts.js";
import { columnRoot, currentColumn, focusColumn, fold, openMenu, press, pressMenu, stepMessage, turnPage, walk, watchKeyboard } from "./keyboard.js";
import { Commands, type Command } from "./Commands.js";
import { RunMark, type RunState } from "./RunMark.js";
import { ChangesPanel } from "./Changes.js";
import { ActivityButton } from "./ActivityPanel.js";
import { watchActivity, type Activity } from "./stream.js";
import { readPreference, writePreference } from "./preferences.js";
import { keepPlace, placeOf, prunePlaces, storedTabs, writePlaces, type Place, type SideTab } from "./places.js";
import { RoleEditor } from "./RoleEditor.js";
import { SessionPane, type DraftQuote } from "./SessionPane.js";
import { dropDrafts, loadDrafts, saveDraft } from "./drafts.js";
import { MemoryPanel } from "./MemoryPanel.js";
import { SettingsPanel } from "./SettingsPanel.js";
import { NebulaView, nextNebula } from "./Nebula.js";
import type { Nebula } from "./nebulae/list.js";
import { confirmMove, MoveNote, movePreview, sizeText, type MovePreview } from "./moving.js";
import { askConfirm, askText, DialogHost } from "./ui.js";
import { codeColumn, type CodeRef } from "./codeLink.js";
import type { Quoted } from "./quoted.js";
import type { CodeQuote } from "./CodePane.js";
import { inLanguage, say, titled } from "../i18n/index.js";
import { sayWith, useLanguage } from "./language.js";

// The editor loads when the first file is opened.
const CodePane = lazy(() => import("./CodePane.js").then(({ CodePane }) => ({ default: CodePane })));
const codeDocs = () => import("./codeDocs.js");

type SideState = { parent: string; tabs: SideTab[]; active: number; open: boolean };
/** The code column of one main session. `parked`: put away because an agent changes files; it comes back afterwards.
 * `folded`: the conversation has stepped aside for it. */
type CodeState = { files: string[]; active?: string; line?: { number: number; token: number }; open: boolean; folded?: boolean; parked?: boolean; revision: number; terminal?: boolean };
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
  const [panel, setPanel] = useState<"settings" | "runtimes" | "advanced" | "roles">();
  const [sidebar, setSidebar] = useState(() => readPreference("sidebar") !== "closed");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  // Side panel: one set of tabs per main session; each tab is its own side session (and its own agent process).
  const [sides, setSides] = useState<Record<string, SideState>>({});
  const [kept] = useState(storedTabs);
  const tabKey = useRef(Math.max(0, ...kept.map(({ key }) => key)));
  // Every side conversation, whichever conversation it belongs to.
  const [asides, setAsides] = useState<SessionSummary[]>([]);
  const [leftWidth, setLeftWidth] = useState(() => clamp(stored("leftWidth", left.initial), left.min, left.max));
  const [sideWidth, setSideWidth] = useState(() => Math.max(side.min, stored("sideWidth2", side.initial)));
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
  const [resizing, setResizing] = useState<"left" | "code" | "side">();
  // Main conversations use their id. A side tab has a stable numeric key even before its first send.
  const [quotes, setQuotes] = useState<(DraftQuote & { target: string | number })[]>([]);
  const quoteId = useRef(0);
  function enqueue(target: string | number, text: string, sourceId?: string, formulaSource?: string, code?: CodeRef) {
    const quote = { id: ++quoteId.current, target, text, sourceId, formulaSource, code };
    setQuotes(current => [...current, quote]);
  }
  // Quoted passages waiting in a conversation's composer are part of its draft: kept with it across restarts. A side
  // tab that has not been sent yet (a numeric target) keeps them only until the restart.
  const quotesRestored = useRef(false);
  const savedTargets = useRef(new Set<string>());
  useEffect(() => {
    const drafts = new Set(kept.map(({ parent, key }) => `side:${parent}:${key}`));
    void dropDrafts((key) => key.startsWith("side:") && !drafts.has(key)).then(() => loadDrafts()).then((drafts) => {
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
        if (next[sessionId]?.parentId) setAsides(rename); else setSessions(rename);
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
  /** `probe`: the agent whose models are still to be found out. */
  function refreshStatus(probe?: string) {
    if (probe) return loadStatus(probe);
    statusRequest.current ??= loadStatus().finally(() => { statusRequest.current = undefined; });
    return statusRequest.current;
  }
  async function loadStatus(probe?: string) {
    const next = await api<Status>(probe ? "/status?probe=" + probe : "/status");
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
    // In a narrow window the side panel lies over the conversation.
    if (drawer && id === selected) hideSide();
    if (id) reopen(id);
    setSelected(id);
    setPanel(undefined);
    if (!id) { setDraftDirectory(""); setDraftKey((value) => value + 1); }
  }
  /** Goes to a conversation for something in it: what covers it steps aside. */
  function visit(id: string) {
    select(id);
    setCodes((previous) => previous[id]?.folded ? { ...previous, [id]: { ...previous[id], folded: false } } : previous);
    if (drawer) updateSide(id, (state) => ({ ...state, open: false }));
  }
  function newInProject(path: string) {
    select();
    setDraftDirectory(path);
  }
  function showSidebar(open: boolean) { setKeepLeft(open); setSidebar(open); writePreference("sidebar", open ? "open" : "closed"); }

  // Behind each new conversation, another nebula. It fades once the first message is sent; going to a conversation that
  // was already there takes it away at once.
  const [loaded, setLoaded] = useState(false);
  const [nebula, setNebula] = useState<{ item: Nebula; turn: number; leaving?: boolean }>();
  // The one before, fading over its successor when they change while they are looked at.
  const [past, setPast] = useState<{ item: Nebula; turn: number }>();
  const nebulaTurn = useRef(0);
  const another = () => ({ item: nextNebula(), turn: ++nebulaTurn.current });
  const begun = useRef<string>(undefined);
  // Only the nebula: everything else steps back until Esc.
  const [gazing, setGazing] = useState(false);
  const [help, setHelp] = useState(false);
  useEffect(() => { if (!nebula || nebula.leaving) { setGazing(false); setPast(undefined); } }, [nebula]);
  // Going to a conversation leaves the focus on nothing when it was in the one before: on to the next one's composer.
  useEffect(() => { if (loaded && document.activeElement === document.body && !covered()) focusColumn("main"); }, [selected]);
  useLayoutEffect(() => {
    if (!selected) { if (loaded) setNebula(another()); }
    else setNebula((shown) => shown && selected === begun.current ? { ...shown, leaving: true } : undefined);
  }, [loaded, selected, draftKey]);

  // ---- layout: the main column keeps at least mainMinimum; the side panel shrinks first, then becomes a drawer.
  const sideState = selected ? sides[selected] : undefined;
  const sideOpen = Boolean(sideState?.open);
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
  const mainFolded = Boolean(codeState.folded);
  const setMainFolded = (folded: boolean) => { if (selected) updateCode(selected, () => ({ folded })); };
  const full = codeOpen && mainFolded;
  const waiting = selected ? activity[selected]?.state === "permission" : false;
  useEffect(() => { if (waiting) setMainFolded(false); }, [selected, waiting]);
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
  /** ← and → move a divider like dragging it does. */
  function stepResize(which: "left" | "code" | "side", key: string) {
    const by = key === "ArrowRight" ? 24 : -24;
    if (which === "left") { const width = clamp(leftWidth + by, left.min, left.max); setLeftWidth(width); writePreference("leftWidth", String(width)); }
    else if (which === "code") { const width = clamp(codeTrack - by, code.min, Math.max(code.min, codeRoom)); setCodeWidth(width); writePreference("codeWidth", String(Math.round(width))); }
    else { const width = clamp(sideTrack - by, side.min, Math.max(side.min, sideRoom)); setSideWidth(width); writePreference("sideWidth2", String(Math.round(width))); }
  }
  const handle = (which: "left" | "code" | "side", reset: () => void) => <div className={"resize-handle " + which} role="separator" aria-orientation="vertical" tabIndex={0}
    onKeyDown={(event) => { if (event.altKey || event.metaKey || event.ctrlKey) return; if (event.key === "Enter") reset(); else if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); stepResize(which, event.key); } }}
    style={which === "left" ? { left: leftTrack - 5 } : { right: (which === "code" ? codeTrack : 0) + sideTrack - 5 }}
    aria-label={which === "left" ? say("调整左侧边栏宽度") : which === "code" ? say("调整代码栏宽度") : say("调整右侧栏宽度")} title={say("拖动调整宽度，双击恢复")}
    onPointerDown={(event) => startResize(which, event)} onPointerMove={(event) => moveResize(which, event)}
    onLostPointerCapture={() => endResize(which)} onDoubleClick={reset} />;

  // ---- side panel
  const showSide = (open = true) => { if (selected) updateSide(selected, (state) => ({ ...state, open })); };
  const hideSide = () => showSide(false);
  async function refreshAsides() {
    const all = await api<SessionSummary[]>("/sessions?scope=side");
    setAsides(all);
    return all;
  }
  function updateSide(parent: string, change: (state: SideState) => SideState) {
    setSides((previous) => previous[parent] ? { ...previous, [parent]: change(previous[parent]) } : previous);
  }
  async function openSide(text?: string, sourceId?: string, ref?: CodeRef) {
    if (!selected) return;
    let key = sideState?.active;
    if (!sideState) {
      key = ++tabKey.current;
      // The latest one of this conversation, never a delegated worker.
      const id = asides.find(({ parentId, worker }) => parentId === selected && !worker)?.id, tab = { key, id };
      setSides(previous => ({ ...previous, [selected]: { parent: selected, tabs: [tab], active: tab.key, open: true } }));
    } else if (text && sideState.tabs.find(tab => tab.key === key && (tab.changes || tab.code))) {
      // From the changes view or the code tab: the question goes to the conversation beside it, or a new one.
      const beside = sideState.tabs.findLast(tab => !tab.changes && !tab.code);
      const fresh = beside?.key ?? ++tabKey.current;
      updateSide(selected, state => ({ ...state, tabs: beside ? state.tabs : [...state.tabs, { key: fresh }], active: fresh }));
      key = fresh;
    }
    showSide();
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
      showSide();
      enqueue(reuse.key, text, sourceId, undefined, ref);
      return;
    }
    const key = ++tabKey.current;
    if (!formulaSource) quotedTab.current = key;
    setSides(previous => ({ ...previous, [selected]: { parent: selected, tabs: [...previous[selected]?.tabs ?? [], { key }], active: key, open: true } }));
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
      if (!state) setSides((previous) => ({ ...previous, [selected]: { parent: selected, tabs: [tab], active: key, open: true } }));
      else updateSide(selected, (current) => ({ ...current, tabs: [...current.tabs, tab], active: key }));
    }
    showSide();
  }
  const lineToken = useRef(0);
  /** Opens the code column, at a file and a line when given. "" is the blank tab; a file opened from it takes its place. */
  function openCode(path?: string, line?: number) {
    if (!selected) return;
    const placed = (files: string[], from?: string) => path === undefined || files.includes(path) ? files.filter((item) => item || !path || from !== "") : from === "" ? files.map((item) => item || path) : [...files, path];
    updateCode(selected, (state) => ({ open: true, parked: false, ...(path !== undefined && { files: placed(state.files, state.active), active: path }),
      line: line ? { number: line, token: ++lineToken.current } : undefined }));
    if (codeLayout !== "side") return;
    const existing = sideState?.tabs.find((tab) => tab.code), key = existing?.key ?? ++tabKey.current;
    setSides((previous) => { const tabs = previous[selected]?.tabs ?? []; return { ...previous, [selected]: { parent: selected, tabs: existing ? tabs : [...tabs, { key, code: true }], active: key, open: true } }; });
  }
  /** Goes to an open tab; the blank one stays as it is. */
  const showCode = (path: string) => { if (selected) updateCode(selected, () => ({ active: path, line: undefined })); };
  async function closeCodeFile(path: string) {
    if (!selected) return;
    const id = selected;
    if (path && !await (await codeDocs()).closeDoc(id, path)) { updateCode(id, () => ({ active: path })); return; }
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
    // Another conversation may have the same files open: what was changed there is on disk by now.
    else if (switched && codeState.files.length) void codeColumn.flush().then(() => reread(selected, false)).catch(report);
  }, [editing, selected]);
  async function reread(id: string, back: boolean) {
    const change = codes[id]?.files.length ? await (await codeDocs()).refreshDocs(id) : undefined;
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
  const codeOnScreen = codeOpen || (codeLayout === "side" && sideState?.tabs.some((tab) => tab.code)) ? { files: codeState.files.filter(Boolean), active: codeState.active || undefined } : undefined;
  const codePane = (tabs?: ReactNode, close?: () => void) => selected && <Suspense fallback={<div className="code-empty">{say("正在打开…")}</div>}>
    <CodePane key={selected} session={selected} cwd={sessions.find(({ id }) => id === selected)?.cwd} files={codeState.files} active={codeState.active} line={codeState.line} locked={editing} revision={codeState.revision}
      quote={codeQuote} select={(path) => openCode(path)} show={showCode} closeFile={(path) => void closeCodeFile(path).catch(report)} close={close ?? (() => closeCode(selected))} tabs={tabs}
      terminal={Boolean(codeState.terminal)} setTerminal={(on) => setTerminal(selected, on)} folded={full} fold={tabs ? undefined : () => setMainFolded(!mainFolded)} leading={full && !leftOpen ? sidebarButton : undefined}
      create={async (path) => { const { path: name } = await api<{ path: string }>("/sessions/" + selected + "/code", "POST", { path }); openCode(name); focusColumn(codePlace, false, [".cm-content"]); }}
      drop={(paths) => void api<string[]>("/sessions/" + selected + "/dropped", "POST", { paths }).then((names) => { if (names.length) for (const name of names) openCode(name); else setError(say("只能打开文件，不能打开文件夹")); }).catch(report)}
      ask={(text) => { setMainFolded(false); void api("/sessions/" + selected + "/turns", "POST", { text }).catch(report); }} report={report}
      system={(path, how) => void api("/sessions/" + selected + "/open", "POST", { path, reveal: how?.reveal, app: how?.app }).catch(report)} />
  </Suspense>;
  function newTab() {
    if (!selected) return;
    const key = ++tabKey.current;
    setSides((previous) => ({ ...previous, [selected]: { parent: selected, tabs: [...previous[selected]?.tabs ?? [], { key }], active: key, open: true } }));
  }
  function openInTab(id: string) {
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
      // Nothing is open here any more: the next time the panel shows this conversation's latest aside, not an empty one.
      setSides(({ [parent]: _closed, ...others }) => others);
    } else {
      const index = sideState.tabs.findIndex((item) => item.key === key);
      updateSide(parent, (state) => ({ ...state, tabs: rest, active: state.active === key ? rest[Math.max(0, index - 1)].key : state.active }));
    }
    void refreshAsides().catch(report);
  }

  // ---- every conversation as it was left (places.ts). The terminal is not kept: its programs end with the app.
  useEffect(() => {
    if (!selected) return;
    const code = codes[selected], { tabs, active, open } = sideState ?? {};
    keepPlace(selected, { code: code && { files: code.files, active: code.active, open: code.open || Boolean(code.parked), folded: code.folded }, side: tabs && { tabs, active: active!, open: open! } });
    localStorage.setItem("rymoux.last", selected);
  }, [selected, codeState, sideState]);
  useEffect(() => { window.addEventListener("pagehide", writePlaces); return () => window.removeEventListener("pagehide", writePlaces); }, []);
  const reopened = useRef(new Set<string>());
  /** Before a conversation is shown for the first time since the start: the columns beside it. */
  function reopen(id: string) {
    if (reopened.current.has(id)) return;
    reopened.current.add(id);
    const { code, side } = placeOf(id);
    if (code) setCodes((previous) => previous[id] ? previous : { ...previous, [id]: { ...noCode, ...code } });
    if (side) setSides((previous) => previous[id] ? previous : { ...previous, [id]: { parent: id, ...side } });
    // Files from outside the working folder were dropped here: the server has to hear of them again.
    const outside = code?.files.filter((path) => path.startsWith("/")) ?? [];
    if (outside.length) void Promise.all(outside.map((path) => api("/sessions/" + id + "/dropped", "POST", { paths: [path] }).catch(() => undefined))).then(() => updateCode(id, ({ files }) => ({ files: [...files] })));
  }
  useEffect(() => {
    // 0.6.2 kept only the conversation last on screen, in an entry of its own.
    const before = JSON.parse(readPreference("window") ?? "null") as { session: string; code: Place["code"] } | null;
    if (before) { keepPlace(before.session, { code: before.code }); localStorage.setItem("rymoux.last", before.session); localStorage.removeItem("rymoux.window"); }
    void Promise.all([refreshSessions(), refreshAsides()]).then(([result, all]) => {
      prunePlaces(new Set([...result, ...all].map(({ id }) => id)));
      if (!changed.current) {
        // The conversation last on screen; when it is gone, the latest one.
        const shown = result.filter(({ empty }) => !empty), last = readPreference("last"), first = shown.find(({ id }) => id === last) ?? shown[0];
        if (first) reopen(first.id);
        setSelected(first?.id);
      }
      setLoaded(true);
    }).catch(report);
    void refreshStatus().catch(report);
    void refreshRoles().catch(report);
    void api<Record<string, ProjectDisplay>>("/projects").then(setProjectSettings).catch(report);
  }, []);
  /** A delegation line under a reply opens the activity panel; its rows open the workers in the side panel. */
  function showWorkers() { setActivityOpen(true); }
  function showSideResult(parent: string, id: string) {
    select(parent);
    const key = ++tabKey.current;
    setSides(previous => {
      const tabs = previous[parent]?.tabs ?? [];
      const found = tabs.find(tab => tab.id === id);
      return { ...previous, [parent]: { parent, tabs: found ? tabs : [...tabs, { key, id }], active: found?.key ?? key, open: true } };
    });
    void refreshAsides().catch(report);
  }
  useEffect(() => {
    // ⌘N while only the nebula is looked at: another one. What was begun in the new conversation stays.
    const start = () => { if (gazing) { setPast(nebula); setNebula(another()); } else select(); };
    const notice = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      void api<{ meta: SessionSummary }>("/sessions/" + encodeURIComponent(id)).then(({ meta }) => {
        if (meta.parentId) showSideResult(meta.parentId, id);
        else visit(id);
      }).catch(report);
    };
    const settings = () => setPanel("settings");
    const contact = () => setPanel("advanced");
    const toggle = () => showSidebar(!leftOpen);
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
  }, [leftOpen, gazing, nebula]);
  async function locate(sessionId: string, messageId?: string, query?: string) {
    const ticket = ++navigation.current;
    try {
      const { meta, messages } = await api<SessionView>("/sessions/" + encodeURIComponent(sessionId));
      if (ticket !== navigation.current) return;
      if (messageId && !messages.some(m => m.id === messageId)) throw new Error(say("原消息已移除"));
      setKnowledge(undefined);
      if (meta.parentId) showSideResult(meta.parentId, sessionId);
      else visit(sessionId);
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
  const toggleSide = () => { if (sideOpen) { hideSide(); focusColumn("main"); } else void openSide().then(() => focusColumn("side")).catch(report); };
  // Where the code is: in its column, or in a tab of the side panel.
  const codeTab = codeLayout === "side" && sideOpen && Boolean(sideState?.tabs.find(({ key }) => key === sideState.active)?.code);
  const codePlace = codeLayout === "side" ? "side" as const : "code" as const;
  /** The next tab of the column with the focus, or of the code column, or of the side panel. */
  function turnTab(step: 1 | -1) {
    if (!selected) return;
    if ((codeOpen && currentColumn() !== "side") && codeState.active !== undefined) {
      const { files, active } = codeState;
      showCode(files[(files.indexOf(active!) + step + files.length) % files.length]);
      focusColumn("code");
    } else if (sideOpen && sideState) {
      const at = sideState.tabs.findIndex(({ key }) => key === sideState.active);
      updateSide(selected, (state) => ({ ...state, active: state.tabs[(at + step + state.tabs.length) % state.tabs.length].key }));
      focusColumn("side");
    }
  }
  /** The tab in front, by the same choice of column. A column without tabs goes too; the conversation always stays. */
  async function closeFront() {
    if (!selected) return;
    const inCode = codeOpen ? currentColumn() !== "side" : codeTab;
    if (inCode && codeState.active !== undefined) { await closeCodeFile(codeState.active); focusColumn(codePlace); }
    else if (inCode && codeOpen) { closeCode(selected); focusColumn("main"); }
    else if (sideOpen && sideState) { const last = sideState.tabs.length === 1; await closeTab(sideState.active); focusColumn(last ? "main" : "side"); }
  }
  /** The earlier conversations of the side panel: the menu of the one in front, or of the one beside the code or the changes. */
  async function showSideHistory() {
    if (sideOpen) await refreshAsides(); else await openSide();
    if (sideState?.tabs.some(({ key, changes, code }) => key === sideState.active && (changes || code))) {
      const beside = sideState.tabs.findLast(({ changes, code }) => !changes && !code);
      if (beside) updateSide(sideState.parent, (state) => ({ ...state, active: beside.key })); else newTab();
    }
    pressMenu("sideHistory");
  }
  const project = sessions.find(({ id }) => id === selected)?.projectPath;
  /** Whether a command has something to work on now. */
  function can(command: Command) {
    if (command === "nebula") return Boolean(nebula && !nebula.leaving);
    if (command === "changes") return Boolean(project);
    if (["code", "codeColumn", "terminal", "side", "sideColumn", "sideChat", "sideHistory", "files", "blankTab", "find", "messageUp", "messageDown"].includes(command)) return Boolean(selected);
    if (command === "main") return codeOpen;
    if (command === "run" || command === "source" || command === "dictate") return Boolean(document.querySelector(`[data-key="${command}"]`));
    if (command === "tabNext" || command === "tabPrevious") return Boolean((codeOpen && codeState.active !== undefined) || sideOpen);
    if (command === "tabClose") return codeOpen || sideOpen;
    return true;
  }
  /** What a shortcut or a line of the command panel does. */
  function perform(command: Command): void {
    if (!can(command)) return;
    switch (command) {
      case "nebula": (document.activeElement as HTMLElement | null)?.blur(); return setGazing(true);
      case "new": return select();
      case "settings": case "roles": return setPanel(command);
      case "collection": return setKnowledge({});
      case "specs": return setSpecLibrary(true);
      case "find": window.dispatchEvent(new Event("rymoux:find")); return;
      case "model": columnRoot(currentColumn() === "side" ? "side" : "main")?.querySelector<HTMLElement>(".model-pill")?.click(); return;
      case "sidebarColumn": showSidebar(true); return focusColumn("sidebar");
      case "mainColumn": setMainFolded(false); if (drawer) hideSide(); return focusColumn("main");
      case "codeColumn": if (!codeOpen && !codeTab) openCode(codeState.active); return focusColumn(codePlace);
      case "sideColumn": if (sideOpen) focusColumn("side"); else toggleSide(); return;
      case "messageUp": case "messageDown": return stepMessage(command === "messageUp" ? -1 : 1);
      case "tabNext": case "tabPrevious": return turnTab(command === "tabNext" ? 1 : -1);
      case "tabClose": void closeFront().catch(report); return;
      case "sideHistory": void showSideHistory().catch(report); return;
      case "run": case "source": case "attach": case "dictate": press(command); return;
      case "input": {
        // Selected code goes along (the editor answers); a question waiting for an answer comes before the composer.
        const quoted = !window.dispatchEvent(new Event("rymoux:quote-code", { cancelable: true }));
        if (full) setMainFolded(false);
        const ask = !quoted && [...document.querySelectorAll<HTMLElement>(".permission-actions button.primary")].find((node) => node.getClientRects().length);
        if (ask && document.activeElement !== ask) ask.focus(); else focusColumn(!quoted && currentColumn() === "side" ? "side" : "main");
        return;
      }
      case "files": {
        const open = columnRoot(codePlace)?.querySelector<HTMLElement>('[data-key="files"][aria-pressed="true"]');
        if (open) open.click(); else if (!codeOpen && !codeTab) openCode(codeState.active);
        return focusColumn(codePlace, !open);
      }
      case "blankTab": openCode(""); return focusColumn(codePlace);
      case "search": showSidebar(true); requestAnimationFrame(() => search.current?.focus()); return;
      case "sidebar": if (leftOpen && currentColumn() === "sidebar") focusColumn("main"); return showSidebar(!leftOpen);
      case "side": return toggleSide();
      case "code":
        if (codeOpen) closeCode(selected!); else if (codeTab) hideSide(); else { openCode(codeState.active); return focusColumn(codePlace); }
        return focusColumn("main");
      case "main": setMainFolded(!mainFolded); return focusColumn(mainFolded ? "main" : "code");
      case "terminal": {
        const on = codeOpen || codeTab;
        setTerminal(selected!, !(on && codeState.terminal));
        if (on && codeState.terminal) focusColumn(codePlace);
        if (!on) openCode(codeState.active);
        return;
      }
      case "sideChat": return newTab();
      case "changes": if (sideOpen && sideState?.tabs.find(({ key }) => key === sideState.active)?.changes) hideSide(); else void openChanges().catch(report); return;
      case "next": case "previous": {
        const id = neighbour(command === "next" ? 1 : -1, selected, sessions, collectProjects(sessions, projectSettings));
        if (id && id !== selected) { (document.activeElement as HTMLElement | null)?.blur(); select(id); }
      }
    }
  }
  useEffect(watchKeyboard, []);
  useEffect(() => {
    const showHelp = () => setHelp(true);
    function shortcut(event: KeyboardEvent) {
      const action = shortcutFor(event), target = event.target as HTMLElement;
      if (gazing) {
        if (!action && event.key !== "Escape") return;
        event.preventDefault();
        setGazing(false);
        focusColumn("main");
        if (!action || action === "nebula") return;
      }
      const typing = target.matches?.("textarea, input, select, [contenteditable=true]");
      // ⌃↩ is macOS's own key for a right click.
      if (event.ctrlKey && event.key === "Enter" && !event.metaKey && !event.altKey && !event.shiftKey && !typing && !covered() && target !== document.body) { event.preventDefault(); openMenu(target); return; }
      if ((event.key === "PageUp" || event.key === "PageDown") && (target.closest?.(".composer") || target === document.body) && !covered()) { event.preventDefault(); turnPage(event.key === "PageUp" ? -1 : 1); return; }
      if (!action) return;
      // The editor's own use of the key (a second cursor above or below), and moving to the start or end of what is being written.
      if (event.altKey && event.defaultPrevented) return;
      const stepping = action === "messageUp" || action === "messageDown";
      if (stepping && (covered() || currentColumn() === "code" || (typing && (target as HTMLTextAreaElement).value))) return;
      event.preventDefault();
      if (event.repeat && !stepping) return;
      if (covered()) { if (action === "tabClose" || (action === "sideHistory" && document.querySelector(".menu"))) uncover(); return; }
      if (action === "help") setHelp(true); else perform(action);
    }
    const closing = () => { if (covered()) uncover(); else perform("tabClose"); };
    // The right ⌥ by itself, which only the Mac app can tell from the start of a shortcut (RightOption.swift).
    const dictate = () => { if (!covered() && !gazing) perform("dictate"); };
    window.addEventListener("rymoux:dictate", dictate);
    window.addEventListener("rymoux:close", closing);
    window.addEventListener("rymoux:collaboration", toggleSide);
    window.addEventListener("rymoux:shortcuts", showHelp);
    window.addEventListener("keydown", shortcut);
    return () => { window.removeEventListener("rymoux:dictate", dictate); window.removeEventListener("rymoux:close", closing); window.removeEventListener("rymoux:collaboration", toggleSide); window.removeEventListener("rymoux:shortcuts", showHelp); window.removeEventListener("keydown", shortcut); };
  }, [sideOpen, selected, sides, sessions, sidebar, leftOpen, projectSettings, codes, codeLayout, mainFolded, nebula, gazing, drawer]);

  const projects = collectProjects(sessions, projectSettings);
  async function patchSession(id: string, fields: object) {
    await api("/sessions/" + id, "PATCH", fields);
    window.dispatchEvent(new CustomEvent("rymoux:reload", { detail: id }));
    await refreshSessions();
  }
  async function removeSession(session: SessionSummary) {
    const { files = 0, bytes = 0, used } = session.folder ? await api<{ files?: number; bytes?: number; used?: boolean }>("/sessions/" + session.id + "/folder?used=1") : {};
    let trash = false;
    if (!await askConfirm({ title: say("删除「{title}」？", { title: titled(session.title) }), danger: true, confirm: say("删除"), message: <>
      {say("会话记录会被永久删除，无法恢复。")}
      {files > 0 && !session.cwd && <div>{say("这个会话没有工作目录，不勾选的话，它的文件会一起永久删除。")}</div>}
      {files > 0 && <div><label><input type="checkbox" onChange={(event) => { trash = event.currentTarget.checked; }} />{" "}{say("同时把会话文件移到废纸篓（{count} 个，{size}）", { count: files, size: sizeText(bytes) })}</label></div>}
      {used && <div>{say("其他会话也提到了这里的文件。")}</div>}</> })) return;
    await api("/sessions/" + session.id + (trash ? "?files=1" : ""), "DELETE");
    if (session.id === selected) select();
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
      if (action === "detach" ? !await askConfirm({ title: say("解除文件夹关联？"), confirm: say("解除关联"),
        message: <>{sayWith("会话将移至未分组，原文件夹和其他文件保留。{location}", { location })}<MoveNote preview={await movePreview(session.id, "")} /></> }) : !await confirmMove(session.id, destination!)) return;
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
    const preview = action === "move" || action === "detach" ? await api<MovePreview>("/projects/folder", "POST", { path: source, action, destination, members, preview: true }) : undefined;
    if (action === "move" && !await askConfirm({ title: say("更换项目文件夹？"), confirm: say("更换"),
      message: <>{say("{count}将关联到下列目录，已有项目会合并。原文件夹和项目自己的文件保留。", { count })}<div style={{ overflowWrap: "anywhere" }}>{destination}</div><MoveNote preview={preview!} /></> })) return;
    if (action === "detach" && !await askConfirm({ title: say("解除项目文件夹关联？"), confirm: say("解除关联"),
      message: <>{sayWith("{count}将移至未分组。项目从列表移除，原文件夹和项目自己的文件保留。{location}", { count, location })}<MoveNote preview={preview!} /></> })) return;
    if (trash && !await askConfirm({ title: say("将整个文件夹移到废纸篓？"), danger: true, confirm: say("移到废纸篓"),
      message: sayWith("{location}包括所有子目录和与会话无关的文件。{count}{value}", { location, count, value: action === "delete" ? say("将永久删除。") : say("将保留并移至未分组。") }) })) return;
    setProjectSettings(await api<Record<string, ProjectDisplay>>("/projects/folder", "POST", {
      path: source, action: action === "delete" && trash ? "deleteAndTrash" : action,
      destination, members, sessionId: session?.id, confirmPath: trash ? source : undefined,
    }));
    if (action === "delete") {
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
    move: (session, path) => void confirmMove(session.id, path).then((ok) => ok ? patchSession(session.id, { cwd: path }) : undefined).catch(report),
    showFiles: (session) => void api("/sessions/" + session.id + "/folder", "POST", { action: "show" }).catch(report),
    remove: (session) => void removeSession(session).catch(report),
  };

  const sidebarButton = <button type="button" className="icon-button" aria-controls="session-sidebar" aria-expanded={leftOpen}
    aria-label={leftOpen ? say("隐藏侧边栏") : say("显示侧边栏")} title={(leftOpen ? say("隐藏侧边栏") : say("显示侧边栏")) + "（⌘B）"} onClick={() => showSidebar(!leftOpen)}><Icon name="panel" /></button>;
  const leading = !leftOpen && <>{sidebarButton}
    <button type="button" className="icon-button" aria-label={say("新会话")} title={say("新会话（⌘N）")} onClick={() => select()}><Icon name="compose" /></button></>;
  const sideButton = <>
    {selected && <ActivityButton session={selected} runtimes={status?.runtimes ?? []} open={activityOpen} setOpen={setActivityOpen} activity={activity} report={report}
      openCode={openCode} openWorker={showSideResult} openChanges={(parent, scope) => { select(parent); void openChanges(scope).catch(report); }} />}
    {selected && (editing ? <button type="button" className="ai-editing" title={say("AI 正在改文件。点击查看代码（只能看）")} onClick={() => codeOpen ? closeCode(selected) : openCode()}><RunMark state="running" /><span>{say("AI 操作中")}</span></button>
      : <button type="button" className={"icon-button" + (codeOpen ? " on" : "")} aria-label={say("代码")} aria-pressed={codeOpen} title={(codeOpen ? say("合上代码栏") : say("打开代码栏")) + "（⌘J）"} onClick={() => codeOpen ? closeCode(selected) : openCode()}><Icon name="code" /></button>)}
    {!sideOpen && selected && <button type="button" className="icon-button" aria-label={say("打开协作侧栏")}
      title={say("协作侧栏（⌘.）")} onClick={() => void openSide().catch(report)}><Icon name="side" /></button>}
  </>;
  return <div ref={app} className={"app" + (leftOpen ? "" : " sidebar-hidden") + (split ? " split" : "") + (full ? " main-folded" : "") + (drawer ? " drawer" : "") + (resizing ? " resizing" : "") + (nebula ? " with-nebula" : "") + (gazing ? " gazing" : "")}
    data-narrow-main={windowWidth - leftTrack - codeTrack - sideTrack <= 560 || undefined}
    style={{ gridTemplateColumns: full ? `${leftTrack}px 0px minmax(0, 1fr) ${sideTrack}px` : `${leftTrack}px minmax(0, 1fr) ${codeTrack}px ${sideTrack}px` }}>
    <aside className="sidebar" id="session-sidebar" inert={!leftOpen || gazing} aria-hidden={!leftOpen}>
      <div className="sidebar-inner" onKeyDown={(event) => {
        const target = event.target as HTMLElement;
        // A menu opened from here is elsewhere on the page, but its keys arrive here too.
        if (!event.currentTarget.contains(target)) return;
        if (walk(event, event.currentTarget, "button:not(.nav-more, .nav-add, .icon-button), input")) return;
        fold(event, (node) => node.closest(".project")?.querySelector<HTMLElement>(".project-row .nav-main"));
        // Opening a conversation from here goes on in its composer.
        if (event.key === "Enter" && !event.ctrlKey && target.closest(".session")) focusColumn("main");
        if (event.key === "Escape" && !(target as HTMLInputElement).value) focusColumn("main");
      }}>
        <div className="sidebar-top">
          <span className="brand"><img src={appIcon} alt="" />Rymoux</span>
          {sidebarButton}
        </div>
        <button type="button" className="nav-row new-chat" onClick={() => select()}><span className="new-chat-icon"><Icon name="compose" size={16} /></span>{say("新会话")}</button>
        <label className="nav-row search"><Icon name="search" size={15} />
          <input ref={search} aria-label={say("搜索会话")} type="search" placeholder={say("搜索全部对话")} value={query} onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Escape") { setQuery(""); event.currentTarget.blur(); } }} />
          <kbd>⌘K</kbd>
        </label>
        <button type="button" className="nav-row" onClick={() => setKnowledge({})}><Icon name="book" size={15} />{say("收藏")}</button>
        <button type="button" className="nav-row" onClick={() => setSpecLibrary(true)}><Icon name="spec" size={15} />{say("规范")}</button>
        {query.trim() ? <HistorySearch key={query.trim()} query={query.trim()} jump={locate} openCard={(card) => setKnowledge({ card })} sessions={sessions} sideHistory={asides} /> :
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
    {nebula && <NebulaView key={"nebula-" + nebula.turn} nebula={nebula.item} leaving={nebula.leaving} alone={gazing} gone={() => setNebula(undefined)} />}
    {past && <NebulaView key={"nebula-" + past.turn} nebula={past.item} leaving alone gone={() => setPast(undefined)} />}
    {gazing && <p className="nebula-hint" role="status">{say("⌘N 换一片星云，Esc 返回")}</p>}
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
      refreshStatus={refreshStatus} refreshSessions={async () => { await refreshSessions(); }} onSelect={select} onCreated={(id) => { begun.current = id; select(id); }} onProjectRoles={setProjectRoles} away={gazing}
      {...quoteProps("new")} draftKey="new" manageRoles={() => setPanel("roles")} recent={sessions.filter((item) => !item.empty && !item.worker)}
      leading={leading} trailing={sideButton} covered={drawer && sideOpen} />}
    {codeOpen && !full && handle("code", () => { setCodeWidth(code.initial); writePreference("codeWidth", String(code.initial)); })}
    {codeShown && <aside className={"code-pane" + (codeOpen ? "" : " closing")} aria-label={say("代码栏")} inert={!codeOpen} onAnimationEnd={(event) => { if (event.target === event.currentTarget && !codeOpen) setClosing(undefined); }}>{codePane()}</aside>}
    {split && handle("side", () => { setSideWidth(side.initial); writePreference("sideWidth2", String(side.initial)); })}
    {drawer && <button type="button" className="scrim" style={{ left: leftTrack }} aria-label={say("关闭协作侧栏")} onClick={hideSide} />}
    <aside className={"side-pane" + (sideOpen ? " open" : "")} style={drawer ? { width: drawerWidth } : undefined} aria-label={say("协作侧栏")} inert={!sideOpen} aria-hidden={!sideOpen}>
      {sideState && (() => {
        const parent = sessions.find(({ id }) => id === sideState.parent);
        const history = asides.filter(({ parentId }) => parentId === sideState.parent);
        // Asides of the project's other conversations: going to one goes to its conversation.
        const others = asides.flatMap((aside) => {
          const from = sessions.find(({ id }) => id === aside.parentId);
          return !from || from.id === sideState.parent || aside.worker || aside.empty || from.projectPath !== parent?.projectPath ? [] : [{ aside, from: titled(from.title), open: () => showSideResult(from.id, aside.id) }];
        });
        const tabs = <div className="side-tabs" role="tablist" aria-label={say("侧栏会话")}>
          {sideState.tabs.map((tab) => {
            const summary = history.find(({ id }) => id === tab.id);
            const active = tab.key === sideState.active;
            return <div key={tab.key} role="tab" aria-selected={active} tabIndex={0} className={"side-tab" + (active ? " active" : "")} title={(summary && titled(summary.title)) ?? say("新对话")}
              onClick={() => updateSide(sideState.parent, (state) => ({ ...state, active: tab.key }))}
              onKeyDown={(event) => { if (event.key === "Enter") updateSide(sideState.parent, (state) => ({ ...state, active: tab.key })); }}
              onContextMenu={(event) => {
                event.preventDefault();
                if (!tab.id) return;
                updateSide(sideState.parent, (state) => ({ ...state, active: tab.key }));
                window.dispatchEvent(new CustomEvent("rymoux:tab-menu", { detail: { id: tab.id, x: event.clientX, y: event.clientY } }));
              }}>
              {tab.changes || tab.code ? <Icon name={tab.code ? "code" : "diff"} size={13} /> : <span className="agent-dot" style={{ background: agentColour(summary?.runtimeId) }} />}
              <span className="side-tab-label">{tab.code ? say("代码") : tab.changes ? tab.changes.message ? say("本轮改动") : say("改动") : (summary && titled(summary.title)) ?? say("新对话")}</span>
              <RunMark state={runState(tab.id)} />
              <button type="button" aria-label={say("关闭标签")} title={say("关闭（结束它的 Agent 进程，记录保留）") + (active ? "（⌘W）" : "")} onClick={(event) => { event.stopPropagation(); void closeTab(tab.key).catch(report); }}><Icon name="close" size={12} /></button>
            </div>;
          })}
          <button type="button" className="icon-button side-new" aria-label={say("新建侧栏标签")} title={say("新建侧栏标签")} onClick={newTab}><Icon name="plus" size={15} /></button>
        </div>;
        return sideState.tabs.map((tab) => <div key={tab.key} className="side-tab-pane" hidden={tab.key !== sideState.active} inert={tab.key !== sideState.active}>
          {tab.code ? codePane(tabs, hideSide) : tab.changes ? <ChangesPanel sessionId={sideState.parent} message={tab.changes.message} header={tabs} hide={hideSide}
            repoRoot={parent?.worktree?.repoRoot ?? parent?.projectPath} onRemoved={() => { void refreshSessions().catch(report); window.dispatchEvent(new CustomEvent("rymoux:reload", { detail: sideState.parent })); }} /> : <SessionPane target={target?.sessionId === tab.id ? target : undefined} key={tab.id ?? "draft-" + tab.key} sessionId={tab.id} visible={sideOpen && tab.key === sideState.active} status={status} roles={roles}
            refreshStatus={refreshStatus} refreshSessions={async () => { await refreshAsides(); }} manageRoles={() => setPanel("roles")}
            onSelect={(id) => updateSide(sideState.parent, (state) => ({ ...state, tabs: state.tabs.map((item) => item.key === tab.key ? { ...item, id } : item) }))}
            initialDirectory={parent?.cwd ?? ""}
            collaboration={{ parentId: sideState.parent, parentTitle: titled(parent?.title ?? ""), parentRuntime: parent?.runtimeId, history, others, project: Boolean(parent?.projectPath),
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
    {help && <Commands can={can} run={perform} close={() => setHelp(false)} />}
    {panel && <div className="modal" onMouseDown={(event) => { if (event.target === event.currentTarget) setPanel(undefined); }} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setPanel(undefined); } }}>
      {panel && panel !== "roles" ? <SettingsPanel key={panel} initialTab={panel === "settings" ? "general" : panel} contact={status?.contact} runtimes={status?.runtimes ?? []} busy={Boolean(status?.locked || status?.sideLocked)} close={() => setPanel(undefined)} refresh={refreshStatus} report={report} />
        : <RoleEditor roles={roles} projectRoles={projectRoles} refresh={refreshRoles} close={() => setPanel(undefined)} report={report} />}
    </div>}
    {specLibrary && <SpecLibrary close={() => setSpecLibrary(false)} />}
    {knowledge && <KnowledgePanel card={knowledge.card} close={() => setKnowledge(undefined)} locate={locate} />}
    {memory && <MemoryPanel project={memory} close={() => setMemory(undefined)} />}
    <DialogHost />
  </div>;
}
