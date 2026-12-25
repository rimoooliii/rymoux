import { CodexRuntime } from "./codex.js";
import { titleFrom } from "./title.js";
import { keep, snapshot as versionOf, versionStore, type VersionStore } from "./versions.js";
import { codeFile, resultFile } from "./codeFiles.js";
import { EventEmitter } from "node:events";
import { realpath } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { folderGuide, folderOf, guardFolders, settleFolder, unguardFolders } from "./sessionFolder.js";
import { fileSnapshot, writtenElsewhere, figureSnapshot, gitOverview, involvedPaths, turnFigures, turnFiles } from "./conversation.js";
import { buildHandoff, editsNote, movedNote, relocatedNote, reportLabel, requestBlock, sinceLast } from "./handoff.js";
import { academicWriting, loadProject, rulesCarryFigures, rulesMtime } from "./project.js";
import { allowOnce, isFigureWork } from "./figureWork.js";
import { effectiveMode, modeOption, unsafeMode, writesFiles } from "./modes.js";
import { agents } from "./agents/index.js";
import { Approvals, commandFolder, commandRules, lasting, onlyLooks } from "./approvals.js";
import { secretFile } from "./secrets.js";
import { record, type Store } from "./store.js";
import { delegateGuidance, historyGuidance, rxGuidance } from "./delegateText.js";
import { overlayTree, normalizePath, within } from "./workspace.js";
import { review } from "./commands.js";
import { activeSpecs, listSpecs, specBlock } from "./specs.js";
import type { AgentHost, Attachment, DelegationNote, Message, Moved, Permission, Remark, RunEvent, Runtime, RuntimeBinding, RuntimeConfig, RuntimeFactory, SessionKind, SessionMeta, ToolActivity, TurnInput, TurnStatus, TurnUsage, UserEdit } from "./types.js";

// The academic writing requirements: a project switch, fixed per session (see SessionMeta.replyRules).
const academicLayout = [
  "逐行编号用独立行间公式或 align* 环境，禁止在 aligned 中使用 \\tag。",
  "默认采用高信息密度的学术正文，用户明确指定的格式优先。合并相关论述，少用标题、分隔线和单句段落，可用行内加粗短标题。同类信息优先用紧凑表格，省略套话和重复总结。",
  "定义、条件、短等式和中间计算默认用行内 $...$。仅重要结论、长公式或关键推导用 $$...$$。相关短式优先用 \\quad 或 \\qquad 并列，连续推导优先在一个 aligned 环境内用 & 对齐。保持公式紧邻相关正文，过长则按逻辑拆行。",
  "完整保留符号定义、关键步骤及其依据、成立条件、物理解释和所需引用。沿用用户的符号体系，区分严格结论、近似和直觉，逻辑完整性优先于排版紧凑。",
].join("\n");
const tableMath = "表格里的公式不要用 |，绝对值和狄拉克符号用 \\lvert \\rvert、\\langle \\rangle。";
const proactiveFigures = "Rymoux 会在对话中直接显示图片，不要说无法显示，也不要让用户自己去打开文件。讲解中有值得画的内容时，例如物理过程、几何或空间关系、函数和曲线的行为、能级与能带、相图、受力与电路、数据对比、推导的整体结构，要主动画图。把图放在讲解中对应的位置，先给图，再围绕图展开分析；一次回答可以有多张图。纯文字问答、简短确认和纯符号推导不必画图。";
const inkGuidance = "可以用颜色标出少量值得区分的短语，语法：:key[重点结论]、:term[首次出现、正在定义的术语]、:ok[已核对成立的结果]、:warn[易错点、成立条件或需要注意的地方]。克制使用：一条回复通常不超过三四处，只标短语，不给整句整段上色，不用于标题、表头和代码块；公式可以放进去，例如 :key[$E=mc^2$]。";
const layerGuidance = [
  "回答较长（约 600 字以上，或有多步推导、多个要点）时分层书写，让人只读核心句就能跟上思路：每个要点先用一句完整的话写出它的结论，紧接着把支撑它的推导、中间计算、验算、代码、长表格或背景放进折叠块：",
  ":::detail[这一步的结论，一句完整的话，可以含公式]",
  "细节内容（可以有多段、公式、列表和代码）",
  ":::",
  "检验标准：只读折叠块外的文字，应能看懂论证脉络、知道结论和下一步该做什么。结论、最终公式、做出的决定、注意事项和需要用户回答的问题都写在折叠块外。折叠块的方括号里写这一步得出了什么（例如“对极化求和后只剩 L^{μν}H_{μν} 一项”），不要只写“推导”“细节”这类标题。折叠块不嵌套。短回答不要分层。",
].join("\n");
// Agents' own find/ls/rg over the home folder made macOS ask Rymoux for Desktop, Downloads, Photos and more (TCC log, 2026-12-13/14).
const fileScope = "文件范围：查找、列出或搜索文件只在当前工作目录内进行。不要遍历主目录（~、/Users/…），也不要进入工作目录以外的桌面、文稿、下载、图片、影片、音乐、~/Library、iCloud 云盘和 /Volumes：这些位置会让 macOS 弹出隐私授权。提到代码的位置时写成 `相对路径:行号`（如 `src/a.py:12`），用户点它就能打开。重新计算时覆盖同名的结果文件，不另存 _v2、_final 之类的副本，除非用户要求保留。缺少库或依赖时先说明要装什么，装进项目自己的环境（如 .venv），不改系统的 Python。找程序或库的位置用 which、command -v 或语言自身的查询（如 python -c 'import x; print(x.__file__)'）。用户明确给出的工作目录以外的路径，只访问那个路径本身。";
const figureFormats = "画法：简单示意图直接输出 ```svg 代码块，不画外框和背景卡片，背景透明或纯白，文字不压线，μ、ν、′ 等符号用正确的 Unicode 字符。流程图用 ```mermaid。需要精确的物理图（函数图、能带、相图、费曼图等）时，用 matplotlib 或 TikZ 生成 SVG，放到 figures/out/，再在回复中用 ![说明](figures/out/文件名.svg) 引用。";
/** The same for a conversation with a folder of its own; which one it is comes last in the instructions (folderGuide). */
const figureFormatsInFolder = figureFormats.replace("放到 figures/out/，再在回复中用 ![说明](figures/out/文件名.svg) 引用。", "放到本会话文件夹的 figures/，再在回复中引用。");

interface InFlight {
  sessionId: string; text: string; tools: ToolActivity[]; remarks: Remark[]; permissions: Permission[];
  phase: "starting" | "thinking"; startedAt: number; thought: string;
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
}
/** Delegation's part in every turn: locks other sessions must respect, and what a main turn
 * received from its workers (for its reply and its change record). */
export interface TurnHooks {
  lockedBy(folder: string, paths: string[], sessionId: string): string | undefined;
  touched(folder: string, paths: string[], sessionId: string): void;
  guide(meta: SessionMeta): Promise<string>;
  delivered(sessionId: string): { notes: DelegationNote[]; overlay: { tree: string; paths: string[] }[] };
}
const editKinds = new Set(["edit", "delete", "move"]);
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
    const refused = review(permission.command ?? permission.title);
    return refused ? { allow: false, reason: refused } : { allow: true, reason: "运行命令" };
  }
  return { allow: false, reason: "worker 不能做这类操作" };
}
const optionOf = (permission: Permission, kind: "allow_once" | "reject_once") => permission.options.find((option) => option.kind === kind);
/** The extra choice on a permission card (see approvals.ts): answered "allow once" now and from then on, or for a day. */
export const alwaysOption = { optionId: "rymoux-always", name: "总是允许", kind: "allow_always" };
export const rememberOption = { optionId: "rymoux-remember", name: "允许 24 小时", kind: "allow_always" };
interface Running extends InFlight {
  titleLine?: string;
  /** The conversation's own folder (see sessionFolder.ts). */
  folder?: string;
  /** What other conversations working in the same folder changed during this turn. */
  others: Set<string>;
  title?: string;
  /** This turn names the conversation again. */
  retitle?: boolean;
  parentId?: string;
  usage?: TurnUsage;
  runtime?: Runtime; nativeId?: string;
  kind: SessionKind;
  cwd?: string; cwds: string[]; writes: boolean; autoFigures: boolean; mayOnlyRead?: boolean;
  /** The folder that what is allowed belongs to: the project's, also from one of its worktrees. */
  project?: string;
  runtimeId?: string; worker: boolean; delegatedBy?: string; policy?: WorkerPolicy;
  delegations: DelegationNote[];
  toolPaths: Set<string>;
  /** Paths the agent's own edit tools wrote, for documents it delivers outside its working folder; `edited`: the same,
   * relative to the working folder, for keeping conversations in one folder off each other's files. */
  written: Set<string>; edited: Set<string>;
  /** The turn has changed files (not only asked to): the page puts the code column away. `editCalls`: its edit tool calls. */
  editing?: boolean; editCalls: Set<string>;
  label: string; warnedNeighbours?: boolean;
  stopped: boolean; forced: boolean; timer?: ReturnType<typeof setTimeout>;
  finished?: Promise<void>;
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
  /** What the replaced message told of a move. */
  moved?: Moved;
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
  private active = new Map<string, Running>();
  private bindings = new Map<string, LiveBinding>();
  private runtimes = new Map<string, Runtime>();
  private events = new EventEmitter();
  private failures = new Map<string, string>();

  private agentKeys = new Map<string, Runtime>();
  hooks?: TurnHooks;
  /** Told which result files a turn wrote (`created`: that were not there before), and whether it wrote code. */
  made?: (folder: string, made: string[], created: (path: string) => boolean, code: boolean) => Promise<unknown>;
  /** Ends what else runs for the page when the server closes. */
  closing?: () => void;
  /** The hand edits of a folder that a conversation has not been told about. */
  news?: (folder: string, since: number | undefined) => Promise<{ seq: number; edits: UserEdit[] }>;
  readonly approvals: Approvals;
  constructor(private store: Store, private factory: RuntimeFactory, private cancelDeadline = 10_000, private hosts?: Hosts) { this.approvals = new Approvals(store); }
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
  sessionsIn(cwd: string) { return [...this.active.values()].filter((entry) => entry.cwd === cwd).map(({ sessionId }) => sessionId); }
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
      tools: active.tools.map((tool) => ({ ...tool })), remarks: [...active.remarks],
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
    if (event.type === "remark") {
      // The title may be in a remark as well.
      let { text } = event;
      if (active.titleLine !== undefined) {
        const { before, title, rest } = splitTitle(text + "\n");
        if (title !== undefined) {
          active.titleLine = undefined;
          if (title) { active.title = title; this.emit(active.sessionId, { type: "title", title }); }
          text = (before + rest).trim();
        }
      }
      if (!text) return;
      active.remarks.push({ text, at: active.tools.length });
      event = { type: "remark", text };
    }
    if (event.type === "thought") active.thought += event.text;
    if (event.type === "usage") { active.usage = event.usage; return; }
    // Only for server-side listeners (delegation records); the page has no use for it.
    if (event.type === "context") { this.events.emit(active.sessionId, event, this.seqs.get(active.sessionId) ?? 0); return; }
    if (event.type === "tool") {
      for (const path of event.paths ?? []) active.toolPaths.add(path);
      if (editKinds.has(event.kind ?? "")) active.editCalls.add(event.id);
      if (active.editCalls.has(event.id) && event.status && !["pending", "failed"].includes(event.status)) active.editing = true;
      if (editKinds.has(event.kind ?? "")) {
        const relativePaths = (event.paths ?? []).map((path) => normalizePath(active.cwds, path)).filter((path): path is string => path !== undefined);
        for (const path of event.paths ?? []) active.written.add(path);
        const other = event.status !== "failed" && relativePaths.find((path) => !active.edited.has(path)) !== undefined ? this.editedBy(active, relativePaths) : undefined;
        for (const path of relativePaths) active.edited.add(path);
        // (A worker's files are its main conversation's too.)
        for (const other of this.active.values()) if (other !== active && other.cwd === active.cwd && !other.worker && !active.worker) for (const path of relativePaths) other.others.add(path);
        if (other) this.emit(active.sessionId, { type: "warning", message: "这一轮和「" + other.label + "」改了同一个文件：" + relativePaths.filter((path) => other.edited.has(path)).join("、") + "，请核对" });
      }
      // An edit that did not ask first cannot be refused; a locked file it touched becomes a conflict.
      if (!active.worker && active.cwd && editKinds.has(event.kind ?? "") && event.paths?.length) this.hooks?.touched(active.cwd, event.paths.map((path) => normalizePath(active.cwds, path)).filter((path): path is string => path !== undefined), active.sessionId);
      const update = event;
      const tool = active.tools.find(({ id }) => id === update.id);
      const command = update.command && update.command.length <= 400 ? { command: update.command } : undefined;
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
      if (active.mayOnlyRead && !["read", "search"].includes(permission.kind ?? "")) {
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
      if (permission.mcp && active.cwd && active.runtimeId && this.approvals.allowsTool(active.cwd, active.runtimeId, permission.mcp) && optionOf(permission, "allow_once")) {
        return answer(true, "已按记住的选择允许：" + permission.mcp.server + " · " + permission.mcp.tool);
      }
      const at = commandFolder(permission.input);
      const line = active.cwd && (at === undefined || normalizePath(active.cwds, at) !== undefined) ? permission.command : undefined, once = optionOf(permission, "allow_once");
      // Looking at the project's files: the call itself is in the activity list, and there is nothing to add to it.
      if (line && once && onlyLooks(line, active.cwd!)) return runtime.respond(permission.requestId, once.optionId);
      const rules = line && active.project && active.writes ? commandRules(line, active.cwd!) : undefined;
      const remember = rules && this.approvals.unanswered(active.project!, rules);
      if (remember && !remember.length && once) return answer(true, "已按记住的选择允许：" + rules.join("、"));
      // The agent's own "always" may be written into the project or the user's home: Rymoux offers its own instead.
      if ((permission.mcp || permission.command) && once) {
        const always = remember?.every(lasting);
        event = { ...event, permission: { ...permission, options: [...permission.options.filter(({ kind }) => kind !== "allow_always"), ...always ? [alwaysOption] : permission.mcp || remember ? [rememberOption] : []],
          ...(remember && { remember }), ...(always && { always }) } };
      }
      if (event.type !== "permission") return;
      const allow = active.autoFigures && isFigureWork(active.cwd, event.permission, active.folder) ? allowOnce(event.permission) : undefined;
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

  async start(meta: SessionMeta, userText: string, config: RuntimeConfig, attachments: Attachment[] = [], revision?: TurnUpdate) {
    const kind = meta.kind ?? "main";
    if (this.active.has(meta.id)) throw new Conflict("已有一轮对话正在运行");
    const active: Running = { sessionId: meta.id, kind, parentId: meta.parentId, text: "", thought: "", phase: "starting", startedAt: Date.now(), tools: [], remarks: [], others: new Set(), toolPaths: new Set(), written: new Set(), edited: new Set(), editCalls: new Set(), label: meta.title, permissions: [],
      stopped: false, forced: false, writes: false, autoFigures: false, runtimeId: config.id, worker: Boolean(meta.worker), cwds: [],
      delegatedBy: revision?.worker?.delegatedBy, policy: revision?.worker?.policy, delegations: [] };
    this.active.set(meta.id, active);
    const userMessage = revision?.reuse ?? record("user", userText, { ...(attachments.length && { attachments }), ...(revision?.origin && { origin: revision.origin }), ...(revision?.specs?.length && { specs: revision.specs }), ...(revision?.edits && { edits: revision.edits }), ...(revision?.moved && { moved: revision.moved }), ...(revision?.view && { view: revision.view }) });
    try {
      meta = await this.store.get(meta.id) ?? meta;
      if (!meta.worker) await settleFolder(this.store, meta);
      if (meta.moved) { userMessage.moved = meta.moved; delete meta.moved; }
      if (meta.kind === "side" && meta.parentId && !meta.cwd) {
        const parent = await this.store.get(meta.parentId);
        if (parent) meta.cwd = parent.cwd;
      }
      const settings = await this.store.settings();
      const liveOptions = this.options(config.id, kind);
      const modes = agents[config.id]?.modes, known = modes ? [modes.option] : liveOptions.length ? liveOptions : settings.configCache[config.id];
      const mode = effectiveMode(known, meta.configChoices[config.id], kind, config.readOnlyMode);
      active.cwd = await realpath(meta.cwd || this.store.sessionDir(meta.id));
      active.project = meta.cwd ? await realpath(meta.worktree && !meta.worktree.removed ? meta.worktree.repoRoot : meta.cwd) : undefined;
      await this.approvals.load();
      active.cwds = [...new Set([active.cwd, meta.cwd || this.store.sessionDir(meta.id)])];
      // A worker writes only what its task allows, under a lock.
      active.writes = active.worker ? Boolean(active.policy?.writes.length) : writesFiles(mode, Boolean(modeOption(known)));
      active.mayOnlyRead = Boolean(modes) && !active.writes;
      active.autoFigures = !modes && !active.worker && settings.autoApproveFigures !== false;
      this.checkWriter(active);
      if (revision?.supersede) {
        // Only the CLI sessions that already saw the replaced messages are out of date; the others continue.
        const replaced = (await this.store.messages(meta.id)).filter(({ id }) => revision.supersede!.includes(id)).map(({ seq }) => seq ?? 0);
        const from = replaced.length ? Math.min(...replaced) : 0;
        const bindings = Object.fromEntries(Object.entries(meta.bindings ?? {}).filter(([runtimeId, binding]) => {
          const keep = binding.lastSyncedSeq < from;
          if (!keep) this.bindings.delete(meta.id + ":" + runtimeId);
          return keep;
        }));
        meta = { ...meta, bindings, pinnedMessageIds: meta.pinnedMessageIds.filter((id) => !revision.supersede!.includes(id)) };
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
        const { seq, edits } = await this.news(active.cwd, meta.editsSeen ?? ((await this.store.messages(meta.id)).length ? 0 : undefined));
        meta.editsSeen = seq;
        if (edits.length) userMessage.edits = [...userMessage.edits ?? [], ...edits];
      }
      meta.updatedAt = new Date().toISOString();
      const bindings = { ...meta.bindings };
      if (bindings[config.id]) bindings[config.id] = { ...bindings[config.id], inFlight: true };
      await this.store.save({ ...meta, bindings, runtimeId: config.id, inFlight: true });
      if (revision?.supersede) await this.store.supersede(meta.id, revision.supersede, revision.reuse ? undefined : userMessage);
      else await this.store.append(meta.id, userMessage);
    } catch (error) {
      this.active.delete(meta.id);
      await this.store.save({ ...meta, inFlight: false });
      throw error;
    }
    this.emit(meta.id, { type: "turn_started" });
    active.finished = this.run(active, meta, userMessage, config, revision?.freshNative, revision?.worker);
    // HTTP already returned. Emit asynchronous persistence failures to the open stream.
    void active.finished.catch((error) => this.emit(meta.id, { type: "error", message: errorMessage(error) }));
    return userMessage;
  }

  private async run(active: Running, meta: SessionMeta, user: Message, config: RuntimeConfig, freshNative = false, worker?: TurnUpdate["worker"]) {
    let status: TurnStatus = "failed";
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
    const bindingKey = meta.id + ":" + config.id, agent = agents[config.id];
    try {
      const cwd = meta.cwd || this.store.sessionDir(meta.id);
      const folder = active.folder = await folderOf(this.store, meta);
      if (folder && meta.cwd && active.writes) await guardFolders(meta.cwd).catch((reason) => this.emit(meta.id, { type: "warning", message: "未能写入会话文件夹的忽略规则：" + errorMessage(reason) }));
      try {
        // A worker only reads; parallel workers need not each snapshot the repository.
        const versions = active.worker || !meta.cwd ? undefined : await versionStore(meta.cwd, this.store.root);
        const before = versions && await versionOf(versions);
        if (before) snapshot = { store: versions, before };
      } catch (reason) {
        this.emit(meta.id, { type: "warning", message: "未能记录轮次开始时的文件：" + errorMessage(reason) });
      }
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
      // A session that already ran keeps the rules it started with (all of them, before this switch existed).
      if (!meta.replyRules) {
        const earlier = (await this.store.messages(meta.id)).some(({ id }) => id !== user.id);
        const projectPath = meta.worktree && !meta.worktree.removed ? meta.worktree.repoRoot : meta.cwd ? await realpath(meta.cwd).catch(() => meta.cwd) : undefined;
        meta.replyRules = earlier ? { academic: true, figures: true }
          : { academic: await academicWriting(meta.cwd, projectPath ? (await this.store.projects())[projectPath]?.academicWriting : undefined), figures: !await rulesCarryFigures(meta.cwd), language: true };
      }
      const rules = meta.replyRules;
      const guidance = [rules.academic && rules.figures && settings.proactiveFigures !== false && proactiveFigures, rules.figures && (folder ? figureFormatsInFolder : figureFormats), settings.inkColors !== false && inkGuidance,
        settings.layeredReplies !== false && layerGuidance, rxGuidance, historyGuidance,
        active.kind === "main" && this.hosts && this.hooks && await this.hooks.guide(meta), rules.language && languageRule,
        agent?.manner?.(meta.configChoices[config.id]?.model ?? settings.configCache[config.id]?.find(({ category }) => category === "model")?.currentValue)].filter(Boolean).join("\n");
      // Specs in use for the project and for this conversation go with the role (sent again only when they change).
      const inUse = active.worker ? [] : await activeSpecs(this.store, meta);
      const replyRole = { ...selectedRole, instructions: [math, rules.academic && academicLayout, tableMath, fileScope, guidance, selectedRole.instructions,
        inUse.length > 0 && "以下规范对这个会话有效，回答时遵守：\n" + inUse.map(specBlock).join("\n"),
        folder && !active.worker && folderGuide(folder, Boolean(meta.cwd))].filter((part) => part !== false).join("\n") };
      const roleHash = createHash("sha256").update(JSON.stringify(replyRole)).digest("hex");
      if (active.stopped) { status = "cancelled"; return; }
      const runtime = this.acquire(active, config);
      active.runtime = runtime;
      if (runtime.alive) { active.phase = "thinking"; this.emit(meta.id, { type: "phase" }); }
      const binding = meta.bindings?.[config.id];
      // A changed role (or updated reply guidance) no longer forces a new CLI session: the new role is sent in the same session.
      const reusable = !freshNative && binding && !binding.inFlight && binding.cwd === cwd;
      const live = this.bindings.get(bindingKey);
      let nativeId: string | undefined;
      if (reusable && binding) {
        if (live?.runtime === runtime && live.id === binding.nativeSessionId) nativeId = live.id;
        else if (await runtime.restore?.(binding)) nativeId = binding.nativeSessionId;
      }
      const paths = (user.attachments ?? []).map(({ path }) => "[附件: " + path + "]");
      const history = (await this.store.messages(meta.id)).filter(({ id }) => id !== user.id);
      // The same view again, to an agent that still has it, is only mentioned.
      const viewed = user.view?.text && nativeId && binding && history.findLast(({ view }) => view)?.view?.text === user.view.text ? "[代码界面和上一条消息时一样。]" : user.view?.text;
      // Specs picked for this message only travel with it.
      const once = user.specs?.length ? (await listSpecs(this.store)).filter(({ id }) => user.specs!.includes(id)) : [];
      const request = [user.origin === "delegation" && "[" + reportLabel + "，不是用户发言]", user.content, ...paths, movedNote(user.moved), editsNote(user.edits), viewed,
        once.length > 0 && "这条消息按以下规范处理：\n" + once.map(specBlock).join("\n")].filter(Boolean).join("\n");
      let promptText = requestBlock(request);
      const agentsMdMtime = await rulesMtime(cwd);
      if (worker) {
        // The delegation wrote the task; a fixed opening goes first so that workers share a cacheable prefix.
        if (nativeId) session = "resumed";
        else nativeId = await runtime.start(cwd);
        // A worker whose CLI session could not be resumed starts over with its task, then hears this message.
        promptText = session === "resumed" ? worker.followUp + user.content
          : history.length ? worker.opening + worker.task + "\n" + worker.followUp + user.content : worker.opening + user.content;
        sentContext = promptText;
      } else if (nativeId && binding) {
        session = "resumed";
        promptText = [binding.roleHash !== roleHash && "<role>\n角色设定已更新，从这一轮起按以下要求回复：\n" + replyRole.instructions + "\n</role>",
          binding.agentsMdMtime !== agentsMdMtime && "AGENTS.md 已更新，请重新读取后再继续。",
          binding.relocated && meta.relocated && relocatedNote(meta.relocated),
          sinceLast(history, binding.lastSyncedSeq, settings.handoff.maxChars, names, meta.id), requestBlock(request)].filter(Boolean).join("\n");
        sentContext = promptText;
      } else if (!nativeId) {
        nativeId = await runtime.start(cwd);
        if (history.length || freshNative) {
          session = "new";
          const handoff = buildHandoff({
            role: replyRole, cwd, messages: history, pinned: meta.pinnedMessageIds, request,
            budget: settings.handoff, names,
            details: { title: meta.title, git: await gitOverview(meta.cwd), paths: involvedPaths(history), session: meta.id },
          });
          sentContext = handoff.text;
          promptText = handoff.text;
          if (handoff.overBudget) this.emit(meta.id, { type: "warning", message: "必选交接内容超过字符预算，已完整发送" });
        } else {
          promptText = "<role>\n" + replyRole.instructions + "\n</role>\n" + requestBlock(request);
        }
        // MEM1: no core memory is injected any more; the model searches the original history when it needs it.
      }
      if (meta.parentId && parentSyncedSeq !== undefined) {
        const parent = await this.store.get(meta.parentId);
        // What *this* agent has seen of the main session: another agent catching up in this side session does not count.
        const seen = reusable ? binding?.parentSyncedSeq ?? parentSyncedSeq : 0;
        if (parent) {
          const mainHistory = await this.store.messages(parent.id);
          const shared = !seen || !reusable ? buildHandoff({
            role: replyRole, cwd: parent.cwd ?? this.store.sessionDir(parent.id), messages: mainHistory,
            pinned: parent.pinnedMessageIds, request: "请把主会话当作旁听背景。", budget: settings.handoff, names,
            details: { title: parent.title, git: await gitOverview(parent.cwd), paths: involvedPaths(mainHistory), session: parent.id },
          }).text : sinceLast(mainHistory, seen, settings.handoff.maxChars, names, parent.id);
          if (shared) {
            promptText = "<main-context>\n" + shared + "\n</main-context>\n" + promptText;
            sentContext = promptText;
          }
            parentSyncedSeq = mainHistory.at(-1)?.seq ?? parentSyncedSeq;
            parentSeenNow = parentSyncedSeq;
        }
      }
      if (active.titleLine !== undefined) {
        promptText = (active.retitle ? retitleGuidance(meta.title) : titleGuidance) + "\n\n" + promptText;
      }
      active.nativeId = nativeId;
      nextBinding = { runtimeId: config.id, nativeSessionId: nativeId, cwd, roleHash, agentsMdMtime, inFlight: false, lastSyncedSeq: 0 };
      this.bindings.set(bindingKey, { id: nativeId, runtime });
      const choices = { ...meta.configChoices[config.id] };
      // Rymoux's own mode never reaches the agent as an option; it is told in words which one holds.
      if (agent?.modes) delete choices[agent.modes.option.id];
      if (agent?.modes && !worker) {
        promptText = (active.mayOnlyRead ? agent.modes.readOnly : agent.modes.ask) + "\n\n" + promptText;
        if (sentContext) sentContext = promptText;
      }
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
      if (!agent?.modes && !active.worker) active.writes = writesFiles(mode, Boolean(modeSetting));
      this.checkWriter(active);
      const options = runtime.options ?? [];
      const modelOption = options.find((option) => option.category === "model" || option.category === "model_config");
      model = String(modelOption?.currentValue ?? choices.model ?? "") || undefined;
      if (modelOption?.options) modelNames[config.id] = Object.fromEntries(modelOption.options.map(({ value, name }) => [value, name]));
      this.emit(meta.id, { type: "config", options });
      if (options.length && active.kind === "main") {
        // Two starting models must not overwrite each other's cached options.
        const write = this.cacheWrite.then(async () => {
          const current = await this.store.settings();
          await this.store.saveSettings({ ...current, configCache: { ...current.configCache, [config.id]: options } });
        });
        this.cacheWrite = write.catch(() => {});
        await write;
      }
      if (active.stopped) {
        status = "cancelled";
      } else {
        if ((meta.cwd || folder) && active.kind === "main") {
          figuresBefore = await figureSnapshot(cwd, folder);
          figureStart = Date.now();
        }
        // The folder the agent works in: the session's own, or Rymoux's folder for a session without one (side tabs too).
        if (!active.worker) filesBefore = await fileSnapshot(cwd, folder).catch(() => undefined);
        active.phase = "thinking";
        this.emit(meta.id, { type: "phase" });
        const result = await runtime.prompt(nativeId, { text: promptText, cwd, attachments: user.attachments ?? [], model });
        // Recents otherwise displays the injected role or title prompt. Preserve native renames on resume.
        if (runtime instanceof CodexRuntime && session !== "resumed") {
          const name = active.title || meta.title;
          await runtime.setTitle(nativeId, name).catch(() => {
            this.emit(meta.id, { type: "warning", message: "Codex 最近会话标题同步失败" });
          });
        }
        this.emit(meta.id, { type: "done", stopReason: result });
        status = result === "cancelled" ? "cancelled" : "complete";
        this.failures.delete(config.id);
      }
    } catch (cause) {
      error = errorMessage(cause);
      if (/authentication required|not logged in|ENOENT/i.test(error)) this.failures.set(config.id, error);
      this.emit(meta.id, { type: "error", message: error });
    } finally {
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
      }
      if (active.forced) {
        status = "cancelled";
        error = active.kind === "side" ? "侧栏轮次已终止" : "已强制终止，文件可能已被修改";
      }
      if (status === "failed" || active.forced) {
        this.bindings.delete(bindingKey);
        nextBinding = undefined;
      }
      for (const permission of active.permissions) active.runtime?.respond(permission.requestId, null);
      try {
        let changes: Message["changes"];
        const delivered = active.kind === "main" ? this.hooks?.delivered(meta.id) : undefined;
        if (snapshot) {
          try {
            // Workers' changes delivered in this turn belong to its record, even those made before it started.
            const overlay = delivered?.overlay.filter(({ paths }) => paths.length) ?? [];
            const { store: versions } = snapshot, outside = versions.gitDir !== undefined;
            const before = overlay.length && !outside ? await overlayTree(versions.root, snapshot.before, overlay) : snapshot.before;
            const after = await versionOf(versions);
            if (after) changes = { before, after, ...(outside && { outside }) };
            if (after && after !== before) await keep(versions, user.id, before, after);
          }
          catch (reason) {
            this.emit(meta.id, { type: "warning", message: "未能记录轮次结束时的文件：" + errorMessage(reason) });
          }
        }
        const workdir = meta.cwd || this.store.sessionDir(meta.id);
        const mine = (path: string) => active.edited.has(path) || !active.others.has(path);
        const figures = figuresBefore ? (await turnFigures(workdir, figuresBefore,
          [...active.toolPaths, ...involvedPaths([{ tools: active.tools }])], figureStart, active.text, active.folder)).filter(mine) : [];
        const files = filesBefore ? [...(await turnFiles(workdir, filesBefore, figures, active.text, active.folder).catch(() => [])).filter(mine),
          ...await writtenElsewhere(workdir, active.written, active.startedAt).catch(() => [])].slice(0, 30) : [];
        if (meta.cwd && active.cwd) await this.made?.(active.cwd, [...files, ...figures].filter((path) => !path.startsWith("/") && resultFile.test(path)),
          (path) => !filesBefore?.has(path) && !figuresBefore?.has(path), files.some((path) => codeFile.test(path)));
        const reply = record("assistant", active.text, {
          runtimeId: config.id, roleName, model, status, error, sentContext, session, usage: active.usage, tools: active.tools.length ? active.tools : undefined, remarks: active.remarks.length ? active.remarks : undefined,
          ...(figures.length ? { figures } : {}), ...(files.length ? { files } : {}), ...(changes && { changes }),
          ...((active.delegations.length || delivered?.notes.length) && { delegations: [...active.delegations, ...delivered?.notes ?? []] }),
        });
        await this.store.append(meta.id, reply);
        const bindings = { ...meta.bindings };
        // Told, and the turn went well: the agent knows where its files are now. A new session of its own never knew other places.
        const unheard = session === "resumed" && status !== "complete" && bindings[config.id]?.relocated;
        if (nextBinding) bindings[config.id] = { ...nextBinding, ...(unheard && { relocated: true as const }), lastSyncedSeq: reply.seq ?? 0, ...(parentSeenNow !== undefined && { parentSyncedSeq: parentSeenNow }) };
        else delete bindings[config.id];
        const updated = { ...meta, ...(meta.relocated && !Object.values(bindings).some(({ relocated }) => relocated) && { relocated: undefined }), runtimeId: config.id, bindings, inFlight: false, updatedAt: new Date().toISOString(),
          parentSyncedSeq: status === "complete" ? parentSyncedSeq : meta.parentSyncedSeq };
        await this.store.save(updated);
      } finally {
        this.active.delete(meta.id);
        if (active.folder && meta.cwd && active.writes && ![...this.active.values()].some((other) => other.cwd === active.cwd)) await unguardFolders(meta.cwd).catch(() => {});
        this.emit(meta.id, { type: "turn_ended" });
      }
    }
  }

  async stopAndWait(id: string) {
    const active = this.active.get(id);
    if (!active) return;
    await this.stop(id);
    await active.finished;
  }

  async stop(id: string) {
    const active = this.active.get(id);
    if (!active || active.stopped) return;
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
    // "总是允许" and "允许 24 小时" are Rymoux's own choices: remembered for this project, runtime, server and tool; the agent hears
    // only "allow once", so it never writes allow-always rules into the project or the user's home.
    if (optionId === rememberOption.optionId || optionId === alwaysOption.optionId) {
      const { runtimeId, cwd, project } = active;
      if (permission.mcp && cwd && runtimeId) void this.approvals.remember([{ project: cwd, runtimeId, ...permission.mcp }]);
      else if (permission.remember && project) void this.approvals.remember(permission.remember.map((command) => ({ project, command, ...(permission.always && { always: true as const }) })));
      optionId = optionOf(permission, "allow_once")?.optionId ?? null;
    }
    active.runtime?.respond(requestId, optionId);
    this.emit(id, { type: "permission_resolved", requestId });
    return true;
  }

  closeSide(id: string) {
    const active = this.active.get(id);
    if (active) { active.stopped = true; active.forced = true; }
    for (const [key, runtime] of this.runtimes) {
      if (key.startsWith("side:" + id + ":")) { runtime.kill(); this.runtimes.delete(key); }
    }
    this.forget(id);
  }
  async settle() { await Promise.all([...this.active.values()].map(({ finished }) => finished)); }
  close() { this.closing?.(); for (const runtime of this.runtimes.values()) runtime.kill(); }
}
