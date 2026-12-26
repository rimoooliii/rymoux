import { agent } from "./agents/index.js";
import { dshMode } from "./agents/harness.js";
// Asynchronous delegation. A main agent's delegate call queues items and returns their ids at once; each item runs as
// a worker side session when its dependencies, a concurrency slot and its write lock allow. When a worker ends,
// Rymoux checks its folder (changes, out-of-scope edits, stale reads), takes its done_when result from rx's record of
// the worker's own run, verifies its quotes, and hands the report to delegate_wait or, later, to the main session as
// a new message. Rymoux itself never runs a command a model wrote, and never undoes a change without the user.
// Items are numbered d1, d2, … per main session; inside Rymoux an item is known by its main session and number.
import { system } from "../system/index.js";
import { appendFile, copyFile, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";
import { report as compressReport, summarize } from "./compress.js";
import { workerContinue, workerFollowUp, workerPreamble, delegateGuidance } from "./delegateText.js";
import { Locks } from "./locks.js";
import { effectiveMode, modeChoices, modeOption, writesFiles } from "./modes.js";
import { pageText } from "./references.js";
import { errorMessage, type Runner, type TurnHooks, type WorkerPolicy } from "./runner.js";
import { titleFrom } from "./title.js";
import type { Store } from "./store.js";
import { resolveTier, tierGuide } from "./tiers.js";
import type { McpApproval, ConfigOption, DelegationNote, DelegationSettings, Message, RunEvent, RuntimeConfig, SessionMeta, Tier } from "./types.js";
import { changesSince, diffSince, hashFile, normalizePath, overlayTree, recoveryPoint, restore, sinceTrees, takeSnapshot, within, type Snapshot, pruneCopies } from "./workspace.js";

export class DelegateError extends Error {}

export type ItemStatus = "queued" | "waiting" | "locked" | "running" | "needs_input" | "done" | "failed" | "timeout" | "cancelled" | "interrupted";
export type Failure = "timeout" | "quota" | "crash" | "rejected" | "input";
const ended = new Set<ItemStatus>(["needs_input", "done", "failed", "timeout", "cancelled", "interrupted"]);
const pendingStates = new Set<ItemStatus>(["queued", "waiting", "locked"]);
export const statusLabel: Record<ItemStatus, string> = {
  queued: "排队", waiting: "等待依赖", locked: "等待锁", running: "运行中", needs_input: "需要输入",
  done: "完成", failed: "失败", timeout: "超时", cancelled: "已停止", interrupted: "中断",
};

export interface TaskSpec {
  goal: string; tier?: string; scope: string[]; writes: string[]; web?: boolean; doneWhen?: string; verify: boolean;
  deliverable?: string; context?: string; dependsOn: string[]; fallbackTier?: string;
}
interface WorkerRef { id: string; tierId: string; runtimeId: string; model?: string; via?: "fallback" | "switch" | "rerun" }
/** done_when: rx's record of the worker's own run after its last edit ("reused"), or nothing Rymoux could trust. */
export interface Checks { command: string; passed: boolean | null; exit?: number; source: "reused" | "unchecked" | "skipped"; summary: string; log?: string }
export interface ItemReport {
  id: string; status: ItemStatus; tier: string; worker?: string; seconds: number; summary: string; note?: string;
  observations: { file: string; lines: string; quote: string; verified: boolean }[];
  sources: { url: string; title: string; quote: string; verified: boolean }[];
  hypotheses: { claim: string; support: string; counter: string; how_to_falsify: string }[];
  /** out_of_scope: files outside `writes` that the worker's own tool calls changed; kept until the user undoes them.
   * unattributed: other changes in the folder meanwhile, by whom is unknown; never touched. */
  changes: { files: { path: string; added: number | null; removed: number | null }[]; diff?: string; diff_file?: string; reverse_patch?: string;
    out_of_scope: string[]; undone?: string[]; undone_backup?: string; unattributed: string[]; conflicts: string[] };
  checks?: Checks; coverage: { searched: string[]; not_searched: string[] }; stale_reads: string[]; question?: string;
  failure?: Failure; reason?: string; escalated?: boolean; raw?: string;
}
export interface Item {
  id: string; parent: string; batch: number; created: number;
  task: TaskSpec; tierId: string; tierNote?: string; web: boolean;
  /** What the worker may write now: the task's writes if its tier and the main session's mode allow; `granted`: ever. */
  allowed?: string[]; granted?: string[]; limitNote?: string; recovery?: string;
  status: ItemStatus; failure?: Failure; reason?: string; waiting?: string;
  worker?: string; workers: WorkerRef[];
  started?: number; finished?: number; elapsed: number;
  snapshot?: Snapshot; reads: Record<string, string | null>; ownPaths: string[]; conflicts: string[];
  report?: ItemReport; trees?: { before: string; after: string };
  consumed?: boolean; delivered?: boolean; recorded?: boolean; escalated?: boolean;
  next?: string; rejected: number; tools: number; lastEdit?: number; context?: number; question?: string;
  activity?: string;
}
interface ParentState { next: number; batch: number; items: Item[]; outbox: string[]; firstReady?: number; paused?: boolean }
type Action = { kind: "message"; text: string } | { kind: "model"; model: string } | { kind: "handoff"; tierId: string; why: string } | { kind: "rerun"; tierId: string } | { kind: "cancel" };
/** A worker turn, registered as soon as it is scheduled: a stop that comes before its CLI turn starts is held until then. */
interface Run { worker?: string; policy?: WorkerPolicy; started?: boolean; held?: boolean; reason?: "timeout" | "tools" | "cancel"; action?: Action; timer?: ReturnType<typeof setTimeout> }
/** An item's key inside Rymoux: numbers repeat across main sessions. */
export const itemKey = (item: { parent: string; id: string }) => item.parent + "/" + item.id;

const clip = (value: unknown, max: number) => typeof value === "string" ? (value.length > max ? value.slice(0, max - 1) + "…" : value) : "";
const strings = (value: unknown) => (Array.isArray(value) ? value : typeof value === "string" ? [value] : [])
  .map((item) => typeof item === "number" ? String(item) : item).filter((item): item is string => typeof item === "string" && item.trim() !== "");
const squash = (value: string) => value.replace(/\s+/g, " ").trim();
const quota = /rate.?limit|quota|429|usage limit|insufficient|overloaded|too many requests|额度|限流|余额/i;

/** The worker's JSON report: the last fenced block that parses, else the outermost braces. */
export function parseReport(reply: string): Record<string, unknown> | undefined {
  const fenced = [...reply.matchAll(/```(?:json)?[ \t]*\n([\s\S]*?)```/g)].map((match) => match[1]).reverse();
  const braces = reply.indexOf("{") >= 0 ? [reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1)] : [];
  for (const candidate of [...fenced, ...braces]) {
    try {
      const value: unknown = JSON.parse(candidate);
      if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
    } catch { /* try the next candidate */ }
  }
}

function lineRange(value: unknown): [number, number] | undefined {
  const numbers = (Array.isArray(value) ? value.map(String) : String(value ?? "").match(/\d+/g) ?? []).map(Number).filter((n) => n > 0);
  if (!numbers.length) return;
  return [Math.min(numbers[0], numbers.at(-1)!), Math.max(numbers[0], numbers.at(-1)!)];
}
/** Whether `quote` occurs in `file` within a few lines of `lines`. Only files inside the working folder are read. */
export async function checkQuote(root: string, file: unknown, lines: unknown, quote: unknown, slack = 3) {
  const wanted = typeof quote === "string" ? squash(quote) : "";
  const range = lineRange(lines);
  if (!wanted || !range || typeof file !== "string" || !file) return false;
  try {
    const path = await realpath(resolve(root, file));
    if (path !== root && !path.startsWith(root + sep)) return false;
    const info = await stat(path);
    if (!info.isFile() || info.size > 8 * 1024 * 1024) return false;
    const rows = (await readFile(path, "utf8")).split("\n");
    return squash(rows.slice(Math.max(0, range[0] - 1 - slack), Math.min(rows.length, range[1] + slack)).join("\n")).includes(wanted);
  } catch { return false; }
}

/** The delegate call's tasks, checked; `depends_on` resolved to item ids ("2" is the 2nd task of this call). */
export function parseTasks(input: unknown, firstId: number, maxTasks: number): TaskSpec[] {
  const body = (input ?? {}) as Record<string, unknown>;
  if (!Array.isArray(body.tasks) || !body.tasks.length) throw new DelegateError("tasks 至少要有 1 项");
  if (body.tasks.length > maxTasks) throw new DelegateError(`每次最多下派 ${maxTasks} 项，这次有 ${body.tasks.length} 项`);
  return body.tasks.map((value, index) => {
    const task = (value ?? {}) as Record<string, unknown>;
    const goal = typeof task.goal === "string" ? task.goal.trim() : "";
    if (!goal) throw new DelegateError(`第 ${index + 1} 项缺少 goal`);
    const dependsOn = strings(task.depends_on).map((ref) => {
      const position = /^#?(\d+)$/.exec(ref.trim());
      if (position) {
        const n = Number(position[1]);
        if (n < 1 || n > (body.tasks as unknown[]).length || n === index + 1) throw new DelegateError(`第 ${index + 1} 项的 depends_on「${ref}」不是本次的其他任务`);
        return "d" + (firstId + n - 1);
      }
      if (!/^d\d+$/.test(ref.trim())) throw new DelegateError(`第 ${index + 1} 项的 depends_on「${ref}」无法识别`);
      return ref.trim();
    });
    return {
      goal, scope: strings(task.scope), writes: strings(task.writes), dependsOn,
      ...(typeof task.tier === "string" && task.tier.trim() && { tier: task.tier.trim() }),
      ...(typeof task.web === "boolean" && { web: task.web }),
      ...(typeof task.done_when === "string" && task.done_when.trim() && { doneWhen: task.done_when.trim() }),
      verify: task.verify !== false,
      ...(typeof task.deliverable === "string" && task.deliverable.trim() && { deliverable: task.deliverable.trim() }),
      ...(typeof task.context === "string" && task.context.trim() && { context: task.context.trim() }),
      ...(typeof task.fallback_tier === "string" && task.fallback_tier.trim() && { fallbackTier: task.fallback_tier.trim() }),
    };
  });
}

/** The option ids a runtime uses for model, effort and permission mode, from its live or cached options. */
function workerChoices(config: RuntimeConfig, options: ConfigOption[] | undefined, tier: Tier, writes: boolean) {
  const choices: Record<string, string | boolean> = {};
  const model = options?.find(({ category }) => category === "model" || category === "model_config");
  if (tier.model) choices[model?.id ?? "model"] = tier.model;
  const effort = options?.find(({ category }) => category === "thought_level");
  if (tier.effort && effort) choices[effort.id] = tier.effort;
  return { ...choices, ...workerMode(config, options, writes) };
}
/** A worker asks before edits and commands, and Rymoux answers by its rules: so its edits are checked by path and its
 * commands by what they do. A worker that may not write gets the runtime's read-only mode. */
function workerMode(config: RuntimeConfig, options: ConfigOption[] | undefined, writes: boolean): Record<string, string> {
  if (agent(config.id)?.localMode) return { [dshMode.id]: writes ? "ask" : "read-only" };
  const mode = modeOption(options);
  const values = modeChoices(mode);
  const chosen = writes ? values.find(({ level }) => level === 1)?.value
    : values.find(({ value }) => value === config.readOnlyMode)?.value ?? values.find(({ level }) => level === 0)?.value;
  return mode && chosen ? { [mode.id]: chosen } : {};
}

export interface DelegationsOptions {
  store: Store; runner: Runner; locks?: Locks; records: string; rxLogs: string;
  options: (runtimeId: string) => ConfigOption[] | undefined;
  notice?: (sessionId: string, text: string) => void;
  /** The name of the tier's runtime when its command is not installed on this Mac. */
  notInstalled?: (runtimeId: string) => string | undefined;
  /** Coalescing window for automatic continuation, in milliseconds. */
  window?: number;
}

export class Delegations implements TurnHooks {
  private states = new Map<string, ParentState>();
  private runs = new Map<string, Run>();
  private waiters: { parent: string; ids: string[]; mode: "any" | "all"; resolve: () => void }[] = [];
  private unavailable = new Map<string, number>();
  private queue = Promise.resolve();
  private deliveries = new Map<string, Item[]>();
  private parentReads = new Map<string, { path: string; partial: boolean; at: number }[]>();
  private flushing = new Set<string>();
  private flushTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private stopping = false;
  private background = new Set<Promise<void>>();
  readonly locks: Locks;
  private store: Store; private runner: Runner;

  constructor(private o: DelegationsOptions) {
    this.store = o.store; this.runner = o.runner; this.locks = o.locks ?? new Locks();
    this.runner.watch((id, event) => this.observe(id, event));
  }

  // A turn can already be off the runner's active list while its report is being written.
  private track(work: Promise<void>) {
    if (!system.turnReview) return;
    this.background.add(work);
    const done = () => this.background.delete(work);
    void work.then(done, done);
  }
  stopScheduling() {
    this.stopping = true;
    for (const timer of this.flushTimers.values()) clearTimeout(timer);
    this.flushTimers.clear();
  }
  async finishWrites() {
    if (!this.stopping) return;
    await this.queue;
    while (this.background.size) await Promise.all(this.background);
    await Promise.all(this.saving.values());
  }

  // ---------- state ----------
  private file(parent: string) { return join(this.store.sessionDir(parent), "delegation.json"); }
  private async state(parent: string) {
    let state = this.states.get(parent);
    if (!state) {
      state = await readFile(this.file(parent), "utf8").then((text) => JSON.parse(text) as ParentState, () => ({ next: 1, batch: 0, items: [], outbox: [] }));
      this.states.set(parent, state);
    }
    return state;
  }
  private saving = new Map<string, Promise<void>>();
  private async save(parent: string) {
    const state = this.states.get(parent);
    if (!state) return;
    const write = (this.saving.get(parent) ?? Promise.resolve()).then(async () => {
      if (!existsSync(this.store.sessionDir(parent))) return;
      const body = JSON.stringify({ ...state, items: state.items.map(({ activity: _activity, ...item }) => item) });
      const temporary = this.file(parent) + ".tmp";
      await writeFile(temporary, body, { mode: 0o600 });
      await system.replace(temporary, this.file(parent));
    }).catch((error) => console.error("无法保存下派状态：" + errorMessage(error)));
    this.saving.set(parent, write);
    await write;
  }
  private find(state: ParentState, id: string) { return state.items.find((item) => item.id === id); }
  private async item(parent: string, id: string) {
    const item = this.find(await this.state(parent), id);
    if (!item) throw new DelegateError(`没有编号为 ${id} 的下派项`);
    return item;
  }
  private changed(item: Item) {
    this.runner.announce(item.parent, { type: "delegation", item: item.id, status: item.status });
    void this.save(item.parent);
    this.checkWaiters();
  }

  /** Marks what a restart cut short as interrupted, keeps its partial work, and tells the main sessions. */
  async init() {
    const sessions = await readdir(join(this.store.root, "sessions")).catch(() => [] as string[]);
    for (const parent of sessions) {
      if (!existsSync(join(this.store.root, "sessions", parent, "delegation.json"))) continue;
      const state = await this.state(parent);
      for (const item of state.items.filter(({ status }) => !ended.has(status))) {
        await this.finish(item, "interrupted", { reason: "Rymoux 重启或更新时这项还没完成；已做的改动保留" });
      }
    }
  }

  private async settings() { return (await this.store.settings()).delegation as DelegationSettings; }
  private tierOf(settings: DelegationSettings, item: Item) {
    return settings.tiers.find(({ id }) => id === item.tierId) ?? resolveTier(settings).tier;
  }
  /** Work for a tier whose runtime is not installed is refused at once, with what to do about it. */
  private requireInstalled(settings: DelegationSettings, tier: Tier) {
    const label = this.o.notInstalled?.(tier.runtimeId);
    if (label === undefined) return;
    const others = settings.tiers.filter(({ runtimeId }) => this.o.notInstalled?.(runtimeId) === undefined).map(({ name }) => `「${name}」`).join("、");
    throw new DelegateError(`「${tier.name}」档的运行时 ${label} 未安装，没有下派。` + (others ? `可以改用${others}档，` : "") +
      "或请用户在“设置 → 运行时”查看安装命令、在“设置 → 下派”换一个已安装的运行时。");
  }
  private note(item: Item) { return [item.tierNote, item.limitNote].filter(Boolean).join("；") || undefined; }

  /** Whether the main session's current permission mode lets it change files. */
  private async parentWrites(parent: SessionMeta | undefined) {
    if (!parent) return false;
    const config = (await this.store.settings()).runtimes.find(({ id }) => id === parent.runtimeId);
    if (!config || config.kind === "openai-chat") return false;
    const options = agent(config.id)?.localMode ? [dshMode] : this.o.options(config.id);
    const mode = effectiveMode(options, parent.configChoices[config.id], "main", config.readOnlyMode);
    return writesFiles(mode, Boolean(modeOption(options)));
  }
  /** A worker's rights, the least of its tier's, its task's and its main session's current mode. Worked out again
   * whenever a worker turn starts: a new task, a tier or model switch, a fallback, a message, a continuation. */
  private async permit(item: Item, settings?: DelegationSettings) {
    settings ??= await this.settings();
    const tier = this.tierOf(settings, item);
    const parentWrites = await this.parentWrites(await this.store.get(item.parent));
    item.allowed = tier.writes && parentWrites ? item.task.writes : [];
    item.granted = [...new Set([...item.granted ?? [], ...item.allowed])];
    item.web = tier.web && item.task.web !== false;
    item.limitNote = !item.task.writes.length || item.allowed.length ? undefined
      : !tier.writes ? `「${tier.name}」档不能改文件，已按只读执行` : "主会话是只读模式，worker 也按只读执行";
    return item.allowed;
  }
  /** The main session's mode changed: a worker that may no longer write loses its write rights at once. */
  async parentChanged(parent: string) {
    const state = this.states.get(parent);
    if (!state || await this.parentWrites(await this.store.get(parent))) return;
    for (const item of state.items) {
      if (!item.allowed?.length || ended.has(item.status)) continue;
      item.allowed = [];
      item.limitNote = "主会话已切换为只读，写权限已收回";
      const policy = this.runs.get(itemKey(item))?.policy;
      if (policy) policy.writes = [];
      this.locks.release(itemKey(item));
      this.changed(item);
    }
  }

  // ---------- tools ----------
  async delegate(parent: string, input: unknown) {
    const meta = await this.store.get(parent);
    if (!meta || meta.kind === "side") throw new DelegateError("只有主会话可以下派");
    if (!meta.cwd) throw new DelegateError("主会话没有工作目录，worker 无从工作");
    const folder = await realpath(meta.cwd);
    const settings = await this.settings();
    const state = await this.state(parent);
    const tasks = parseTasks(input, state.next, settings.maxTasks);
    for (const [index, task] of tasks.entries()) {
      for (const path of [...task.writes, ...task.scope]) {
        if (normalizePath(folder, path) === undefined) throw new DelegateError(`第 ${index + 1} 项的路径「${path}」在工作目录以外`);
      }
      task.writes = task.writes.map((path) => normalizePath(folder, path)!);
      this.requireInstalled(settings, resolveTier(settings, task.tier).tier);
      for (const ref of task.dependsOn) if (!this.find(state, ref) && !tasks.some((_, i) => "d" + (state.next + i) === ref)) throw new DelegateError(`第 ${index + 1} 项依赖的 ${ref} 不存在`);
    }
    state.batch++;
    const created: Item[] = [];
    for (const task of tasks) {
      const { tier, note } = resolveTier(settings, task.tier);
      const item: Item = {
        id: "d" + state.next++, parent, batch: state.batch, created: Date.now(), task, tierId: tier.id, ...(note && { tierNote: note }),
        web: false, status: "queued", workers: [], elapsed: 0, reads: {}, ownPaths: [], conflicts: [], rejected: 0, tools: 0,
      };
      await this.permit(item, settings);
      state.items.push(item);
      created.push(item);
    }
    await this.save(parent);
    const names = [...new Set(created.map((item) => this.tierOf(settings, item).name))].join("、");
    this.runner.delegated(parent, `下派 ${created.length} 项（${created[0].id}${created.length > 1 ? "–" + created.at(-1)!.id : ""}）· ${names}`,
      { items: created.map(({ id }) => id), workers: [], seconds: 0 });
    for (const item of created) this.changed(item);
    this.pump();
    return { items: created.map((item) => ({ id: item.id, tier: this.tierOf(settings, item).name, status: item.status, ...(this.note(item) && { note: this.note(item) }) })),
      note: "已排队，不等完成。需要结果时调用 delegate_wait；回合结束后还没取的，完成时会作为新消息交给你。" };
  }

  async wait(parent: string, input: unknown, signal?: AbortSignal) {
    const body = (input ?? {}) as { ids?: unknown; mode?: unknown; max_wait?: unknown };
    const state = await this.state(parent);
    const asked = strings(body.ids);
    const ids = asked.length ? asked : state.items.filter((item) => !item.consumed).map(({ id }) => id);
    for (const id of ids) if (!this.find(state, id)) throw new DelegateError(`没有编号为 ${id} 的下派项`);
    const mode = body.mode === "all" ? "all" : "any";
    const seconds = Math.min(45, Math.max(0, Number(body.max_wait ?? 45) || 0));
    const ready = () => {
      const done = ids.filter((id) => ended.has(this.find(state, id)!.status));
      return ids.length === 0 || (mode === "any" ? done.length > 0 : done.length === ids.length);
    };
    if (!ready() && seconds > 0) {
      await new Promise<void>((resolve) => {
        const waiter = { parent, ids, mode, resolve: () => finish() } as const;
        const timer = setTimeout(() => finish(), seconds * 1000);
        const abort = () => finish();
        signal?.addEventListener("abort", abort, { once: true });
        const finish = () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
          this.waiters = this.waiters.filter((entry) => entry !== waiter);
          resolve();
        };
        this.waiters.push(waiter);
      });
    }
    const done = ids.map((id) => this.find(state, id)!).filter((item) => ended.has(item.status));
    for (const item of done) this.deliver(item);
    await this.save(parent);
    return { done: done.map((item) => item.report), pending: ids.map((id) => this.find(state, id)!).filter((item) => !ended.has(item.status)).map((item) => this.brief(item)) };
  }

  async status(parent: string, input: unknown) {
    const state = await this.state(parent);
    const ids = strings((input as { ids?: unknown } | undefined)?.ids);
    const items = ids.length ? ids.map((id) => this.find(state, id) ?? (() => { throw new DelegateError(`没有编号为 ${id} 的下派项`); })()) : state.items;
    return { items: items.map((item) => this.brief(item)) };
  }

  private brief(item: Item) {
    const seconds = Math.round((item.elapsed + (item.status === "running" && item.started ? Date.now() - item.started : 0)) / 1000);
    return { id: item.id, status: item.status, label: statusLabel[item.status], seconds, ...(item.activity && { doing: item.activity }),
      ...(item.waiting && !ended.has(item.status) && { waiting: item.waiting }), ...(item.question && { question: item.question }),
      ...(item.report && { summary: item.report.summary }), ...(item.consumed && { taken: true }) };
  }

  /** delegate_message, and the panel's 补充说明: interrupts a running worker, or continues an ended one. */
  async message(parent: string, id: string, text: string) {
    if (!text.trim()) throw new DelegateError("消息不能为空");
    const item = await this.item(parent, id);
    const words = "主 agent 的补充说明：\n" + text.trim() + "\n按补充说明继续完成任务。";
    return this.act(item, { kind: "message", text: words }, () => { item.next = words; });
  }
  async cancel(parent: string, ids: string[]) {
    const results = [];
    for (const id of ids) {
      const item = await this.item(parent, id);
      if (ended.has(item.status)) { results.push({ id, status: item.status }); continue; }
      if (pendingStates.has(item.status)) await this.finish(item, "cancelled", { reason: "开始前被停止" });
      else this.stop(item, "cancel", { kind: "cancel" });
      results.push({ id, status: "cancelled" });
    }
    return { items: results };
  }
  /** Same runtime: interrupt, switch the model, continue with the whole history. */
  async switchModel(parent: string, id: string, model: string) {
    const item = await this.item(parent, id);
    if (!item.worker) throw new DelegateError("这一项还没有 worker");
    return this.act(item, { kind: "model", model }, async () => { await this.setModel(item, model); item.next = workerContinue; });
  }
  /** Another tier: hand the progress over to a worker on it. */
  async switchTier(parent: string, id: string, tierId: string) {
    const item = await this.item(parent, id);
    const settings = await this.settings();
    if (!settings.tiers.some(({ id: tier }) => tier === tierId)) throw new DelegateError("没有这个档次");
    this.requireInstalled(settings, settings.tiers.find(({ id: tier }) => tier === tierId)!);
    return this.act(item, { kind: "handoff", tierId, why: "改由另一档接着做" }, async () => { item.next = await this.handoff(item, tierId, "改由另一档接着做", "switch"); });
  }
  /** The same task from scratch on a tier. */
  async rerun(parent: string, id: string, tierId: string) {
    const item = await this.item(parent, id);
    const settings = await this.settings();
    if (!settings.tiers.some(({ id: tier }) => tier === tierId)) throw new DelegateError("没有这个档次");
    this.requireInstalled(settings, settings.tiers.find(({ id: tier }) => tier === tierId)!);
    return this.act(item, { kind: "rerun", tierId }, async () => { await this.fresh(item, tierId, "rerun"); });
  }
  private async act(item: Item, action: Action, ifEnded: () => void | Promise<void>) {
    if (item.status === "running") { this.stop(item, undefined, action); return { id: item.id, status: "running" }; }
    if (pendingStates.has(item.status) && action.kind !== "message") throw new DelegateError("这一项还没开始");
    if (pendingStates.has(item.status)) { item.task.context = [item.task.context, "补充：" + (action as { text: string }).text].filter(Boolean).join("\n"); this.changed(item); return { id: item.id, status: item.status }; }
    await ifEnded();
    Object.assign(item, { status: "queued", report: undefined, consumed: false, delivered: false, recorded: false, failure: undefined, reason: undefined, question: undefined });
    this.changed(item);
    this.pump();
    return { id: item.id, status: "queued" };
  }
  private stop(item: Item, reason: Run["reason"], action?: Action) {
    const run = this.runs.get(itemKey(item));
    if (!run) return;
    run.reason ??= reason;
    if (action) run.action = action;
    if (run.worker && run.started) void this.runner.stop(run.worker);
    else run.held = true;
  }

  // ---------- scheduling ----------
  pump() {
    if (this.stopping) return;
    this.queue = this.queue.then(() => this.schedule()).catch((error) => console.error("下派调度失败：" + errorMessage(error)));
  }

  private async schedule() {
    const settings = await this.settings();
    const all = [...this.states.values()].flatMap(({ items }) => items);
    const running = () => all.filter((item) => item.status === "running");
    for (const state of this.states.values()) {
      for (const item of state.items) {
        if (this.stopping) return;
        if (!pendingStates.has(item.status)) continue;
        const deps = item.task.dependsOn.map((id) => this.find(state, id));
        const failed = deps.find((dep) => dep && ended.has(dep.status) && dep.status !== "done");
        if (failed) { await this.finish(item, "failed", { failure: "rejected", reason: `前置项 ${failed.id} ${statusLabel[failed.status]}，没有开始` }); continue; }
        const open = deps.filter((dep) => dep && dep.status !== "done");
        if (open.length) { this.wait_(item, "waiting", "等待 " + open.map((dep) => "#" + dep!.id).join("、")); continue; }
        let tier = this.tierOf(settings, item);
        if ((this.unavailable.get(tier.id) ?? 0) > Date.now()) {
          const fallback = item.task.fallbackTier && resolveTier(settings, item.task.fallbackTier);
          if (fallback && !fallback.note && fallback.tier.id !== tier.id && !this.o.notInstalled?.(fallback.tier.runtimeId)) { item.tierId = fallback.tier.id; item.escalated = true; tier = fallback.tier; }
          else { this.wait_(item, "queued", `「${tier.name}」档暂时不可用（额度或限流）`); continue; }
        }
        if (running().length >= settings.concurrency) { this.wait_(item, "queued", "等待空闲名额"); continue; }
        if (tier.concurrency && running().filter(({ tierId }) => tierId === tier.id).length >= tier.concurrency) { this.wait_(item, "queued", `等待「${tier.name}」档空闲`); continue; }
        const writes = await this.permit(item, settings);
        if (writes.length) {
          const meta = await this.store.get(item.parent);
          if (!meta?.cwd) { await this.finish(item, "failed", { failure: "crash", reason: "主会话已没有工作目录" }); continue; }
          const folder = await realpath(meta.cwd);
          if (!this.locks.acquire(folder, { item: itemKey(item), parent: item.parent, label: `#${item.id}（${tier.name}）`, paths: writes })) {
            const holder = this.locks.holder(folder, writes, itemKey(item))!;
            this.wait_(item, "locked", `等待 ${holder.label} 释放 ${holder.paths.join("、")}`);
            continue;
          }
        }
        item.status = "running";
        item.waiting = undefined;
        item.started = Date.now();
        this.runs.set(itemKey(item), {});
        this.changed(item);
        this.track(this.turn(item, item.next ?? await this.taskText(item)).catch(async (error) => {
          if (!this.stopping) await this.finish(item, "failed", { failure: "crash", reason: errorMessage(error) });
        }));
        item.next = undefined;
      }
    }
  }
  private wait_(item: Item, status: ItemStatus, why: string) {
    if (item.status === status && item.waiting === why) return;
    item.status = status;
    item.waiting = why;
    this.changed(item);
  }

  // ---------- one worker turn ----------
  private async taskText(item: Item) {
    const meta = await this.store.get(item.parent);
    const folder = meta?.cwd ? await realpath(meta.cwd) : "";
    const rules = ["AGENTS.md", "CLAUDE.md", "GEMINI.md", ".cursorrules", ".github/copilot-instructions.md"].filter((name) => folder && existsSync(join(folder, name)));
    const state = await this.state(item.parent);
    const deps = item.task.dependsOn.map((id) => this.find(state, id)).filter((dep): dep is Item => Boolean(dep?.report));
    const t = item.task;
    return ["<task>", "编号：" + item.id, "项目规则文件：" + (rules.join("、") || "无"), "目标：" + t.goal,
      "范围：" + (t.scope.join("、") || "由你判断"), "可改：" + (item.allowed?.join("、") || "无（只读）"), "联网：" + (item.web ? "可以" : "不可以"),
      ...(t.doneWhen ? ["完成标准：" + t.doneWhen + (t.verify ? "（Rymoux 只采用你在最后一次改文件之后用 rx 跑这条命令的记录）" : "")] : []),
      ...(t.deliverable ? ["要交回：" + t.deliverable] : []),
      ...(t.context ? ["已知情况和当前怀疑：", t.context] : []),
      ...(deps.length ? ["前置任务的结果：", ...deps.map((dep) => `[${dep.id}] ` + JSON.stringify(this.compact(dep.report!)))] : []),
      ...(system.workerNote ? ["命令：" + system.workerNote] : []), "</task>"].join("\n");
  }
  /** A report without its inline diff, for handing to a dependent or a successor. */
  private compact(report: ItemReport) {
    const { changes, ...rest } = report;
    return { ...rest, changes: { files: changes.files, diff_file: changes.diff_file } };
  }

  private async ensureWorker(item: Item, tier: Tier, config: RuntimeConfig, via?: WorkerRef["via"]) {
    if (item.worker && await this.store.get(item.worker)) return (await this.store.get(item.worker))!;
    const parent = (await this.store.get(item.parent))!;
    const choices = workerChoices(config, this.o.options(config.id), tier, Boolean(item.allowed?.length));
    const meta = await this.store.create({ title: titleFrom(item.task.goal) || "协作任务", cwd: parent.cwd, parentId: parent.id,
      worker: { item: item.id, tier: tier.id }, choices }, config.id);
    item.worker = meta.id;
    item.workers.push({ id: meta.id, tierId: tier.id, runtimeId: config.id, ...(tier.model && { model: tier.model }), ...(via && { via }) });
    return meta;
  }
  private async setModel(item: Item, model: string) {
    const meta = item.worker ? await this.store.get(item.worker) : undefined;
    if (!meta) throw new DelegateError("找不到 worker 会话");
    const option = this.o.options(meta.runtimeId)?.find(({ category }) => category === "model" || category === "model_config");
    meta.configChoices = { ...meta.configChoices, [meta.runtimeId]: { ...meta.configChoices[meta.runtimeId], [option?.id ?? "model"]: model } };
    await this.store.save(meta);
    const ref = item.workers.find(({ id }) => id === meta.id);
    if (ref) ref.model = model;
  }
  /** A new worker on `tierId` with the original task, for a rerun or as the successor of a handoff. */
  private async fresh(item: Item, tierId: string, via: WorkerRef["via"]) {
    item.tierId = tierId;
    item.worker = undefined;
    const settings = await this.settings();
    const tier = this.tierOf(settings, item);
    const config = (await this.store.settings()).runtimes.find(({ id }) => id === tier.runtimeId);
    if (!config) throw new DelegateError("档次的运行时不存在");
    await this.ensureWorker(item, tier, config, via);
  }
  /** What the next tier needs to carry on: what the worker said, what it changed, what is left. */
  private async handoff(item: Item, tierId: string, why: string, via: WorkerRef["via"]) {
    const previous = item.worker;
    const messages = previous ? await this.store.messages(previous) : [];
    const said = messages.filter(({ role }) => role === "assistant").map(({ content, tools }) => [content.trim(), ...(tools ?? []).slice(-12).map(({ title }) => "· " + title)].filter(Boolean).join("\n")).join("\n---\n");
    const settings = await this.settings();
    const from = this.tierOf(settings, item).name;
    const work = item.snapshot ? await this.workspace(item) : undefined;
    await this.fresh(item, tierId, via);
    return [await this.taskText(item), "<handoff>",
      `接手说明：这项任务之前由「${from}」档的 worker 做了一部分（${why}）。从它停下的地方接着做，不要从头重做。`,
      "它的进展：", clip(said, 4000) || "（没有留下文字）",
      "已做的改动：", work?.diff.patch ? clip(work.diff.patch, 6000) : "（没有改动）",
      "未完成的部分：" + why, "</handoff>"].join("\n");
  }

  private async turn(item: Item, text: string): Promise<void> {
    if (this.stopping) return;
    const run: Run = this.runs.get(itemKey(item)) ?? {};
    this.runs.set(itemKey(item), run);
    const settings = await this.settings();
    const store = (await this.store.settings());
    const tier = this.tierOf(settings, item);
    const config = store.runtimes.find(({ id }) => id === tier.runtimeId);
    const parent = await this.store.get(item.parent);
    if (!config || config.kind === "openai-chat" || !parent?.cwd) {
      this.runs.delete(itemKey(item));
      return !parent?.cwd ? this.finish(item, "failed", { failure: "crash", reason: "主会话已没有工作目录" })
        : this.finish(item, "failed", { failure: "rejected", reason: `「${tier.name}」档的运行时不能执行任务` });
    }
    const folder = await realpath(parent.cwd);
    let writes = await this.permit(item, settings);
    // A continued item keeps its lock; one whose rights came back while another holds the files works read-only.
    if (writes.length && !this.locks.acquire(folder, { item: itemKey(item), parent: item.parent, label: `#${item.id}（${tier.name}）`, paths: writes })) {
      item.allowed = writes = [];
      item.limitNote = "要改的文件被其他任务锁定，这一轮按只读执行";
    }
    const meta = await this.ensureWorker(item, tier, config);
    // The mode follows the rights of this turn: a worker whose write rights were taken back continues read-only.
    const mode = workerMode(config, this.o.options(config.id), writes.length > 0);
    if (Object.entries(mode).some(([key, value]) => meta.configChoices[config.id]?.[key] !== value)) {
      meta.configChoices = { ...meta.configChoices, [config.id]: { ...meta.configChoices[config.id], ...mode } };
      await this.store.save(meta);
    }
    if (!item.snapshot) {
      item.snapshot = await takeSnapshot(parent.cwd, join(this.store.root, "snapshots"));
      if (item.snapshot.kind === "files") await pruneCopies(join(this.store.root, "snapshots"));
    }
    // A worker that may change files gets a recovery point of the whole work tree first (Git only).
    if (writes.length && !item.recovery && item.snapshot.kind === "git") {
      item.recovery = await recoveryPoint(item.snapshot, `${item.parent.slice(0, 8)}-${item.id}`).catch((error: unknown) => {
        this.runner.announce(item.parent, { type: "warning", message: `未能为 #${item.id} 建立恢复点：` + errorMessage(error) });
        return undefined;
      });
    }
    const policy: WorkerPolicy = { item: item.id, writes: [...item.allowed ?? []], web: item.web, label: `#${item.id}（${tier.name}）` };
    this.locks.update(itemKey(item), { worker: meta.id });
    Object.assign(run, { worker: meta.id, policy });
    // Stopped, or given a message or another model, before it began: act on that without starting the CLI turn.
    if (run.held) { this.runs.delete(itemKey(item)); return this.after(item, run); }
    const begun = Date.now();
    const limit = settings.timeLimitMinutes * 60_000 - item.elapsed;
    run.timer = setTimeout(() => this.stop(item, "timeout"), Math.max(1000, limit));
    const unsubscribe = this.runner.subscribe(meta.id, (event) => this.workerEvent(item, [folder, parent.cwd!], event));
    let failure: string | undefined;
    try {
      const task = await this.taskText(item);
      if (this.stopping) return;
      await this.runner.start(meta, text, config, [], { worker: { delegatedBy: item.parent, opening: workerPreamble, followUp: workerFollowUp, task, policy } });
      run.started = true;
      if (run.held) void this.runner.stop(meta.id);
      this.changed(item);
      await this.runner.finished(meta.id);
    } catch (error) {
      failure = errorMessage(error);
    } finally {
      clearTimeout(run.timer);
      unsubscribe();
      this.runs.delete(itemKey(item));
      item.elapsed += Date.now() - begun;
    }
    // Leave the saved running status for init() to recover as interrupted on the next launch.
    if (this.stopping) return;
    if (failure !== undefined) return this.finish(item, "failed", { failure: "crash", reason: failure });
    item.activity = undefined;
    // A worker holds a whole CLI process; later messages resume its saved session.
    this.runner.closeSide(meta.id);
    return this.after(item, run);
  }

  private workerEvent(item: Item, folders: string[], event: RunEvent) {
    const folder = folders[0];
    if (event.type === "context") { item.context = event.used; return; }
    if (event.type === "warning" && event.message.startsWith("已按下派规则拒绝")) { item.rejected++; return; }
    if (event.type !== "tool") return;
    item.tools++;
    const paths = (event.paths ?? []).map((path) => normalizePath(folders, path)).filter((path): path is string => path !== undefined);
    if (event.kind === "read") for (const path of paths) if (!(path in item.reads)) {
      item.reads[path] = null;
      void hashFile(join(folder, path)).then((hash) => { item.reads[path] = hash ?? null; });
    }
    if (["edit", "delete", "move"].includes(event.kind ?? "")) { item.lastEdit = Date.now(); for (const path of paths) if (!item.ownPaths.includes(path)) item.ownPaths.push(path); }
    const verb = event.kind === "read" ? "读取" : event.kind === "edit" ? "修改" : event.kind === "search" ? "搜索" : event.kind === "execute" ? "运行" : event.kind === "fetch" ? "联网" : "";
    const what = paths[0] ?? event.title ?? "";
    if (event.status !== "completed" && event.status !== "failed") item.activity = clip([verb, what].filter(Boolean).join(" "), 80);
    if (item.tools > 0 && item.tools % 5 === 0) this.runner.announce(item.parent, { type: "delegation", item: item.id, status: item.status });
    void this.settings().then((settings) => { if (item.tools > settings.toolLimit) this.stop(item, "tools"); });
  }

  private async after(item: Item, run: Run) {
    const action = run.action;
    if (action?.kind === "message") return this.turn(item, action.text);
    if (action?.kind === "model") { await this.setModel(item, action.model); return this.turn(item, workerContinue); }
    if (action?.kind === "handoff") return this.turn(item, await this.handoff(item, action.tierId, action.why, "switch"));
    if (action?.kind === "rerun") { await this.fresh(item, action.tierId, "rerun"); return this.turn(item, await this.taskText(item)); }
    const settings = await this.settings();
    const reply = item.worker ? (await this.store.messages(item.worker)).at(-1) : undefined;
    let status: ItemStatus = "done", failure: Failure | undefined, reason: string | undefined;
    if (run.reason === "timeout") { status = "timeout"; failure = "timeout"; reason = `超过 ${settings.timeLimitMinutes} 分钟`; }
    else if (run.reason === "tools") { status = "timeout"; failure = "timeout"; reason = `工具调用超过 ${settings.toolLimit} 次`; }
    else if (run.reason === "cancel" || reply?.status === "cancelled") { status = "cancelled"; reason = "已停止"; }
    else if (!reply || reply.role !== "assistant") { status = "failed"; failure = "crash"; reason = "worker 没有回复"; }
    else if (reply.status === "failed") {
      status = "failed";
      failure = quota.test(reply.error ?? "") ? "quota" : "crash";
      reason = reply.error ?? "worker 出错";
      if (failure === "quota") this.unavailable.set(item.tierId, Date.now() + 10 * 60_000);
    } else if (reply.status === "interrupted") { status = "interrupted"; reason = "worker 被中断"; }
    else {
      const parsed = parseReport(reply.content);
      if (parsed?.status === "needs_input") { status = "needs_input"; failure = "input"; item.question = clip(parsed.question, 600) || "worker 需要更多说明"; }
      else if (parsed?.status === "failed") { status = "failed"; failure = item.rejected ? "rejected" : undefined; reason = clip(parsed.summary, 300) || "worker 报告失败"; }
    }
    if (failure && ["timeout", "quota", "crash", "rejected"].includes(failure) && item.task.fallbackTier && !item.escalated) {
      const target = resolveTier(settings, item.task.fallbackTier);
      if (!target.note && target.tier.id !== item.tierId && !this.o.notInstalled?.(target.tier.runtimeId)) {
        item.escalated = true;
        const text = await this.handoff(item, target.tier.id, (reason ?? failure) + "，交给「" + target.tier.name + "」档接着做", "fallback");
        this.changed(item);
        return this.turn(item, text);
      }
    }
    return this.finish(item, status, { failure, reason, reply });
  }

  // ---------- results ----------
  /** Changes in the working folder since the item began (that folder only, not the rest of its repository): those in
   * its writes, those outside that its own tool calls made, and the rest, whose author is unknown. Nothing is undone. */
  private async workspace(item: Item) {
    const snapshot = item.snapshot!;
    const parent = await this.store.get(item.parent);
    const folder = parent?.cwd ? await realpath(parent.cwd) : snapshot.root;
    const { changed, after } = await changesSince(snapshot);
    const local = (path: string) => snapshot.base ? (path.startsWith(snapshot.base + "/") ? path.slice(snapshot.base.length + 1) : undefined) : path;
    const here = changed.filter(({ path }) => local(path) !== undefined);
    const scope = item.granted ?? item.task.writes;
    const others = this.locks.list(folder).filter(({ item: key }) => key !== itemKey(item)).flatMap(({ paths }) => paths);
    const inside = here.filter(({ path }) => within(local(path)!, scope));
    const outside = here.filter((change) => !inside.includes(change) && !within(local(change.path)!, others));
    const mine = outside.filter(({ path }) => item.ownPaths.includes(local(path)!));
    const diff = await diffSince(snapshot, inside.map(({ path }) => path), after);
    const trees = snapshot.kind === "git" && after && inside.length
      ? { before: snapshot.tree, after: await overlayTree(snapshot.root, snapshot.tree, [{ tree: after, paths: inside.map(({ path }) => path) }]) } : undefined;
    return { diff: { ...diff, files: diff.files.map((file) => ({ ...file, path: local(file.path) ?? file.path })) }, trees, folder,
      inside: inside.map(({ path }) => local(path)!), outOfScope: mine.map(({ path }) => local(path)!),
      unattributed: outside.filter((change) => !mine.includes(change)).map(({ path }) => local(path)!) };
  }

  /** The panel's 撤回: puts the worker's out-of-scope files back as they were before it began. What is replaced is kept. */
  async undo(parent: string, id: string) {
    const item = await this.item(parent, id);
    const report = item.report;
    if (!report || !item.snapshot || !ended.has(item.status)) throw new DelegateError("这一项还没结束");
    const paths = report.changes.out_of_scope.filter((path) => !report.changes.undone?.includes(path));
    if (!paths.length) throw new DelegateError("没有可撤回的越界改动");
    const repo = (path: string) => (item.snapshot!.base ? item.snapshot!.base + "/" : "") + path;
    const backup = join(this.store.root, "delegations", item.parent, item.id + ".undone");
    for (const path of paths) {
      const source = join(item.snapshot.root, repo(path));
      if (!existsSync(source)) continue;
      await mkdir(join(backup, path, ".."), { recursive: true, mode: 0o700 });
      await copyFile(source, join(backup, path));
    }
    const failed = await restore(item.snapshot, paths.map(repo));
    const undone = paths.filter((path) => !failed.includes(repo(path)));
    report.changes = { ...report.changes, undone: [...report.changes.undone ?? [], ...undone], undone_backup: backup };
    this.changed(item);
    return { id: item.id, undone, failed: failed.map((path) => path.slice(item.snapshot!.base ? item.snapshot!.base.length + 1 : 0)), backup };
  }

  /** done_when, from rx's record of a run by one of the item's workers after its last change. Rymoux never runs it. */
  private async checks(item: Item, folder: string, changedFiles: string[]): Promise<Checks | undefined> {
    const command = item.task.doneWhen;
    if (!command) return;
    if (!item.task.verify) return { command, passed: null, source: "skipped", summary: "verify 为 false，未检查" };
    const mtimes = await Promise.all(changedFiles.map((path) => stat(join(folder, path)).then((info) => info.mtimeMs, () => 0)));
    const lastChange = Math.max(item.lastEdit ?? 0, ...mtimes, item.started ?? 0);
    const owners = new Set(item.workers.map(({ id }) => id));
    const runs = (await readFile(join(this.o.rxLogs, "runs.jsonl"), "utf8").catch(() => "")).split("\n").filter(Boolean).flatMap((line) => {
      try { return [JSON.parse(line) as { owner: string | null; argv: string[]; cwd: string; started: string; exit: number; log: string }]; } catch { return []; }
    });
    const same = (argv: string[]) => squash(argv.join(" ")) === squash(command) || (/^(?:ba|z)?sh$/.test(argv[0] ?? "") && argv[1] === "-c" && squash(argv[2] ?? "") === squash(command));
    const reused = runs.filter((run) => run.owner && owners.has(run.owner) && same(run.argv) && Date.parse(run.started) >= lastChange
      && (system.key(run.cwd) === system.key(folder) || system.key(run.cwd).startsWith(system.key(folder + sep)))).at(-1);
    if (!reused) return { command, passed: null, source: "unchecked", summary: "worker 最后一次改文件之后没有用 rx 跑过这条命令，未检查" };
    // The exit code and the log are rx's record, never the worker's own account.
    const log = await readFile(reused.log, "utf8").catch(() => "");
    const body = log.split("\n").filter((line) => !/^(?:\$ |# cwd |# started |# exit |# killed |# command not found|# cannot run)/.test(line)).join("\n");
    return { command, passed: reused.exit === 0, exit: reused.exit, source: "reused", summary: compressReport(summarize(body), { exit: "exit " + reused.exit, log: reused.log }), log: reused.log };
  }

  private async finish(item: Item, status: ItemStatus, info: { failure?: Failure; reason?: string; reply?: Message }) {
    const settings = await this.settings();
    const tier = this.tierOf(settings, item);
    const parent = await this.store.get(item.parent);
    const folder = parent?.cwd ? await realpath(parent.cwd).catch(() => parent.cwd!) : "";
    let changes: ItemReport["changes"] = { files: [], out_of_scope: [], unattributed: [], conflicts: item.conflicts };
    let changedFiles: string[] = [];
    const staleBefore: Record<string, string | undefined> = {};
    for (const path of Object.keys(item.reads)) staleBefore[path] = folder ? await hashFile(join(folder, path)) : undefined;
    if (item.snapshot && folder) {
      try {
        const work = await this.workspace(item);
        changedFiles = work.inside;
        item.trees = work.trees;
        const base = join(this.store.root, "delegations", item.parent);
        await mkdir(base, { recursive: true, mode: 0o700 });
        const files = work.diff.patch ? { diff_file: join(base, item.id + ".diff"), reverse_patch: join(base, item.id + ".reverse.diff") } : {};
        if (files.diff_file) { await writeFile(files.diff_file, work.diff.patch, { mode: 0o600 }); await writeFile(files.reverse_patch!, work.diff.reverse, { mode: 0o600 }); }
        changes = { files: work.diff.files, ...(work.diff.patch && work.diff.patch.split("\n").length <= 200 && { diff: work.diff.patch }), ...files,
          out_of_scope: work.outOfScope, unattributed: work.unattributed.slice(0, 30), conflicts: item.conflicts };
      } catch (error) { changes.unattributed.push("（无法检查改动：" + errorMessage(error) + "）"); }
    }
    const stale: string[] = [];
    for (const [path, hash] of Object.entries(item.reads)) {
      // Rymoux's own files (conversation transcripts) change as the main session goes on; they are not material.
      if (hash === null || changedFiles.includes(path) || path.startsWith(".rymoux/")) continue;
      if (staleBefore[path] !== hash) stale.push(path);
    }
    const parsed = info.reply ? parseReport(info.reply.content) : undefined;
    const checks = status === "done" ? await this.checks(item, folder, changedFiles).catch((error) => ({ command: item.task.doneWhen!, passed: null, source: "unchecked" as const, summary: "没能读取 rx 记录：" + errorMessage(error) })) : undefined;
    const observations = await Promise.all((Array.isArray(parsed?.observations) ? parsed.observations : []).slice(0, 20).map(async (value) => {
      const entry = (value ?? {}) as Record<string, unknown>;
      return { file: clip(entry.file, 300), lines: typeof entry.lines === "number" ? String(entry.lines) : clip(entry.lines, 40), quote: clip(entry.quote, 300),
        verified: await checkQuote(folder, entry.file, entry.lines, entry.quote) };
    }));
    const sources = await Promise.all((Array.isArray(parsed?.sources) ? parsed.sources : []).slice(0, 10).map(async (value) => {
      const entry = (value ?? {}) as Record<string, unknown>;
      const quote = typeof entry.quote === "string" ? squash(entry.quote) : "";
      // A conversation cited as rymoux://session/<session>/<message> is checked against that message's original text.
      const cited = typeof entry.url === "string" ? /^rymoux:\/\/session\/([\w-]+)\/([\w-]+)$/.exec(entry.url) : null;
      const page = cited && quote ? (await this.store.messages(cited[1]).catch(() => [])).find(({ id }) => id === cited[2])?.content
        : typeof entry.url === "string" && quote ? await pageText(entry.url) : undefined;
      return { url: clip(entry.url, 500), title: clip(entry.title, 200), quote: clip(entry.quote, 300), verified: Boolean(page && squash(page).includes(quote)) };
    }));
    const coverage = (parsed?.coverage ?? {}) as Record<string, unknown>;
    item.report = {
      id: item.id, status, tier: tier.name, worker: item.worker, seconds: Math.round(item.elapsed / 1000),
      summary: clip(parsed?.summary, 600) || (parsed ? "" : clip(info.reply?.content.trim(), 600)) || info.reason || "",
      ...(this.note(item) && { note: this.note(item) }),
      observations, sources,
      hypotheses: (Array.isArray(parsed?.hypotheses) ? parsed.hypotheses : []).slice(0, 5).map((value) => {
        const entry = (value ?? {}) as Record<string, unknown>;
        return { claim: clip(entry.claim, 400), support: clip(entry.support, 400), counter: clip(entry.counter, 400), how_to_falsify: clip(entry.how_to_falsify, 400) };
      }),
      changes, ...(checks && { checks }),
      coverage: { searched: strings(coverage.searched).slice(0, 30).map((v) => clip(v, 300)), not_searched: strings(coverage.not_searched).slice(0, 30).map((v) => clip(v, 300)) },
      stale_reads: stale, ...(item.question && status === "needs_input" && { question: item.question }),
      ...(info.failure && { failure: info.failure }), ...(info.reason && status !== "done" && { reason: info.reason }), ...(item.escalated && { escalated: true }),
      ...(!parsed && info.reply?.content.trim() && { raw: clip(info.reply.content.trim().slice(-1500), 1500) }),
    };
    item.status = status;
    item.failure = info.failure;
    item.reason = info.reason;
    item.finished = Date.now();
    item.activity = undefined;
    item.waiting = undefined;
    this.locks.release(itemKey(item));
    this.changed(item);
    if (!settings.autoContinue && !item.recorded) await this.write(item, []).catch((error) => console.error("无法写入下派记录：" + errorMessage(error)));
    if (settings.autoContinue && !item.consumed) this.enqueue(item);
    this.pump();
  }

  // ---------- delivery ----------
  private deliver(item: Item) {
    if (item.consumed) return;
    item.consumed = true;
    item.delivered = true;
    const list = this.deliveries.get(item.parent) ?? [];
    list.push(item);
    this.deliveries.set(item.parent, list);
  }
  private checkWaiters() {
    for (const waiter of [...this.waiters]) {
      const state = this.states.get(waiter.parent);
      if (!state) continue;
      const done = waiter.ids.filter((id) => { const item = this.find(state, id); return !item || ended.has(item.status); });
      if (waiter.mode === "any" ? done.length > 0 : done.length === waiter.ids.length) waiter.resolve();
    }
  }
  private enqueue(item: Item) {
    const state = this.states.get(item.parent)!;
    if (!state.outbox.includes(item.id)) state.outbox.push(item.id);
    state.firstReady ??= Date.now();
    this.scheduleFlush(item.parent);
  }
  private scheduleFlush(parent: string) {
    if (this.stopping) return;
    const state = this.states.get(parent);
    if (!state?.outbox.length || this.flushTimers.has(parent) || this.runner.isRunning(parent)) return;
    const wait = Math.max(0, (state.firstReady ?? Date.now()) + (this.o.window ?? 20_000) - Date.now());
    this.flushTimers.set(parent, setTimeout(() => {
      this.flushTimers.delete(parent);
      this.flushing.add(parent);
      this.track(this.flush(parent).catch((error) => console.error("自动续失败：" + errorMessage(error)))
        .finally(() => { this.flushing.delete(parent); }));
    }, wait));
  }
  /** Hands finished results to the main session as a new message, unless the user's turn limit is reached. */
  private async flush(parent: string) {
    const state = await this.state(parent);
    const meta = await this.store.get(parent);
    if (this.stopping || this.runner.isRunning(parent)) return; // retried when the turn ends
    // Leave the results in the outbox until a user turn recovers the unfinished save.
    if (system.turnReview && (!meta || meta.inFlight)) return;
    const items = state.outbox.map((id) => this.find(state, id)).filter((item): item is Item => Boolean(item && !item.consumed && ended.has(item.status)))
      .sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
    state.outbox = state.outbox.filter((id) => items.some((item) => item.id === id) ? false : !ended.has(this.find(state, id)?.status ?? "done"));
    state.firstReady = state.outbox.length ? Date.now() : undefined;
    if (!items.length) return;
    const settings = await this.settings();
    if (!meta || !settings.autoContinue) return;
    const messages = await this.store.messages(parent);
    let rounds = 0;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role !== "user") continue;
      if (messages[i].origin === "delegation") rounds++; else break;
    }
    if (rounds >= settings.autoContinueRounds) {
      state.outbox.unshift(...items.map(({ id }) => id).filter((id) => !state.outbox.includes(id)));
      if (!state.paused) { state.paused = true; this.o.notice?.(parent, `已连续自动续 ${rounds} 轮，等你发新消息后再继续交付下派结果`); }
      await this.save(parent);
      return;
    }
    state.paused = false;
    const config = (await this.store.settings()).runtimes.find(({ id }) => id === meta.runtimeId);
    if (this.stopping) {
      state.outbox.unshift(...items.map(item => item.id).filter(id => !state.outbox.includes(id)));
      await this.save(parent);
      return;
    }
    if (!config) return;
    for (const item of items) this.deliver(item);
    const remaining = state.items.filter((item) => !ended.has(item.status));
    const text = [`【Rymoux · 下派结果】${items.map(({ id }) => "#" + id).join("、")} 已结束（自动续第 ${rounds + 1} 轮，最多 ${settings.autoContinueRounds} 轮）。`,
      "```json", JSON.stringify({ done: items.map((item) => item.report), pending: remaining.map((item) => this.brief(item)) }), "```",
      remaining.length ? "其余项还在进行，可以继续你的工作，需要时用 delegate_wait。" : "全部下派项都已结束。"].join("\n");
    try { await this.runner.start(meta, text, config, [], { origin: "delegation" }); }
    catch (error) {
      // The user started a turn first: deliver after it.
      for (const item of items) { item.consumed = false; item.delivered = false; if (!state.outbox.includes(item.id)) state.outbox.push(item.id); }
      this.deliveries.set(parent, (this.deliveries.get(parent) ?? []).filter((item) => !items.includes(item)));
      console.error("自动续未发出：" + errorMessage(error));
    }
    await this.save(parent);
  }

  private observe(id: string, event: RunEvent) {
    const state = this.states.get(id);
    if (!state) return;
    if (event.type === "tool" && event.kind === "read" && (this.deliveries.get(id)?.length || state.items.some((item) => item.delivered && !item.recorded))) {
      const reads = this.parentReads.get(id) ?? [];
      for (const path of event.paths ?? []) reads.push({ path, partial: event.partial === true, at: Date.now() });
      this.parentReads.set(id, reads);
    }
    if (event.type === "turn_ended") {
      const delivered = state.items.filter((item) => item.delivered && !item.recorded);
      const reads = this.parentReads.get(id) ?? [];
      this.parentReads.delete(id);
      for (const item of delivered) this.track(this.write(item, reads).catch((error) => console.error("无法写入下派记录：" + errorMessage(error))));
      if (state.outbox.length) { state.firstReady = Math.min(state.firstReady ?? Date.now(), Date.now()); this.scheduleFlush(id); }
    }
  }
  // ---------- TurnHooks ----------
  lockedBy(folder: string, paths: string[], sessionId: string) {
    const relativePaths = paths.map((path) => isAbsolute(path) ? normalizePath(folder, path) : path).filter((path): path is string => path !== undefined);
    const holder = relativePaths.length ? this.locks.holder(folder, relativePaths) : undefined;
    return holder && holder.worker !== sessionId ? holder.label : undefined;
  }
  touched(folder: string, paths: string[], sessionId: string) {
    for (const path of paths) {
      const relativePath = isAbsolute(path) ? normalizePath(folder, path) : path;
      const holder = relativePath !== undefined ? this.locks.holder(folder, [relativePath]) : undefined;
      if (!holder || holder.worker === sessionId) continue;
      const item = this.states.get(holder.parent)?.items.find((entry) => itemKey(entry) === holder.item);
      if (item && !item.conflicts.includes(relativePath!)) {
        item.conflicts.push(relativePath!);
        this.changed(item);
      }
    }
  }
  remembered(folder: string, runtimeId: string, mcp: { server: string; tool: string }) {
    return this.approvals.some((entry) => (entry.expires === undefined || entry.expires > Date.now()) && entry.project === folder && entry.runtimeId === runtimeId && entry.server === mcp.server && entry.tool === mcp.tool);
  }
  private approvals: McpApproval[] = [];
  setApprovals(approvals: McpApproval[]) { this.approvals = approvals; }
  async remember(folder: string, runtimeId: string, mcp: { server: string; tool: string; expires?: number }) {
    const entry = { project: folder, runtimeId, ...mcp, at: new Date().toISOString() };
    const same = (item: McpApproval) => item.project === folder && item.runtimeId === runtimeId && item.server === mcp.server && item.tool === mcp.tool;
    if (!system.projectCommand) this.approvals = [...this.approvals.filter((item) => !same(item)), entry];
    const saved = await this.store.updateSettings(current => {
      current.mcpApprovals = [...(current.mcpApprovals ?? []).filter(item => !same(item)), entry];
    });
    if (system.projectCommand) this.setApprovals(saved.mcpApprovals ?? []);
  }
  async guide(meta: SessionMeta) {
    // Fixed on a session's first use: changing tiers later reaches only new sessions.
    meta.delegationGuide ??= tierGuide(await this.settings());
    return delegateGuidance + "\n" + meta.delegationGuide;
  }
  delivered(sessionId: string) {
    // An item continued after a message is delivered again: list it once.
    const items = [...new Map((this.deliveries.get(sessionId) ?? []).map((item) => [item.id, item])).values()];
    this.deliveries.delete(sessionId);
    const notes: DelegationNote[] = items.length ? [{ items: items.map(({ id }) => id), workers: items.flatMap(({ worker }) => worker ? [worker] : []),
      seconds: Math.round(Math.max(0, ...items.map(({ elapsed }) => elapsed)) / 1000), ...(items.some(({ status }) => status !== "done") && { truncated: true }),
      changes: items.filter(({ report }) => report?.changes.files.length).map((item) => ({ item: item.id, worker: item.worker ?? "", tier: item.report!.tier, files: item.report!.changes.files })) }] : [];
    const overlay = items.flatMap((item) => item.snapshot?.kind === "git" && item.trees ? [{ tree: item.trees.before, paths: (item.report?.changes.files ?? []).map(({ path }) => (item.snapshot!.base ? item.snapshot!.base + "/" : "") + path) }] : []);
    return { notes, overlay };
  }

  // ---------- records ----------
  private async write(item: Item, reads: { path: string; partial: boolean; at: number }[]) {
    if (item.recorded) return;
    item.recorded = true;
    const settings = await this.settings();
    const tier = this.tierOf(settings, item);
    const parent = await this.store.get(item.parent);
    const folder = parent?.cwd ? await realpath(parent.cwd).catch(() => parent.cwd!) : "";
    const read = Object.keys(item.reads);
    const after = reads.filter(({ at }) => at >= (item.finished ?? 0)).map((entry) => ({ ...entry, path: normalizePath(folder, entry.path) }));
    const whole = read.filter((path) => after.some((entry) => entry.path === path && !entry.partial));
    const worker = item.workers.at(-1);
    const line = {
      at: new Date(item.created).toISOString(), parent: item.parent, item: item.id, tier: tier.name, runtime: worker?.runtimeId ?? tier.runtimeId, model: worker?.model ?? tier.model ?? null,
      seconds: Math.round(item.elapsed / 100) / 10, status: item.status, failure: item.failure ?? null, tools: item.tools, contextTokens: item.context ?? null,
      filesRead: read, rereadWhole: read.length ? Math.round((whole.length / read.length) * 1000) / 1000 : null,
      filesChanged: item.report?.changes.files.map(({ path }) => path) ?? [], check: item.report?.checks ? { passed: item.report.checks.passed, source: item.report.checks.source } : null,
      truncated: item.status === "timeout", escalated: Boolean(item.escalated), conflict: item.conflicts.length > 0,
    };
    await mkdir(resolve(this.o.records, ".."), { recursive: true, mode: 0o700 });
    await appendFile(this.o.records, JSON.stringify(line) + "\n", { mode: 0o600 });
    void this.save(item.parent);
  }
  /** Per tier, over recent items: how many ended done, how many of the checked ones passed, how many done ones nothing
   * verified (no done_when, verify false, or no rx record after the last edit), and the average time. */
  async stats() {
    type Line = { tier: string; status: string; seconds: number; check: { passed: boolean | null } | null };
    const lines = (await readFile(this.o.records, "utf8").catch(() => "")).split("\n").filter(Boolean).flatMap((line) => { try { return [JSON.parse(line) as Line]; } catch { return []; } });
    const result: Record<string, { count: number; done: number; checked: number; passed: number; unverified: number; seconds: number }> = {};
    for (const line of lines.slice(-500)) {
      const entry = result[line.tier] ??= { count: 0, done: 0, checked: 0, passed: 0, unverified: 0, seconds: 0 };
      entry.count++; entry.seconds += line.seconds;
      if (line.status === "done") entry.done++;
      if (typeof line.check?.passed === "boolean") { entry.checked++; if (line.check.passed) entry.passed++; }
      else if (line.status === "done") entry.unverified++;
    }
    return Object.fromEntries(Object.entries(result).map(([tier, { count, done, checked, passed, unverified, seconds }]) => [tier, {
      count, completionRate: done / count, checkPassRate: checked ? passed / checked : null, checked, unverified, averageSeconds: Math.round(seconds / count) }]));
  }

  // ---------- panel ----------
  async list(scope: { parent?: string }) {
    const settings = await this.settings();
    const sessions = await readdir(join(this.store.root, "sessions")).catch(() => [] as string[]);
    for (const id of scope.parent ? [scope.parent] : sessions) if (existsSync(join(this.store.root, "sessions", id, "delegation.json"))) await this.state(id);
    const groups = [];
    for (const [parent, state] of this.states) {
      if (scope.parent && parent !== scope.parent) continue;
      const meta = await this.store.get(parent).catch(() => undefined);
      if (!meta) continue;
      const batches = new Map<number, Item[]>();
      for (const item of state.items) batches.set(item.batch, [...batches.get(item.batch) ?? [], item]);
      for (const [batch, items] of batches) groups.push({ parent, title: meta.title, batch, created: items[0].created, items: await Promise.all(items.map((item) => this.view(settings, item))),
        ...(this.batchStart(items) && { restorable: true, running: items.some(({ status }) => !ended.has(status)) }) });
    }
    const unavailable = Object.fromEntries([...this.unavailable].filter(([, until]) => until > Date.now()));
    return { groups: groups.sort((a, b) => b.created - a.created), tiers: settings.tiers.map(({ id, name, runtimeId, model }) => ({ id, name, runtimeId, model, unavailableUntil: unavailable[id] })) };
  }
  private async view(settings: DelegationSettings, item: Item) {
    const tier = this.tierOf(settings, item);
    const worker = item.workers.at(-1);
    const report = item.report;
    const outOfScope = report?.changes.out_of_scope ?? [];
    const summary = report ? [report.observations.length && `${report.observations.length} 条观察`, report.sources.length && `${report.sources.length} 个来源`,
      report.changes.files.length && `改了 ${report.changes.files.length} 个文件`, report.checks && (report.checks.passed === true ? "检查通过" : report.checks.passed === false ? "检查未通过" : "未检查"),
      outOfScope.length && `越界改动 ${outOfScope.length} 处`, report.changes.undone?.length && `已撤回 ${report.changes.undone.length} 处`].filter(Boolean).join(" · ") || report.summary : undefined;
    const meta = item.worker ? await this.store.get(item.worker).catch(() => undefined) : undefined;
    const model = meta ? String(meta.configChoices[meta.runtimeId]?.[this.o.options(meta.runtimeId)?.find(({ category }) => category === "model" || category === "model_config")?.id ?? "model"] ?? "") : "";
    return { id: item.id, status: item.status, tierId: tier.id, tier: tier.name, runtimeId: worker?.runtimeId ?? tier.runtimeId, model: model || worker?.model || tier.model || "",
      goal: item.task.goal, worker: item.worker, seconds: this.brief(item).seconds, activity: item.activity, waiting: !ended.has(item.status) ? item.waiting : undefined,
      question: item.status === "needs_input" ? item.question : undefined, summary, reason: item.reason, conflicts: item.conflicts,
      locked: item.status === "running" && item.allowed?.length ? item.allowed : undefined, changes: Boolean(report?.changes.files.length && item.trees), escalated: item.escalated,
      outOfScope: outOfScope.filter((path) => !report?.changes.undone?.includes(path)), note: this.note(item),
      ...(item.status === "done" && { check: report?.checks?.passed === true ? "passed" : report?.checks?.passed === false ? "failed" : "unverified" }) };
  }
  /** The worker-only before/after trees of an item, for the changes view. */
  async trees(parent: string, id: string) { return (await this.item(parent, id)).trees; }

  // ---------- restoring a whole delegation ----------
  /** The snapshot before the first worker of a batch that could change files began (Git folders: its recovery point). */
  private batchStart(items: Item[]) {
    return items.filter((item) => item.recovery && item.snapshot?.kind === "git").sort((a, b) => (a.started ?? 0) - (b.started ?? 0))[0]?.snapshot as Extract<Snapshot, { kind: "git" }> | undefined;
  }
  private async batch(parent: string, batch: number) {
    const items = (await this.state(parent)).items.filter((item) => item.batch === batch);
    const snapshot = this.batchStart(items);
    if (!snapshot) throw new DelegateError("这次下派没有恢复点");
    return { items, snapshot };
  }
  /** Everything in the working folder that changed since the batch began, for the changes view before restoring. */
  async restoreTrees(parent: string, batch: number) {
    const { before, after } = await sinceTrees((await this.batch(parent, batch)).snapshot);
    return { before, after };
  }
  /** 恢复到开工前: the working folder as it was before the batch's first writer began. Replaced files are kept. */
  async restoreBatch(parent: string, batch: number) {
    const { items, snapshot } = await this.batch(parent, batch);
    if (items.some(({ status }) => !ended.has(status))) throw new DelegateError("这次下派还有任务没结束，先停止它们");
    const { paths } = await sinceTrees(snapshot);
    const backup = join(this.store.root, "delegations", parent, `batch-${batch}.restored`);
    for (const path of paths) {
      const source = join(snapshot.root, path);
      if (!existsSync(source)) continue;
      await mkdir(join(backup, path, ".."), { recursive: true, mode: 0o700 });
      await copyFile(source, join(backup, path));
    }
    await restore(snapshot, paths);
    const local = (path: string) => snapshot.base ? path.slice(snapshot.base.length + 1) : path;
    this.runner.announce(parent, { type: "delegation", item: items[0].id, status: items[0].status });
    return { files: paths.map(local), backup };
  }
  /** Removes a main session's delegation state (the session is being deleted): its workers are stopped first. */
  async forget(parent: string) {
    const state = this.states.get(parent);
    for (const item of state?.items ?? []) { if (item.status === "running") this.stop(item, "cancel", { kind: "cancel" }); this.locks.release(itemKey(item)); }
    this.states.delete(parent);
    await rm(join(this.store.root, "delegations", parent), { recursive: true, force: true });
  }
  editingBlocked(parent: string) {
    return this.flushing.has(parent) || this.flushTimers.has(parent) || this.states.get(parent)?.items.some(item => !ended.has(item.status));
  }
  /** Whether any worker is running or queued (install checks). */
  busy() { return [...this.states.values()].some(({ items }) => items.some(({ status }) => !ended.has(status))); }
  options() { return this.o; }
}
