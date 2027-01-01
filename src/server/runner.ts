import { agent } from "./agents/index.js";
import { dshMode } from "./agents/harness.js";
import { areaDirectory, prepareArea } from "./sessionArea.js";
import { CodexRuntime } from "./codex.js";
import { titleFrom } from "./title.js";
import { keep, overlapping, snapshot as versionOf, turnChanges, versionStore, type ConcurrentEdits, type VersionStore } from "./versions.js";
import { codeFile, resultFile } from "./codeFiles.js";
import { EventEmitter } from "node:events";
import { realpath } from "node:fs/promises";
import { isAbsolute, join, sep } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileSnapshot, writtenElsewhere, figureSnapshot, gitOverview, involvedPaths, transcriptPath, turnFigures, turnFiles, writeTranscript } from "./conversation.js";
import { buildHandoff, editsNote, nativeHistory, reportLabel, requestBlock, sinceLast } from "./handoff.js";
import { academicWriting, loadProject, projectMemory, rulesCarryFigures, rulesMtime } from "./project.js";
import { allowOnce, isFigureWork } from "./figureWork.js";
import { modelEffort, supportedChoices, effectiveMode, modeOption, unsafeMode, writesFiles } from "./modes.js";
import { record, type Store } from "./store.js";
import { historyGuidance, plainHistoryGuidance, rxGuidance } from "./delegateText.js";
import { system } from "../system/index.js";
import { overlayTree, normalizePath, within } from "./workspace.js";
import { activeSpecs, listSpecs, specBlock } from "./specs.js";
import type { AgentHost, Attachment, DelegationNote, Message, Permission, RunEvent, Runtime, RuntimeBinding, RuntimeConfig, RuntimeFactory, SessionKind, SessionMeta, ToolActivity, TurnInput, TurnStatus, TurnUsage, UserEdit } from "./types.js";

// The academic writing requirements: a project switch, fixed per session (see SessionMeta.replyRules).
const academicLayout = "学术正文紧凑，用户指定格式优先。保留符号、条件、依据、关键步骤和引用。短式行内写，长推导用 aligned 拆行，逐行编号用 align*，不要在 aligned 中用 \\tag。";
const tableMath = "表格里的公式不要用 |，用 \\lvert \\rvert、\\langle \\rangle。";
const proactiveFigures = "有助理解时要主动画图，随文展示。";
const inkGuidance = "少量短语可用 :key[结论]、:term[术语]、:ok[已核对]、:warn[注意]。";
const layerGuidance = "长答用折叠块隐藏细节，格式为三行：\n:::detail[一句话结论]\n依据或推导\n:::\n不嵌套，正文保留结论、关键公式、决定和问题。";
const fileScope = "查找和搜索只在当前工作目录内进行，禁止遍历主目录。外部只访问用户明确指定的路径本身。引用代码用 `相对路径:行号`。重算覆盖同名结果，用户要求保留时除外。缺依赖先说明，仅用项目环境，不改系统。";
function figureFormats(files: boolean, area?: string) {
  const inline = "画法：示意图用 svg 代码块，流程图用 mermaid。";
  if (!files) return inline;
  const path = area ? area + "/figures/" : "figures/out/";
  return inline + "精确图用 matplotlib 或 TikZ，随文引用 ![说明](" + path + "文件名.svg)。";
}

interface InFlight {
  sessionId: string; text: string; tools: ToolActivity[]; permissions: Permission[];
  phase: "starting" | "thinking"; startedAt: number; thought: string; waitingForTool?: string;
  /** Number of events emitted for the session so far; a client applies deltas only on top of the matching state. */
  seq?: number;
}
/** What the sidebar shows for a session that has a turn in flight; `delegates` counts its running workers. */
export type Activity = Record<string, { state: "running" | "permission"; parentId?: string; delegates?: number; worker?: boolean; editing?: boolean }>;
/** Who an agent process serves. Workers are the side sessions a delegate call opens. */
export type AgentRole = "main" | "side" | "worker";
/** What a worker may do; Rymoux answers its permission requests by these rules and never asks the user. */
export interface WorkerPolicy { item: string; writes: string[]; web: boolean; label: string }
export interface Hosts {
  /** What to attach to a new agent process. `key` routes that process's delegate calls back to the turn it runs. */
  prepare(key: string, config: RuntimeConfig, role: AgentRole, session: { id: string; policy?: WorkerPolicy }): { config: RuntimeConfig; host?: AgentHost };
  /** Whether main agents on this runtime get the delegation tools (and their guidance). */
  delegates(config: RuntimeConfig): boolean;
}
/** Delegation's part in every turn: locks other sessions must respect, remembered MCP approvals, and what a main turn
 * received from its workers (for its reply and its change record). */
export interface TurnHooks {
  stopScheduling(): void;
  finishWrites(): Promise<void>;
  lockedBy(folder: string, paths: string[], sessionId: string): string | undefined;
  touched(folder: string, paths: string[], sessionId: string): void;
  remembered(folder: string, runtimeId: string, mcp: { server: string; tool: string }): boolean;
  remember(folder: string, runtimeId: string, mcp: Grant): Promise<void>;
  guide(meta: SessionMeta): Promise<string>;
  delivered(sessionId: string): { notes: DelegationNote[]; overlay: { tree: string; paths: string[] }[] };
}
const editKinds = new Set(["edit", "delete", "move"]);
const secretFile = /(^|\/)(\.env(\.[^/]*)?|[^/]*\.pem|[^/]*\.key|[^/]*\.p12|id_[a-z0-9]+(\.pub)?|\.npmrc|\.netrc|credentials(\.json)?)$/i;
const webTool = /web.?search|web.?fetch|read.?url|search.?web|fetch.?url|browse|google.?search/i;
/** Rymoux's answer to a worker's permission request, by its policy. */
export function judge(policy: WorkerPolicy, folder: string | string[], permission: Permission): { allow: boolean; reason: string } {
  const name = [permission.mcp && permission.mcp.server + ":" + permission.mcp.tool, permission.title].filter(Boolean).join(" ");
  if (permission.kind === "fetch" || webTool.test(name)) {
    return policy.web ? { allow: true, reason: "联网" } : { allow: false, reason: "这项任务不能联网" };
  }
  if (permission.mcp) return { allow: false, reason: "worker 不能用第三方 MCP 工具" };
  const paths = (permission.paths ?? []).map((path) => normalizePath(folder, path));
  if (permission.kind === "read" || permission.kind === "search") {
    return policy.web && paths.some((path) => path !== undefined && secretFile.test(path))
      ? { allow: false, reason: "能联网的 worker 不读密钥文件" } : { allow: true, reason: "读取" };
  }
  if (editKinds.has(permission.kind ?? "")) {
    const inside = paths.length > 0 && paths.every((path) => path !== undefined && within(path, policy.writes));
    return inside ? { allow: true, reason: "可改范围内" } : { allow: false, reason: policy.writes.length ? "只能改 " + policy.writes.join("、") : "这是只读任务" };
  }
  if (permission.kind === "execute") {
    // rx-wrapped and shell-wrapped commands are looked through; Git state and recursive deletes stay out of reach.
    const refused = system.review(permission.command ?? permission.title);
    return refused ? { allow: false, reason: refused } : { allow: true, reason: "运行命令" };
  }
  return { allow: false, reason: "worker 不能做这类操作" };
}
const optionOf = (permission: Permission, kind: "allow_once" | "reject_once") => permission.options.find((option) => option.kind === kind);
/** The extra choice on an MCP permission card: answered "allow once" now and from then on. */
type Grant = { server: string; tool: string; expires?: number };
function grantFor(permission: Permission, cwd: string): Grant | "read" | undefined {
  const rule = system.projectCommand;
  if (!rule) return permission.mcp;
  if (permission.command) {
    const dir = (permission.input as {cwd?: unknown} | undefined)?.cwd;
    if (typeof dir === "string" && system.key(dir) !== system.key(cwd)) return;
    const decision = rule(cwd, permission.command);
    if (decision === "read") return "read";
    if (decision === "ask") return;
    return { server: "", tool: permission.command, expires: decision === "day" ? Date.now() + 86_400_000 : undefined };
  }
  if (permission.mcp?.server && permission.mcp.tool) return { ...permission.mcp, expires: Date.now() + 86_400_000 };
}

export const rememberOption = { optionId: "rymoux-remember", name: "以后都允许", kind: "allow_always" };
interface Running extends InFlight {
  titleLine?: string;
  title?: string;
  /** This turn names the conversation again. */
  retitle?: boolean;
  parentId?: string;
  usage?: TurnUsage;
  runtime?: Runtime; nativeId?: string;
  kind: SessionKind;
  cwd?: string; cwds: string[]; writes: boolean; autoFigures: boolean; localReadOnly?: boolean;
  runtimeId?: string; worker: boolean; delegatedBy?: string; policy?: WorkerPolicy;
  delegations: DelegationNote[];
  toolPaths: Set<string>;
  /** Paths the agent's own edit tools wrote, for documents it delivers outside its working folder; `edited`: the same,
   * relative to the working folder, for keeping conversations in one folder off each other's files. */
  written: Set<string>; edited: Set<string>;
  /** Keep the other turns' edit evidence even after those turns finish. */
  peers?: ConcurrentEdits[]; editPaths?: Map<string, string[]>; commandCalls?: Set<string>; handEdits?: Set<string>;
  /** The turn has changed files (not only asked to): the page puts the code column away. `editCalls`: its edit tool calls. */
  editing?: boolean; editCalls: Set<string>;
  label: string; warnedNeighbours?: boolean;
  interrupted?: boolean;
  stopped: boolean; forced: boolean; finishing?: boolean; timer?: ReturnType<typeof setTimeout>;
  finished?: Promise<void>;
}
// Commands have no reliable list of outputs. Count only those running at the start of
// the overlap or reported since then, without retaining another conversation's text.
function observeEdits(other: Running): ConcurrentEdits {
  const commands = other.commandCalls ??= new Set<string>(), count = commands.size;
  const running = other.tools.some(({ id, status }) => commands.has(id) && !["completed", "failed"].includes(status));
  return { cwd: other.cwd!, edited: other.edited, get unscoped() { return running || commands.size > count; } };
}
// In shared folders an mtime alone does not identify who wrote a file. Keep
// dedicated output folders and completed edits, never a neighbour's or a hand edit.
function deliveryFilter(turn: { cwd?: string; peers?: ConcurrentEdits[]; handEdits?: Set<string> }, area?: string, edited: string[] = []) {
  const root = turn.cwd!;
  const folder = system.key(join(root, "rymoux-files")) + "/";
  const own = area && system.key(join(root, area)) + "/";
  const mine = new Set(edited.map(path => system.key(join(root, path))));
  return (path: string) => {
    if (!system.turnReview) return true;
    const file = system.key(isAbsolute(path) ? path : join(root, path));
    if (turn.handEdits?.has(file)) return false;
    const privateFile = own && file.startsWith(own);
    if (file.startsWith(folder) && !privateFile && !file.startsWith(folder + "shared/")) return false;
    return !turn.peers?.some(peer => overlapping(peer.cwd, file) &&
      ((!privateFile && (peer.unscoped || !mine.has(file))) || [...peer.edited].some(other => system.key(join(peer.cwd, other)) === file)));
  };
}
interface LiveBinding { id: string; runtime: Runtime }
interface TurnUpdate {
  supersede?: string[]; reuse?: Message; options?: Record<string, string | boolean>; freshNative?: boolean;
  /** A worker turn: the main session that delegated it, its policy, and what goes before the message in a new or a
   * continued CLI session (`task`: the original task, resent if the CLI session had to start over). */
  worker?: { delegatedBy: string; opening: string; followUp: string; task: string; policy: WorkerPolicy };
  /** A message Rymoux writes for the user (delegation results). */
  origin?: Message["origin"];
  /** Specs sent with this message only. */
  specs?: string[];
  /** Hand edits that went with the message this one replaces. */
  edits?: UserEdit[];
  /** The code column shared with this message. */
  view?: { active?: string; text: string };
}

export class Conflict extends Error {}
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

const titlePrefix = "RYMOUX_TITLE:";
/** The title line in a reply's text so far: the text before it, the title and what follows. Without a whole line yet,
 *  `rest` is what must wait because it is, or may become, the title line. */
function splitTitle(text: string): { before: string; title?: string; rest: string } {
  const match = /(?<!`)RYMOUX_TITLE[:：]/.exec(text);
  if (match) {
    const before = text.slice(0, match.index), from = match.index + match[0].length;
    const end = text.indexOf("\n", from);
    if (end < 0) return { before, rest: text.slice(match.index) };
    return { before, title: titleFrom(text.slice(from, end).trim().replace(/^[*_`“「《"]+/, "")), rest: text.slice(end + 1) };
  }
  for (let length = Math.min(titlePrefix.length - 1, text.length); length > 0; length--) {
    if (titlePrefix.startsWith(text.slice(-length))) return { before: text.slice(0, -length), rest: text.slice(-length) };
  }
  return { before: text, rest: "" };
}
const titleHead = "仅这一次，回复首行先输出 RYMOUX_TITLE: 会话标题，然后换行写正文。";
const titleRules = "遇到引用、核对或转发时提取材料本身的主题，不用任务指令作标题。首词必须是具体主题名词或专有名词，简明扼要，通常 6–12 字，最多 16 个字符。例：康普顿散射截面推导。有网页、视频或文件时按其内容的主题命名，不用网址或文件名；要先打开才知道主题时，打开之前的说明里不写标题，看完后、正文之前再单独一行输出。不要以动词、问句或客套话开头，不用 Markdown、引号或句末标点。后续轮次只写正文。";
const titleGuidance = titleHead + "主会话和侧栏会话都要概括本次内容。" + titleRules;
/** New conversations only (see replyRules): one that began without it keeps the instructions its agent already has. */
const languageRule = "语言：回复、会话标题和折叠标题都使用用户消息的语言。";
/** The first name is made before there is much to name; by the third turn the subject is known. */
const retitleTurn = 3;
const retitleGuidance = (title: string) => titleHead + "对话已经进行了几轮，现在的名字是「" + title + "」。按到目前为止的整段对话重新概括主题，让人只看名字就能认出谈了什么；现在的名字已经准确时原样输出。" + titleRules;

export class Runner {
  // Session IDs are unique across main conversations and side tabs.
  private cacheWrite = Promise.resolve();
  private interruptions = new Map<string, { key: string; decide: (send: boolean) => void }>();
  private active = new Map<string, Running>();
  private scripts = new Set<{ cwd: string; peers: ConcurrentEdits[]; handEdits: Set<string>; evidence: ConcurrentEdits }>();

  /** Keep overlapping script runs in the same attribution window as agent turns. */
  watchRun(cwd: string, area?: string) {
    const evidence = { cwd, edited: new Set<string>(), unscoped: true };
    const run = { cwd, peers: [] as ConcurrentEdits[], handEdits: new Set<string>(), evidence };
    if (system.turnReview) {
      for (const other of this.active.values()) {
        if (!other.cwd || !overlapping(other.cwd, cwd)) continue;
        run.peers.push(observeEdits(other));
        (other.peers ??= []).push(evidence);
      }
      for (const other of this.scripts) if (overlapping(other.cwd, cwd)) {
        run.peers.push(other.evidence);
        other.peers.push(evidence);
      }
      this.scripts.add(run);
    }
    return { accept: deliveryFilter(run, area), close: () => this.scripts.delete(run) };
  }
  private bindings = new Map<string, LiveBinding>();
  private runtimes = new Map<string, Runtime>();
  private events = new EventEmitter();
  private failures = new Map<string, string>();

  private agentKeys = new Map<string, Runtime>();
  hooks?: TurnHooks;
  /** Told which result files a turn wrote (`created`: that were not there before), and whether it wrote code. */
  made?: (folder: string, made: string[], created: (path: string) => boolean, code: boolean, meta: SessionMeta) => Promise<unknown>;
  /** Ends what else runs for the page when the server closes. */
  closing?: () => void;
  /** The hand edits of a folder that a conversation has not been told about. */
  news?: (folder: string, since: number | undefined, meta: SessionMeta) => Promise<{ seq: number; edits: UserEdit[] }>;
  constructor(private store: Store, private factory: RuntimeFactory, private cancelDeadline = 10_000, private hosts?: Hosts) {}
  get busy() { return this.active.size !== 0; }
  isBusy(kind: SessionKind = "main") { return [...this.active.values()].some(entry => entry.kind === kind); }
  isRunning(id: string) { return this.active.has(id); }
  isForceStopping(id: string) { return this.active.get(id)?.forced === true; }
  currentTitle(id: string) { return this.active.get(id)?.title; }
  forget(id: string) { for (const key of this.bindings.keys()) if (key.startsWith(id + ":")) this.bindings.delete(key); }
  failure(id: string) { return this.failures.get(id); }
  clearFailure(id: string) { this.failures.delete(id); }
  options(id: string, kind: SessionKind = "main") {
    return [...this.runtimes.entries()].find(([key, runtime]) => key.startsWith(kind + ":") && key.endsWith(":" + id) && runtime.options?.length)?.[1].options ?? [];
  }

  // Each CLI process has a single stream and cancellation target. Reuse idle processes, so
  // the number of main processes follows peak concurrency rather than the number of chats.
  private acquire(active: Running, config: RuntimeConfig) {
    let key = "side:" + active.sessionId + ":" + config.id;
    if (active.kind === "main") {
      const occupied = new Set([...this.active.values()].map(entry => entry.runtime));
      const previous = this.bindings.get(active.sessionId + ":" + config.id)?.runtime;
      if (previous?.alive && !occupied.has(previous)) return previous;
      for (let i = 0; ; i++) {
        key = "main:" + i + ":" + config.id;
        const candidate = this.runtimes.get(key);
        if (!candidate || !occupied.has(candidate)) break;
      }
    }
    const runtime = this.runtimes.get(key);
    if (runtime?.alive) return runtime;
    for (const [agentKey, value] of this.agentKeys) if (value === runtime) this.agentKeys.delete(agentKey);
    const agentKey = randomUUID();
    const prepared = this.hosts?.prepare(agentKey, config, active.worker ? "worker" : active.kind, { id: active.sessionId, policy: active.policy }) ?? { config };
    const created = this.factory(prepared.config, event => this.receive(created, event), prepared.host);
    this.agentKeys.set(agentKey, created);
    this.runtimes.set(key, created);
    return created;
  }

  /** The turn that the agent process holding `key` is running: one process runs at most one turn at a time. */
  caller(key: string) {
    const runtime = this.agentKeys.get(key);
    const active = runtime && [...this.active.values()].find((entry) => entry.runtime === runtime);
    return active && { sessionId: active.sessionId, kind: active.kind, worker: active.worker, runtimeId: active.runtimeId, cwd: active.cwd };
  }
  /** Resolves when the session's current turn (if any) has been recorded. */
  async finished(id: string) { await this.active.get(id)?.finished?.catch(() => {}); }
  /** A delegate call in a main turn: a row in its activity list and a note on its reply. */
  delegated(parentId: string, title: string, note: DelegationNote) {
    const active = this.active.get(parentId);
    if (!active) return;
    active.delegations.push(note);
    const tool = { id: "delegate-" + randomUUID(), title, status: "completed" };
    active.tools.push(tool);
    this.emit(parentId, { type: "tool", ...tool });
  }
  /** Sends an event that is not part of any turn (delegation progress) to the session's listeners and the page. */
  announce(id: string, event: RunEvent) { this.emit(id, event); }
  /** Sessions with a turn running in `cwd` (a real path). */
  sessionsIn(cwd: string) {
    return [...this.active.values()].filter((entry) => entry.cwd && (system.turnReview ? overlapping(entry.cwd, cwd) : entry.cwd === cwd))
      .map(({ sessionId }) => sessionId);
  }
  /** Include an edit made through the page in the diff, but not in the agent's default undo. */
  userEdited(file: string) {
    if (!system.turnReview) return;
    for (const run of this.scripts) if (overlapping(run.cwd, file)) run.handEdits.add(system.key(file));
    for (const active of this.active.values()) {
      if (active.cwd && overlapping(active.cwd, file)) (active.handEdits ??= new Set()).add(system.key(file));
    }
  }
  /** The session's current turn's working folder and runtime, while one runs. */
  turnOf(id: string) {
    const active = this.active.get(id);
    return active && { cwd: active.cwd, runtimeId: active.runtimeId, worker: active.worker, delegatedBy: active.delegatedBy };
  }

  // Several conversations may change the same folder at once (UX14). They are kept apart by file: a file that another
  // running conversation has changed in its current turn is not changed here (an edit that asks first is refused; one
  // that does not ask is reported). A main session and its own workers are kept apart by the delegation locks.
  private family(entry: Running) { return entry.delegatedBy ?? entry.sessionId; }
  private neighbours(active: Running) {
    return [...this.active.values()].filter((other) => other !== active && other.writes && other.cwd === active.cwd && this.family(other) !== this.family(active));
  }
  private checkWriter(active: Running) {
    if (!active.writes || active.warnedNeighbours) return;
    const others = this.neighbours(active);
    if (!others.length) return;
    active.warnedNeighbours = true;
    this.emit(active.sessionId, { type: "warning", message: "「" + others.map(({ label }) => label).join("」「") + "」也在修改这个目录。它这一轮改过的文件，这边不会再改；要完全隔开，可以给新会话开工作树。" });
  }
  /** The running conversation, other than `active`'s family, that changed one of `paths` (relative) in this turn. */
  private editedBy(active: Running, paths: string[]) {
    return this.neighbours(active).find((other) => paths.some((path) => other.edited.has(path)));
  }

  snapshot(id: string): InFlight | undefined {
    const active = this.active.get(id);
    if (!active) return;
    return {
      sessionId: active.sessionId, text: active.text, seq: this.seqs.get(id) ?? 0,
      phase: active.phase, startedAt: active.startedAt, thought: active.thought,
      ...(active.waitingForTool && { waitingForTool: active.waitingForTool }),
      tools: active.tools.map((tool) => ({ ...tool })),
      permissions: [...active.permissions],
    };
  }

  subscribe(id: string, listener: (event: RunEvent, seq: number) => void) {
    this.events.on(id, listener);
    return () => { this.events.off(id, listener); };
  }
  /** Every session's events, for the page's single event stream. */
  watch(listener: (id: string, event: RunEvent, seq: number) => void) {
    this.events.on("*", listener);
    return () => { this.events.off("*", listener); };
  }
  activity(): Activity {
    return Object.fromEntries([...this.active.values()].map((entry) =>
      [entry.sessionId, { state: entry.permissions.length ? "permission" : "running", parentId: entry.parentId, ...(entry.worker && { worker: true }), ...(entry.editing && { editing: true }),
        ...(this.workersOf(entry.sessionId).length && { delegates: this.workersOf(entry.sessionId).length }) }]));
  }
  private workersOf(parentId: string) {
    return [...this.active.values()].filter((entry) => entry.delegatedBy === parentId);
  }

  private seqs = new Map<string, number>();
  private emit(id: string, event: RunEvent) {
    const seq = (this.seqs.get(id) ?? 0) + 1;
    this.seqs.set(id, seq);
    this.events.emit(id, event, seq);
    this.events.emit("*", id, event, seq);
  }

  private receive(runtime: Runtime, event: RunEvent) {
    const active = [...this.active.values()].find((value) => value.runtime === runtime);
    if (!active) return;
    if (event.type === "text") {
      // An Agent may split even the first word over several deltas. Never render title metadata as prose.
      if (active.titleLine !== undefined) {
        // The title may also come after a remark ("I'll open the page first"): look for it until it is found, holding
        // back only what may be its beginning.
        const { before, title, rest } = splitTitle(active.titleLine + event.text);
        let text = active.text ? before : before.trimStart();
        active.titleLine = rest;
        if (title !== undefined) {
          active.titleLine = undefined;
          if (title) {
            active.title = title;
            this.emit(active.sessionId, { type: "title", title });
          }
          text += (active.text + text).trim() ? "\n\n" + rest.trimStart() : rest;
        }
        if (!text) return;
        event = { type: "text", text };
      }
      active.text += event.text;
    }
    if (event.type === "thought") active.thought += event.text;
    if (event.type === "usage") { active.usage = event.usage; return; }
    // Only for server-side listeners (delegation records); the page has no use for it.
    if (event.type === "context") { this.events.emit(active.sessionId, event, this.seqs.get(active.sessionId) ?? 0); return; }
    if (event.type === "tool") {
      for (const path of event.paths ?? []) active.toolPaths.add(path);
      if (system.turnReview && (event.kind === "execute" || (!event.kind && event.command))) (active.commandCalls ??= new Set()).add(event.id);
      if (editKinds.has(event.kind ?? "")) active.editCalls.add(event.id);
      if (active.editCalls.has(event.id) && event.status && !["pending", "failed"].includes(event.status)) active.editing = true;
      if (editKinds.has(event.kind ?? "")) {
        const relativePaths = (event.paths ?? []).map((path) => normalizePath(active.cwds, path)).filter((path): path is string => path !== undefined);
        if (system.turnReview && relativePaths.length) (active.editPaths ??= new Map()).set(event.id, relativePaths);
        for (const path of event.paths ?? []) active.written.add(path);
        const other = event.status !== "failed" && relativePaths.find((path) => !active.edited.has(path)) !== undefined ? this.editedBy(active, relativePaths) : undefined;
        for (const path of relativePaths) active.edited.add(path);
        if (other) this.emit(active.sessionId, { type: "warning", message: "这一轮和「" + other.label + "」改了同一个文件：" + relativePaths.filter((path) => other.edited.has(path)).join("、") + "，请核对" });
      }
      // An edit that did not ask first cannot be refused; a locked file it touched becomes a conflict.
      if (!active.worker && active.cwd && editKinds.has(event.kind ?? "") && event.paths?.length) this.hooks?.touched(active.cwd, event.paths.map((path) => normalizePath(active.cwds, path)).filter((path): path is string => path !== undefined), active.sessionId);
      const update = event;
      const tool = active.tools.find(({ id }) => id === update.id);
      // Keep the reported exit code separate from "tool completed". A later edit invalidates earlier checks.
      if (system.turnReview && active.editCalls.has(update.id) && update.status === "completed") {
        for (const previous of active.tools) if (previous.exitCode !== undefined) previous.beforeEdit = true;
      }
      const command = {
        ...(update.command && update.command.length <= 400 && { command: update.command }),
        ...(system.turnReview && Number.isInteger(update.exitCode) && { exitCode: update.exitCode }),
      };
      if (tool) Object.assign(tool, { title: update.title ?? tool.title, status: update.status ?? tool.status, ...command });
      else active.tools.push({ id: update.id, title: update.title ?? "工具", status: update.status ?? "pending", ...command });
    }
    if (event.type === "permission") {
      if (active.stopped) {
        runtime.respond(event.permission.requestId, null);
        return;
      }
      const permission = event.permission;
      const answer = (allow: boolean, title: string) => {
        runtime.respond(permission.requestId, (allow ? optionOf(permission, "allow_once") : optionOf(permission, "reject_once"))?.optionId ?? null);
        const tool = { id: "auto-" + permission.requestId, title, status: allow ? "completed" : "failed" };
        active.tools.push(tool);
        this.emit(active.sessionId, { type: "tool", ...tool });
      };
      // Rymoux's own tools never ask, in any runtime (Codex is configured not to; Claude Code is given an allow rule).
      if (permission.mcp?.server === "rymoux" && optionOf(permission, "allow_once")) return answer(true, "Rymoux：" + permission.mcp.tool);
      if (active.worker && active.policy && active.cwd) {
        const verdict = judge(active.policy, active.cwds, permission);
        if (!verdict.allow) this.emit(active.sessionId, { type: "warning", message: "已按下派规则拒绝：" + permission.title + "（" + verdict.reason + "）" });
        return answer(verdict.allow, (verdict.allow ? "已自动允许：" : "已拒绝：") + permission.title);
      }
      if (active.localReadOnly && !["read", "search"].includes(permission.kind ?? "")) {
        runtime.respond(permission.requestId, optionOf(permission, "reject_once")?.optionId ?? null);
        this.emit(active.sessionId, { type: "warning", message: "只读模式已拒绝：" + permission.title });
        return;
      }
      // Another conversation in this folder changed the file in its current turn: do not change it underneath it.
      const requested = editKinds.has(permission.kind ?? "") ? (permission.paths ?? []).map((path) => normalizePath(active.cwds, path)).filter((path): path is string => path !== undefined) : [];
      const busyWith = requested.length ? this.editedBy(active, requested) : undefined;
      if (busyWith) {
        runtime.respond(permission.requestId, optionOf(permission, "reject_once")?.optionId ?? null);
        this.emit(active.sessionId, { type: "warning", message: "已拒绝：" + permission.title + "。这个文件正在被会话「" + busyWith.label + "」修改，等它这一轮结束后再改" });
        return;
      }
      const locked = active.cwd && editKinds.has(permission.kind ?? "") && permission.paths?.length
        ? this.hooks?.lockedBy(active.cwd, permission.paths.map((path) => normalizePath(active.cwds, path) ?? path), active.sessionId) : undefined;
      if (locked) {
        runtime.respond(permission.requestId, optionOf(permission, "reject_once")?.optionId ?? null);
        this.emit(active.sessionId, { type: "warning", message: "已拒绝：" + permission.title + "。文件被 " + locked + " 锁定" });
        return;
      }
      const grant = active.cwd && optionOf(permission, "allow_once") ? grantFor(permission, active.cwd) : undefined;
      const scope = system.projectCommand ? "*" : active.runtimeId;
      if (grant === "read") return answer(true, permission.title);
      if (grant && active.cwd && scope && this.hooks?.remembered(active.cwd, scope, grant)) {
        return answer(true, "已按记住的选择允许：" + (grant.server ? grant.server + " · " : "") + grant.tool);
      }
      if (system.projectCommand || grant) {
        const options = permission.options.filter(o => o.kind !== "allow_always");
        if (grant && this.hooks) options.push(grant.expires ? { ...rememberOption, name: "允许 24 小时" } : rememberOption);
        const projectGrant = system.projectCommand && grant && this.hooks && active.cwd
          ? { directory: active.cwd, action: grant.server ? grant.server + " · " + grant.tool : grant.tool, day: Boolean(grant.expires) }
          : undefined;
        event = { ...event, permission: { ...permission, options, ...(projectGrant && { projectGrant }) } };
      }
      if (event.type !== "permission") return;
      const allow = (!system.projectCommand || !event.permission.command) && active.autoFigures && isFigureWork(active.cwd, event.permission) ? allowOnce(event.permission) : undefined;
      if (allow) {
        runtime.respond(event.permission.requestId, allow.optionId);
        const tool = { id: "auto-" + event.permission.requestId, title: "已自动允许作图：" + (event.permission.command ?? event.permission.paths?.join("、") ?? event.permission.title), status: "completed" };
        active.tools.push(tool);
        this.emit(active.sessionId, { type: "tool", ...tool });
        return;
      }
      active.permissions.push(event.permission);
    }
    this.emit(active.sessionId, event);
  }

  decideInterruption(id: string, key: string, send: boolean) {
    const pending = this.interruptions.get(id);
    if (!pending || pending.key !== key) throw new Conflict("当前轮次已结束");
    pending.decide(send);
  }

  /** Bind the handoff to this turn, even when the requesting pane goes away. */
  async interrupt(meta: SessionMeta, startedAt: number, key: string, text: string, config: RuntimeConfig, files: Attachment[], update: TurnUpdate) {
    const { id } = meta;
    const active = this.active.get(id);
    if (!system.turnReview || !["codex", "google"].includes(config.id) || active?.worker ||
      (active && (active.startedAt !== startedAt || active.runtimeId !== config.id)) || this.interruptions.has(id))
      throw new Conflict("当前轮次已结束");

    const running = (t: ToolActivity) => ["pending", "in_progress", "inProgress"].includes(t.status);
    const tools = active?.tools.filter(running) ?? [];
    let decide!: (send: boolean) => void;
    const decision = new Promise<boolean>(resolve => { decide = resolve; });
    this.interruptions.set(id, { key, decide });
    try {
      if (active && tools.length && !active.permissions.length && !active.finishing && !active.stopped) {
        const off = this.subscribe(id, event => {
          if (event.type === "turn_ended" || event.type === "permission" ||
            (event.type === "tool" && !tools.some(running))) decide(true);
        });
        active.waitingForTool = key;
        this.emit(id, { type: "phase" });
        try { if (!await decision) return { cancelled: true }; }
        finally {
          off();
          active.waitingForTool = undefined;
          if (this.active.get(id) === active) this.emit(id, { type: "phase" });
        }
      }
      if (active && this.active.get(id) === active && !active.finishing && !active.stopped) {
        active.interrupted = true;
        void this.stop(id).catch(() => active.runtime?.kill());
      }
      await active?.finished;
      const current = await this.store.get(id);
      const last = (await this.store.messages(id)).at(-1);
      if (!current || current.runtimeId !== config.id || last?.turnStartedAt !== startedAt || last.role !== "assistant")
        throw new Conflict("当前轮次已结束");
      return await this.start(current, text, config, files, update);
    } finally { this.interruptions.delete(id); }
  }

  async start(meta: SessionMeta, userText: string, config: RuntimeConfig, attachments: Attachment[] = [], revision?: TurnUpdate) {
    const kind = meta.kind ?? "main";
    if (this.active.has(meta.id)) throw new Conflict("已有一轮对话正在运行");
    const active: Running = { sessionId: meta.id, kind, parentId: meta.parentId, text: "", thought: "", phase: "starting", startedAt: Date.now(), tools: [], toolPaths: new Set(), written: new Set(), edited: new Set(), editCalls: new Set(), label: meta.title, permissions: [],
      stopped: false, forced: false, writes: false, autoFigures: false, runtimeId: config.id, worker: Boolean(meta.worker), cwds: [],
      delegatedBy: revision?.worker?.delegatedBy, policy: revision?.worker?.policy, delegations: [] };
    this.active.set(meta.id, active);
    const reuse = revision?.reuse;
    const userMessage = (system.turnReview && reuse ? { ...reuse } : reuse) ?? record("user", userText, { ...(attachments.length && { attachments }), ...(revision?.origin && { origin: revision.origin }), ...(revision?.specs?.length && { specs: revision.specs }), ...(revision?.edits && { edits: revision.edits }), ...(revision?.view && { view: revision.view }) });
    try {
      meta = await this.store.get(meta.id) ?? meta;
      if (system.turnReview) {
        if (meta.inFlight && revision?.origin === "delegation") throw new Conflict("上一轮未能保存，请先发一条消息恢复会话");
        const recovered = await this.store.recoverTurn(meta);
        meta = recovered.meta;
        // An edit of the unanswered user message replaces its recovered reply as well.
        if (recovered.interrupted && revision?.supersede) revision = { ...revision, supersede: [...revision.supersede, recovered.interrupted.id] };
      }
      // Title, pins, edit cursor and runtime choices belong to the new message only once it is on disk.
      const previous = system.turnReview ? { ...meta } : undefined;
      const invalidated: string[] = [];
      if (meta.kind === "side" && meta.parentId && !meta.cwd) {
        const parent = await this.store.get(meta.parentId);
        if (parent) meta.cwd = parent.cwd;
      }
      const settings = await this.store.settings();
      const profile = agent(config.id);
      const liveOptions = this.options(config.id, kind);
      const known = !!profile?.localMode ? [dshMode] : liveOptions.length ? liveOptions : settings.configCache[config.id];
      const mode = effectiveMode(known, meta.configChoices[config.id], kind, config.readOnlyMode);
      active.cwd = await realpath(this.store.workspace(meta));
      active.cwds = [...new Set([active.cwd, this.store.workspace(meta)])];
      if (system.turnReview) for (const other of this.active.values()) {
        if (!other.cwd || this.family(other) === this.family(active) || !overlapping(active.cwd, other.cwd)) continue;
        (active.peers ??= []).push(observeEdits(other));
        (other.peers ??= []).push(observeEdits(active));
      }
      for (const script of this.scripts) if (overlapping(active.cwd, script.cwd)) {
        (active.peers ??= []).push(script.evidence);
        script.peers.push(observeEdits(active));
      }
      // A worker writes only what its task allows, under a lock.
      active.writes = config.kind !== "openai-chat" && (active.worker ? Boolean(active.policy?.writes.length) : writesFiles(mode, Boolean(modeOption(known))));
      active.localReadOnly = !!profile?.localMode && !active.writes;
      active.autoFigures = !profile?.localMode && !active.worker && settings.autoApproveFigures !== false;
      this.checkWriter(active);
      if (revision?.supersede) {
        // Only the CLI sessions that already saw the replaced messages are out of date; the others continue.
        const supersede = revision.supersede;
        const replaced = (await this.store.messages(meta.id)).filter(({ id }) => supersede.includes(id)).map(({ seq }) => seq ?? 0);
        const from = replaced.length ? Math.min(...replaced) : 0;
        const bindings = Object.fromEntries(Object.entries(meta.bindings ?? {}).filter(([runtimeId, binding]) => {
          const keep = binding.lastSyncedSeq < from;
          if (!keep) {
            const key = meta.id + ":" + runtimeId;
            if (system.turnReview) invalidated.push(key);
            else this.bindings.delete(key);
          }
          return keep;
        }));
        meta = { ...meta, bindings, pinnedMessageIds: meta.pinnedMessageIds.filter(id => !supersede.includes(id)) };
        if (revision.options) meta.configChoices = { ...meta.configChoices, [config.id]: revision.options };
      }
      if (!meta.titleLocked && !meta.worker && (meta.title === "新会话" || revision?.supersede) && (await this.store.messages(meta.id)).every(m => revision?.supersede?.includes(m.id) || revision?.reuse?.id === m.id)) {
        active.titleLine = "";
        meta.title = titleFrom(userText) || titleFrom(attachments[0]?.name ?? "") || meta.title;
      } else if (!meta.titleLocked && !meta.worker && !meta.retitled && !revision?.origin) {
        const asked = (await this.store.messages(meta.id)).filter(({ id, role, origin }) => role === "user" && !origin && id !== revision?.reuse?.id && !revision?.supersede?.includes(id));
        if (asked.length + 1 >= retitleTurn) { active.titleLine = ""; active.retitle = true; }
      }
      if (this.news && !active.worker) {
        const { seq, edits } = await this.news(active.cwd, meta.editsSeen ?? ((await this.store.messages(meta.id)).length ? 0 : undefined), meta);
        meta.editsSeen = seq;
        if (edits.length) userMessage.edits = [...userMessage.edits ?? [], ...edits];
      }
      meta.updatedAt = new Date().toISOString();
      const bindings = { ...meta.bindings };
      if (bindings[config.id]) bindings[config.id] = { ...bindings[config.id], inFlight: true };
      await this.store.save({ ...meta, bindings, runtimeId: config.id, inFlight: true });
      try {
        if (revision?.supersede) await this.store.supersede(meta.id, revision.supersede, reuse ? undefined : userMessage);
        else await this.store.append(meta.id, userMessage);
      } catch (error) {
        if (!previous) throw error;
        // Closing an append or cleaning up an atomic replace can fail after the history committed.
        // A retry keeps the old user message, so only the superseded reply proves it succeeded.
        const history = await this.store.messages(meta.id, true);
        const written = reuse && revision?.supersede
          ? revision.supersede.every(id => history.some(item => item.id === id && item.superseded))
          : history.some(item => item.id === userMessage.id);
        if (!written) {
          await this.store.save(previous);
          throw error;
        }
      }
      for (const key of invalidated) this.bindings.delete(key);
    } catch (error) {
      this.active.delete(meta.id);
      if (!system.turnReview) await this.store.save({ ...meta, inFlight: false });
      throw error;
    }
    this.emit(meta.id, { type: "turn_started" });
    active.finished = this.run(active, meta, userMessage, config, revision?.freshNative, revision?.worker);
    // HTTP already returned. Emit asynchronous persistence failures to the open stream.
    void active.finished.catch((error) => this.emit(meta.id, { type: "error", message: errorMessage(error) }));
    return userMessage;
  }

  private async run(active: Running, meta: SessionMeta, user: Message, config: RuntimeConfig, freshNative = false, worker?: TurnUpdate["worker"]) {
    const profile = agent(config.id);
    let status: TurnStatus = "failed";
    let stopReason: string | undefined;
    let error: string | undefined;
    let nextBinding: RuntimeBinding | undefined;
    let parentSeenNow: number | undefined;
    let sentContext: string | undefined;
    let session: Message["session"];
    let roleName: string | undefined;
    let model: string | undefined;
    let names: Record<string, string> = {};
    let modelNames: Record<string, Record<string, string>> = {};
    let parentSyncedSeq = meta.parentSyncedSeq;
    let figuresBefore: Map<string, number> | undefined;
    let filesBefore: Map<string, number> | undefined;
    let figureStart = active.startedAt;
    let snapshot: { store: VersionStore; before: string } | undefined;
    const omitted = new Set<string>();
    let transcriptMeta = meta;
    const bindingKey = meta.id + ":" + config.id;
    try {
      const cwd = this.store.workspace(meta);
      try {
        // A worker only reads; parallel workers need not each snapshot the repository.
        const versions = active.worker || !meta.cwd ? undefined : await versionStore(meta.cwd, this.store.root);
        const before = versions && await versionOf(versions, system.turnReview ? omitted : undefined);
        if (before) snapshot = { store: versions, before };
      } catch (reason) {
        this.emit(meta.id, { type: "warning", message: "未能记录轮次开始时的文件：" + errorMessage(reason) });
      }
      transcriptMeta = await this.store.transcriptMeta(meta);
      const settings = await this.store.settings();
      names = Object.fromEntries(settings.runtimes.map(({ id, label }) => [id, label]));
      modelNames = Object.fromEntries(Object.entries(settings.configCache).map(([id, options]) => [id, Object.fromEntries(
        options.filter(({ category }) => category === "model" || category === "model_config").flatMap(({ options }) => options ?? []).map(({ value, name }) => [value, name]),
      )]));
      const global = await this.store.roles();
      const project = await loadProject(meta.cwd);
      const selectedRole = [...project.roles, ...global].find((value) => value.id === meta.roleId) ?? global.find((value) => value.id === "general")!;
      const math = "数学公式请用 $...$（行内）和 $$...$$（独立）书写。";
      roleName = selectedRole.name;
      const commands = config.kind !== "openai-chat";
      // A session that already ran keeps the rules it started with (all of them, before this switch existed).
      if (!meta.replyRules) {
        const earlier = (await this.store.messages(meta.id)).some(({ id }) => id !== user.id);
        const projectPath = meta.worktree && !meta.worktree.removed ? meta.worktree.repoRoot : meta.cwd ? await realpath(meta.cwd).catch(() => meta.cwd) : undefined;
        meta.replyRules = earlier ? { academic: true, figures: true }
          : { academic: await academicWriting(meta.cwd, projectPath ? (await this.store.projects())[projectPath]?.academicWriting : undefined), figures: !await rulesCarryFigures(meta.cwd), language: true };
      }
      const rules = meta.replyRules;
      const area = meta.fileArea;
      const tools = commands && !worker && this.hosts?.delegates(config);
      const destinations = commands && area && ("本会话文件夹是 " + area + "/，按需使用 uploads/（上传）、figures/（图和脚本）、output/（交付）、tmp/（临时），不放项目根目录。共享资料在 rymoux-files/shared/。项目文件及指定路径保持原位。");
      const guidance = [
        destinations, commands && rules.academic && rules.figures && settings.proactiveFigures !== false && proactiveFigures,
        rules.figures && figureFormats(commands, area),
        settings.inkColors !== false && inkGuidance, settings.layeredReplies !== false && layerGuidance,
        tools ? historyGuidance : plainHistoryGuidance, rules.language && languageRule,
      ].filter(Boolean).join("\n");
      // Specs in use for the project and for this conversation go with the role (sent again only when they change).
      const inUse = active.worker ? [] : await activeSpecs(this.store, meta);
      const replyRole = { ...selectedRole, instructions: [math, rules.academic && academicLayout, tableMath, commands && fileScope, guidance, selectedRole.instructions,
        inUse.length > 0 && "以下规范对这个会话有效，回答时遵守：\n" + inUse.map(specBlock).join("\n")].filter((part) => part !== false).join("\n") };
      const roleHash = createHash("sha256").update(JSON.stringify(replyRole)).digest("hex");
      if (active.stopped) { status = "cancelled"; return; }
      const runtime = this.acquire(active, config);
      active.runtime = runtime;
      if (runtime.alive) { active.phase = "thinking"; this.emit(meta.id, { type: "phase" }); }
      const binding = meta.bindings?.[config.id];
      // A changed role (or updated reply guidance) no longer forces a new CLI session: the new role is sent in the same session.
      const reusable = !freshNative && binding && !binding.inFlight && binding.cwd === cwd;
      const live = this.bindings.get(bindingKey);
      const noFiles = config.kind === "openai-chat";
      let nativeId: string | undefined;
      if (reusable && binding) {
        if (live?.runtime === runtime && live.id === binding.nativeSessionId) nativeId = live.id;
        else if (await runtime.restore?.(binding)) nativeId = binding.nativeSessionId;
      }
      // Task hints do not change the role hash. Remember them only for the native session that saw them.
      const sentHints = new Set(nativeId && binding ? binding.sentHints : []);
      const hints: string[] = [];
      if (!worker && commands && !active.localReadOnly && !sentHints.has("rx") &&
          /测试|构建|编译|打包|运行命令|\b(?:tests?|build|compile|lint|latex|npm|cargo|pytest)\b/i.test(user.content)) {
        hints.push(rxGuidance);
        sentHints.add("rx");
      }
      if (tools && active.kind === "main" && this.hooks && !sentHints.has("delegate") &&
          /并行|分工|下派|委派|子代理|多代理|\b(?:parallel|swarm|delegate|subagents?)\b/i.test(user.content)) {
        hints.push(await this.hooks.guide(meta));
        sentHints.add("delegate");
      }
      const paths = (user.attachments ?? []).map(({ path }) => "[附件: " + path + "]");
      const history = (await this.store.messages(meta.id)).filter(({ id }) => id !== user.id);
      // The same view again, to an agent that still has it, is only mentioned.
      const viewed = user.view?.text && nativeId && binding && history.findLast(({ view }) => view)?.view?.text === user.view.text ? "[代码界面和上一条消息时一样。]" : user.view?.text;
      // Specs picked for this message only travel with it.
      const once = user.specs?.length ? (await listSpecs(this.store)).filter(({ id }) => user.specs!.includes(id)) : [];
      // User context belongs to the request, never to the system role. Keep it outside the history budget.
      const requestRequirements = system.turnReview && active.kind === "main" && meta.requirements !== undefined
        ? meta.requirements ? "用户设置的当前要求（取代此前的要求清单，不改变权限，本条新指示优先）：\n" + meta.requirements + "\n\n"
          : "用户已清空此前的要求清单，原清单不再生效。\n" : "";
      const request = [history.at(-1)?.stopReason === "interjected" && "[上一条回复被用户打断。如果用户改变方向，以新要求为准。如果是补充或提问，先处理本条，再继续未完成的任务。已完成的操作不要重复。]", user.origin === "delegation" && "[" + reportLabel + "，不是用户发言]", user.content, ...paths, editsNote(user.edits), viewed,
        once.length > 0 && "这条消息按以下规范处理：\n" + once.map(specBlock).join("\n")].filter(Boolean).join("\n");
      let promptText = requestBlock(request, requestRequirements);
      let memory: string | undefined;
      let historyInput: TurnInput["history"];
      const agentsMdMtime = await rulesMtime(cwd);
      if (worker) {
        // The delegation wrote the task; a fixed opening goes first so that workers share a cacheable prefix.
        if (nativeId) session = "resumed";
        else nativeId = await runtime.start(cwd);
        // A worker whose CLI session could not be resumed starts over with its task, then hears this message.
        promptText = session === "resumed" ? worker.followUp + user.content
          : history.length ? worker.opening + worker.task + "\n" + worker.followUp + user.content : worker.opening + user.content;
        sentContext = promptText;
      } else if (noFiles) {
        nativeId = await runtime.start(cwd);
        const parts = nativeHistory(history, meta.pinnedMessageIds, settings.handoff);
        const files = await projectMemory(cwd, project, settings.handoff.memoryMaxChars);
        if (files.truncated) this.emit(meta.id, { type: "warning", message: "注入的项目记忆超过字符预算，已截断" });
        memory = [replyRole.instructions, "你无法访问本地文件，只能使用本次请求提供的文本和图片。用户明确指定的例外优先于长期记忆。",
          files.text && "项目长期记忆\n" + files.text, parts.pins && "本会话固定要点\n" + parts.pins].filter(Boolean).join("\n\n");
        historyInput = parts.history;
        promptText = [requestRequirements, user.content, editsNote(user.edits), viewed].filter(Boolean).join("\n");
        sentContext = JSON.stringify({ system: memory, history: historyInput }, null, 2);
      } else if (nativeId && binding) {
        session = "resumed";
        promptText = [binding.roleHash !== roleHash && "<role>\n角色设定已更新，从这一轮起按以下要求回复：\n" + replyRole.instructions + "\n</role>",
          binding.agentsMdMtime !== agentsMdMtime && "AGENTS.md 已更新，请重新读取后再继续。",
          sinceLast(history, binding.lastSyncedSeq, settings.handoff.maxChars, names, transcriptPath(transcriptMeta)), promptText].filter(Boolean).join("\n");
        sentContext = promptText;
      } else if (!nativeId) {
        nativeId = await runtime.start(cwd);
        if (history.length || freshNative) {
          session = "new";
          const transcript = await this.publishTranscript(transcriptMeta, history, names, modelNames);
          const handoff = buildHandoff({
            role: replyRole, cwd, messages: history, pinned: meta.pinnedMessageIds, request, requirements: requestRequirements,
            budget: settings.handoff, names,
            details: { title: meta.title, git: await gitOverview(meta.cwd), paths: involvedPaths(history), transcript },
          });
          sentContext = handoff.text;
          promptText = handoff.text;
          if (handoff.overBudget) this.emit(meta.id, { type: "warning", message: "必选交接内容超过字符预算，已完整发送" });
        } else {
          promptText = "<role>\n" + replyRole.instructions + "\n</role>\n" + promptText;
        }
        // MEM1: no core memory is injected any more; the model searches the original history when it needs it.
      }
      if (hints.length) {
        promptText = hints.join("\n") + "\n\n" + promptText;
        if (sentContext) sentContext = promptText;
      }
      if (meta.parentId && parentSyncedSeq !== undefined) {
        const parent = await this.store.get(meta.parentId);
        // What *this* agent has seen of the main session: another agent catching up in this side session does not count.
        const seen = system.turnReview ? (session === "resumed" ? binding?.parentSyncedSeq : 0)
          : reusable ? binding?.parentSyncedSeq ?? parentSyncedSeq : 0;
        if (parent) {
          const mainHistory = await this.store.messages(parent.id);
          const file = await this.publishTranscript(parent, mainHistory, names, modelNames, true);
          const shared = !seen ? buildHandoff({
            role: replyRole, cwd: this.store.workspace(parent), messages: mainHistory,
            pinned: parent.pinnedMessageIds, request: "请把主会话当作旁听背景。", budget: settings.handoff, names,
            details: { title: parent.title, git: await gitOverview(parent.cwd), paths: involvedPaths(mainHistory), transcript: file },
          }).text : sinceLast(mainHistory, seen, settings.handoff.maxChars, names, file);
          if (shared) {
            promptText = "<main-context>\n" + shared + "\n</main-context>\n" + promptText;
            sentContext = promptText;
          }
          parentSyncedSeq = mainHistory.at(-1)?.seq ?? parentSyncedSeq;
          parentSeenNow = parentSyncedSeq;
        }
      }
      if (active.titleLine !== undefined) {
        // Later turns leave DeepSeek's system prompt alone: changing it would lose the cache of the whole conversation.
        if (active.retitle) promptText = retitleGuidance(meta.title) + "\n\n" + promptText;
        else if (noFiles) memory += "\n\n" + titleGuidance;
        else promptText = titleGuidance + "\n\n" + promptText;
      }
      active.nativeId = nativeId;
      if (noFiles) this.bindings.delete(bindingKey);
      else {
        nextBinding = { runtimeId: config.id, nativeSessionId: nativeId, cwd, roleHash, agentsMdMtime, inFlight: false, lastSyncedSeq: 0, ...(sentHints.size && { sentHints: [...sentHints] }) };
        this.bindings.set(bindingKey, { id: nativeId, runtime });
      }
      const requested = meta.configChoices[config.id] ?? {};
      const choices: Record<string, string | boolean> = requested.model && modelEffort(runtime.options ?? [], requested.model)
        ? { model: requested.model, ...supportedChoices(runtime.options ?? [], requested) } : { ...requested };
      if (!!profile?.localMode) delete choices[dshMode.id];
      const modeSetting = modeOption(runtime.options);
      const mode = effectiveMode(runtime.options, choices, active.kind, config.readOnlyMode);
      if (modeSetting && mode) choices[modeSetting.id] = mode;
      for (const [key, value] of Object.entries(choices)) {
        // Always apply: one runtime process serves several sessions, and its visible options may belong to another
        // native session (Codex keeps model/mode per thread), so "already equal" proves nothing about this one.
        const option = runtime.options?.find((item) => item.id === key);
        if (!option) continue;
        if (option.category === "mode" && typeof value === "string" && unsafeMode.test(value)) continue;
        await runtime.setOption?.(nativeId, key, value);
      }
      if (modeSetting && mode && runtime.options?.find(({ id }) => id === modeSetting.id)?.currentValue !== mode) throw new Error("未能切换到所选的权限模式");
      if (!profile?.localMode && !active.worker) active.writes = !noFiles && writesFiles(mode, Boolean(modeSetting));
      this.checkWriter(active);
      const options = runtime.options ?? [];
      const modelOption = options.find((option) => option.category === "model" || option.category === "model_config");
      model = String(modelOption?.currentValue ?? choices.model ?? "") || undefined;
      // The first handshake may supply a default model even when there was no cached choice.
      const policy = !worker && profile?.instructions?.(model ?? "", !!active.localReadOnly, system.geminiStyle);
      if (policy) {
        promptText = policy + "\n\n" + promptText;
        if (sentContext) sentContext = promptText;
      }
      if (modelOption?.options) modelNames[config.id] = Object.fromEntries(modelOption.options.map(({ value, name }) => [value, name]));
      this.emit(meta.id, { type: "config", options });
      if (options.length && active.kind === "main") {
        // Two starting models must not overwrite each other's cached options.
        const write = this.cacheWrite.then(async () => {
          await this.store.updateSettings(current => { current.configCache[config.id] = options; });
        });
        this.cacheWrite = write.catch(() => {});
        await write;
      }
      if (active.stopped) {
        status = "cancelled";
      } else {
        if ((meta.cwd || area) && active.kind === "main" && !noFiles) {
          figuresBefore = await figureSnapshot(cwd, area);
          figureStart = Date.now();
        }
        // The folder the agent works in: the session's own, or Rymoux's folder for a session without one (side tabs too).
        if (!active.worker && !noFiles) filesBefore = await fileSnapshot(cwd, undefined, area).catch(() => undefined);
        if (system.turnReview && active.stopped) { status = "cancelled"; return; }
        active.phase = "thinking";
        this.emit(meta.id, { type: "phase" });
        const result = await runtime.prompt(nativeId, { text: promptText, cwd, attachments: user.attachments ?? [], model, memory, history: historyInput });
        // Recents otherwise displays the injected role or title prompt. Preserve native renames on resume.
        if (runtime instanceof CodexRuntime && session !== "resumed") {
          const name = active.title || meta.title;
          await runtime.setTitle(nativeId, name).catch(() => {
            this.emit(meta.id, { type: "warning", message: "Codex 最近会话标题同步失败" });
          });
        }
        if (system.turnReview) {
          stopReason = result;
          if (active.stopped || result === "cancelled") status = "cancelled";
          else if (result === "end_turn") status = "complete";
          else {
            error = result === "max_tokens" ? "回复达到输出长度上限" : result === "max_turn_requests" ? "本轮达到请求次数上限"
              : result === "refusal" ? "模型拒绝了本次请求" : result;
            this.emit(meta.id, { type: "error", message: error });
          }
        } else {
          this.emit(meta.id, { type: "done", stopReason: result });
          status = result === "cancelled" ? "cancelled" : "complete";
        }
        this.failures.delete(config.id);
      }
    } catch (cause) {
      error = errorMessage(cause);
      if (/authentication required|not logged in|ENOENT|DeepSeek HTTP 401/i.test(error)) this.failures.set(config.id, error);
      this.emit(meta.id, { type: "error", message: error });
    } finally {
      // The process is idle while its reply is being saved. A new cancellation timer could kill a later turn.
      active.finishing = system.turnReview;
      clearTimeout(active.timer);
      if (active.titleLine) {
        // The reply ended on its title line, or on text that only looked like the start of one.
        const { before, title } = splitTitle(active.titleLine + "\n");
        active.text += title === undefined ? active.titleLine : before;
        if (title) active.title = title;
      }
      if (active.title) {
        meta.title = active.title;
        if (active.retitle) meta.retitled = true;
        transcriptMeta.title = active.title;
      }
      if (active.forced) {
        status = "cancelled";
        error = active.kind === "side" ? "侧栏轮次已终止" : "已强制终止，文件可能已被修改";
      }
      if (status === "failed" || active.forced || (system.turnReview && status === "cancelled" && stopReason !== "cancelled")) {
        this.bindings.delete(bindingKey);
        nextBinding = undefined;
      }
      for (const permission of active.permissions) active.runtime?.respond(permission.requestId, null);
      let recorded = false;
      try {
        const fileWarning = (reason: unknown) => this.emit(meta.id, { type: "warning", message: "未能记录轮次结束时的文件：" + errorMessage(reason) });
        let areaReady = true;
        try {
          if (meta.fileArea && active.writes && await areaDirectory(this.store, meta)) await prepareArea(this.store, meta);
        } catch (reason) {
          if (!system.turnReview) throw reason;
          areaReady = false;
          fileWarning(reason);
        }
        let changes: Message["changes"];
        const edited = active.tools.flatMap(tool => tool.status === "completed" ? active.editPaths?.get(tool.id) ?? [] : []);
        const delivered = active.kind === "main" ? this.hooks?.delivered(meta.id) : undefined;
        if (snapshot) {
          try {
            // Workers' changes delivered in this turn belong to its record, even those made before it started.
            const overlay = delivered?.overlay.filter(({ paths }) => paths.length) ?? [];
            const { store: versions } = snapshot, outside = versions.gitDir !== undefined;
            const before = overlay.length && !outside ? await overlayTree(versions.root, snapshot.before, overlay) : snapshot.before;
            const after = await versionOf(versions, system.turnReview ? omitted : undefined);
            if (after) changes = await turnChanges(versions, before, after, omitted, { peers: active.peers, edited, cwd: active.cwd!, handEdits: active.handEdits });
            if (after && after !== before) await keep(versions, user.id, before, after);
          }
          catch (reason) { fileWarning(reason); }
        }
        // Ancillary file tracking must not take a generated reply down with it.
        let figures: string[] = [], files: string[] = [];
        if (areaReady) {
          try {
            const workdir = this.store.workspace(meta);
            const accept = deliveryFilter(active, meta.fileArea, edited);
            if (figuresBefore) figures = await turnFigures(workdir, figuresBefore,
              [...active.toolPaths, ...involvedPaths([{ tools: active.tools }])], figureStart, active.text, meta.fileArea, accept);
            if (filesBefore) files = [...await turnFiles(workdir, filesBefore, figures, active.text, meta.fileArea, accept).catch(() => []),
              ...await writtenElsewhere(workdir, [...active.written].filter(accept), active.startedAt).catch(() => [])].slice(0, 30);
            if (meta.cwd && active.cwd) await this.made?.(active.cwd, [...files, ...figures].filter((path) => !isAbsolute(path) && resultFile.test(path)),
              (path) => !filesBefore?.has(path) && !figuresBefore?.has(path), files.some((path) => codeFile.test(path)), meta);
          } catch (reason) {
            if (!system.turnReview) throw reason;
            fileWarning(reason);
          }
        }
        const reply = record("assistant", active.text, {
          ...(system.turnReview && { turnStartedAt: active.startedAt, stopReason: active.interrupted ? "interjected" : stopReason }),
          runtimeId: config.id, roleName, model, status, error, sentContext, session, usage: active.usage, tools: active.tools.length ? active.tools : undefined,
          ...(figures.length ? { figures } : {}), ...(files.length ? { files } : {}), ...(changes && { changes }),
          ...((active.delegations.length || delivered?.notes.length) && { delegations: [...active.delegations, ...delivered?.notes ?? []] }),
        });
        await this.store.append(meta.id, reply);
        const bindings = { ...meta.bindings };
        if (nextBinding) bindings[config.id] = { ...nextBinding, lastSyncedSeq: reply.seq ?? 0, ...(parentSeenNow !== undefined && { parentSyncedSeq: parentSeenNow }) };
        else delete bindings[config.id];
        const updated = { ...meta, runtimeId: config.id, bindings, inFlight: false, updatedAt: new Date().toISOString(),
          parentSyncedSeq: status === "complete" ? parentSyncedSeq : meta.parentSyncedSeq };
        await this.store.save(updated);
        recorded = true;
        if (system.turnReview && status !== "failed") this.emit(meta.id, { type: "done", stopReason: status === "cancelled" ? "cancelled" : "end_turn" });
        if (meta.cwd && !system.sessionFolders) await this.publishTranscript(transcriptMeta, await this.store.messages(meta.id), names, modelNames);
      } catch (reason) {
        if (system.turnReview && !recorded) {
          this.bindings.delete(bindingKey);
          this.emit(meta.id, { type: "warning", message: "未能保存本轮回复：" + errorMessage(reason) });
        }
        throw reason;
      } finally {
        this.active.delete(meta.id);
        this.emit(meta.id, { type: "turn_ended", ...(system.turnReview && { ended: { startedAt: active.startedAt, status: recorded ? status : "failed" } }) });
      }
    }
  }

  private async publishTranscript(meta: SessionMeta, messages: Message[], names: Record<string, string>, modelNames: Record<string, Record<string, string>>, onlyIfMissing = false) {
    if (!meta.cwd) return undefined;
    try { await writeTranscript(meta, messages, names, modelNames, onlyIfMissing); return transcriptPath(meta); }
    catch (reason) { this.emit(meta.id, { type: "warning", message: "未能写入完整对话记录：" + errorMessage(reason) }); return undefined; }
  }

  async stopAndWait(id: string) {
    const active = this.active.get(id);
    if (!active) return;
    await this.stop(id);
    await active.finished;
  }

  async stop(id: string) {
    const active = this.active.get(id);
    if (!active || active.stopped || active.finishing) return;
    active.stopped = true;
    for (const { requestId } of active.permissions) this.respond(id, requestId, null);
    active.timer = setTimeout(() => {
      active.forced = true;
      active.runtime?.kill();
    }, this.cancelDeadline);
    if (active.nativeId) await active.runtime?.cancel(active.nativeId);
  }

  respond(id: string, requestId: string, optionId: string | null) {
    const active = this.active.get(id);
    if (!active) return false;
    const index = active.permissions.findIndex((permission) => permission.requestId === requestId);
    const permission = active.permissions[index];
    if (!permission || (optionId !== null && !permission.options.some((option) => option.optionId === optionId))) return false;
    active.permissions.splice(index, 1);
    // The provider receives a single-use answer. Wait for the project grant to commit before
    // letting it make another request. A failed save still allows the explicitly approved call.
    let pending: Promise<void> | undefined;
    if (optionId === rememberOption.optionId && active.cwd && active.runtimeId) {
      const grant = grantFor(permission, active.cwd);
      if (grant && grant !== "read") {
        const saving = this.hooks?.remember(active.cwd, system.projectCommand ? "*" : active.runtimeId, grant);
        if (system.projectCommand) pending = saving?.catch(reason => this.emit(id, { type: "warning", message: "未能保存项目授权：" + errorMessage(reason) }));
        else void saving;
      }
      optionId = optionOf(permission, "allow_once")?.optionId ?? null;
    }
    if (pending) void pending.then(() => {
      if (this.active.get(id) === active && !active.finishing) active.runtime?.respond(requestId, active.stopped ? null : optionId);
    });
    else active.runtime?.respond(requestId, optionId);
    this.emit(id, { type: "permission_resolved", requestId });
    return true;
  }

  /** Ends the agents that wait in `folder` between turns. Their conversations go on from their records, as after a restart. */
  async leave(folder: string) {
    const root = system.key(folder), busy = new Set([...this.active.values()].map(({ runtime }) => runtime));
    const idle = [...this.runtimes].filter(([, runtime]) => runtime.folder && !busy.has(runtime) && (system.key(runtime.folder) === root || system.key(runtime.folder).startsWith(system.key(folder + sep))));
    for (const [key, runtime] of idle) { runtime.kill(); this.runtimes.delete(key); }
    await Promise.all(idle.map(([, runtime]) => runtime.exited));
  }
  closeSide(id: string) {
    const active = this.active.get(id);
    if (active) { active.stopped = true; active.forced = true; }
    for (const [key, runtime] of this.runtimes) {
      if (key.startsWith("side:" + id + ":")) { runtime.kill(); this.runtimes.delete(key); }
    }
    this.forget(id);
  }
  async settle() {
    try { await Promise.all([...this.active.values()].map(({ finished }) => finished)); }
    finally { if (system.turnReview) await this.hooks?.finishWrites(); }
  }
  close() {
    for (const pending of this.interruptions.values()) pending.decide(false);
    if (system.turnReview) this.hooks?.stopScheduling();
    this.closing?.();
    for (const runtime of this.runtimes.values()) runtime.kill();
  }
}
