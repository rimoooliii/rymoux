import { displayTitle } from "./title.js";
import { matchesAll, matchMessage, searchTerms, type Span, type Term } from "./match.js";
import { system } from "../system/index.js";
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, readdir, realpath, rm, truncate, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Message, ProjectDisplay, Role, SessionMeta, SessionSummary, Settings, RuntimeConfig } from "./types.js";
import { defaultDelegation, normalizeDelegation } from "./tiers.js";

import { defaultAgent, runtimeDefaults } from "./agents/index.js";
import { harnessProfile } from "./agents/harness.js";

const defaults = runtimeDefaults(system.dsh());
const harness = defaults.find(item => item.id === harnessProfile.config.id)!;

export const defaultSettings: Settings = {
  activeRuntimeId: defaultAgent, debugProtocolLog: false,
  handoff: { recentTurns: 3, maxChars: 30_000, memoryMaxChars: 15_000 },
  delegation: { ...defaultDelegation, tiers: system.startingTiers(defaultDelegation.tiers) },
  configCache: {},
  runtimes: [
    ...defaults,
    ...system.directChat ? [{ id: "deepseek", label: "DeepSeek", kind: "openai-chat", baseUrl: "https://api.deepseek.com", apiKeyEnv: "DEEPSEEK_API_KEY" } satisfies RuntimeConfig] : [],
  ],
};

const defaultRoles: Role[] = [{
  id: "general", name: "通用",
  instructions: "数学公式请用 `$...$`（行内）和 `$$...$$`（独立）书写。直接回答，不确定时说明。",
}];

export function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

export async function readJson<T>(file: string): Promise<T | undefined> {
  try { return JSON.parse(await readFile(file, "utf8")) as T; }
  catch (error) { if (!missing(error)) throw error; }
}

export async function atomicJson(file: string, value: unknown) {
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    await system.replace(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

export function record(role: Message["role"], content: string, extra: Partial<Message> = {}): Message {
  return { id: randomUUID(), role, content, createdAt: new Date().toISOString(), ...extra };
}

// Rebuilt at startup. Only visible text is searchable, never sentContext or superseded lines.
type SearchLine = Pick<Message, "id" | "role" | "seq"> & { text: string };
/** A conversation with matches: its title, and its matching messages from the latest back, each with where the words are. */
export interface Found { meta: SessionMeta; title: string; lines: (SearchLine & { spans: Span[] })[] }
interface HistoryIndex { end: number; seq: number; lastAt?: string; lines: SearchLine[] }
function indexMessage(index: HistoryIndex, message: Message) {
  index.seq = message.seq ?? index.seq + 1;
  if (!message.superseded) {
    index.lastAt = message.createdAt;
    index.lines.push({ id: message.id, role: message.role, seq: index.seq, text: message.content });
  }
}

function indexBytes(index: HistoryIndex, bytes: Buffer) {
  const end = bytes.lastIndexOf(10) + 1;
  for (const line of bytes.toString("utf8", 0, end).split("\n")) if (line) indexMessage(index, JSON.parse(line));
  index.end += end;
}

export class Store {
  private projectWrites = Promise.resolve();
  private settingsWrites = Promise.resolve();
  private histories = new Map<string, HistoryIndex>();
  constructor(readonly root: string) {}

  async init() {
    await mkdir(join(this.root, "sessions"), { recursive: true, mode: 0o700 });
    for (const [name, value] of [["settings.json", defaultSettings], ["roles.json", defaultRoles]] as const) {
      const file = join(this.root, name);
      if (await readJson(file) === undefined) await atomicJson(file, value);
    }
    const stored = await readJson<Settings>(join(this.root, "settings.json"));
    const migrated = await this.settings();
    const runtimes: RuntimeConfig[] = migrated.runtimes;
    const apiIndex = runtimes.findIndex(runtime => runtime.id === "deepseek");
    const harnessIndex = runtimes.findIndex(runtime => runtime.id === harness.id);
    if (harnessIndex < 0) runtimes.splice(apiIndex < 0 ? runtimes.length : apiIndex, 0, harness);
    else if (apiIndex >= 0 && harnessIndex > apiIndex) {
      const [configured] = runtimes.splice(harnessIndex, 1);
      runtimes.splice(apiIndex, 0, configured);
    }
    if (JSON.stringify(stored) !== JSON.stringify(migrated)) await this.saveSettings(migrated);
    this.histories.clear();
    for (const meta of await this.list()) {
      if (!this.histories.has(meta.id)) await this.indexHistory(meta.id);
      await this.recoverTurn(meta);
    }
  }

  /** Call only when no previous turn can still write to this session. A reply may already
   * be in the history even though the final metadata write failed. */
  async recoverTurn(meta: SessionMeta) {
    if (!meta.inFlight && !Object.values(meta.bindings ?? {}).some(binding => binding.inFlight)) return { meta };
    const last = (await this.messages(meta.id)).at(-1);
    const interrupted = last?.role === "user" ? record("assistant", "", { runtimeId: meta.runtimeId, status: "interrupted" }) : undefined;
    if (interrupted) await this.append(meta.id, interrupted);
    const bindings = Object.fromEntries(Object.entries(meta.bindings ?? {}).filter(([, binding]) => !binding.inFlight));
    const recovered = { ...meta, binding: undefined, bindings, inFlight: false };
    await this.save(recovered);
    return { meta: recovered, interrupted };
  }

  sessionDir(id: string) {
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) throw new Error("无效会话 ID");
    return join(this.root, "sessions", id);
  }

  workspace(meta: SessionMeta) {
    if (meta.cwd) return meta.cwd;
    if (!meta.fileArea) return this.sessionDir(meta.id);
    // Unassigned conversations must not expose their private history as project files.
    return join(this.root, "workspaces", basename(this.sessionDir(meta.parentId ?? meta.id)));
  }

  async create(values: { title?: string; cwd?: string; roleId?: string; choices?: Record<string, string | boolean>; parentId?: string; worker?: SessionMeta["worker"] }, runtimeId: string): Promise<SessionMeta> {
    // A worker's title is its task, so it is locked like a title the user typed.
    const meta: SessionMeta = {
      id: randomUUID(), title: values.title?.trim() || "新会话", cwd: values.cwd,
      runtimeId, roleId: values.roleId ?? "general", configChoices: values.choices ? { [runtimeId]: values.choices } : {},
      pinnedMessageIds: [], updatedAt: new Date().toISOString(), ...(values.title?.trim() ? { titleLocked: true } : {}),
      // A worker sees only its task, never the main conversation.
      ...(values.parentId ? { kind: "side" as const, parentId: values.parentId, ...(values.worker ? { worker: values.worker } : { parentSyncedSeq: 0 }) } : {}),
    };
    if (system.sessionFolders) {
      if (values.parentId) {
        const parent = await this.get(values.parentId);
        if (parent?.fileArea) { meta.fileArea = parent.fileArea; meta.cwd = parent.cwd; }
      } else {
        const now = new Date();
        const day = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
        meta.fileArea = "rymoux-files/" + day + "-" + meta.id.slice(0, 6);
      }
      if (meta.fileArea && !meta.cwd) await mkdir(this.workspace(meta), { recursive: true, mode: 0o700 });
    }
    await mkdir(this.sessionDir(meta.id), { mode: 0o700 });
    await this.save(meta);
    return meta;
  }

  async get(id: string) {
    const meta = await readJson<SessionMeta>(join(this.sessionDir(id), "meta.json"));
    if (!meta?.binding) return meta;
    const latest = (this.histories.get(id) ?? await this.indexHistory(id)).seq;
    const legacy = { ...meta.binding, lastSyncedSeq: latest };
    return { ...meta, bindings: { [legacy.runtimeId]: legacy, ...meta.bindings }, binding: undefined };
  }
  async transcriptMeta(meta: SessionMeta) {
    if (!meta.parentId || (meta.worktree && !meta.worktree.removed)) return meta;
    const parent = await this.get(meta.parentId);
    const tree = parent?.worktree;
    return tree && !tree.removed && tree.path === meta.cwd ? { ...meta, worktree: tree } : meta;
  }
  async save(meta: SessionMeta) { await atomicJson(join(this.sessionDir(meta.id), "meta.json"), meta); }
  async list() {
    const entries = await readdir(join(this.root, "sessions"), { withFileTypes: true });
    const metas = await Promise.all(entries.filter((entry) => entry.isDirectory() &&
      /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(entry.name)).map((entry) => this.get(entry.name)));
    return metas.filter((meta): meta is SessionMeta => meta !== undefined);
  }
  async summaries(query = "", parentId?: string, allSides = false): Promise<SessionSummary[]> {
    const terms = searchTerms(query);
    const list = (await this.list()).filter((meta) => parentId ? meta.kind === "side" && meta.parentId === parentId : (meta.kind === "side") === allSides);
    const entries = await Promise.all(list.map(async (meta) => {
      const history = this.histories.get(meta.id);
      const title = displayTitle(meta, history?.lines[0]?.text);
      if (query.trim() && !this.matches(terms, meta)) return;
      const projectPath = meta.worktree && !meta.worktree.removed ? meta.worktree.repoRoot
        : meta.cwd ? await realpath(meta.cwd).catch(() => meta.cwd) : undefined;
      return { ...meta, title, updatedAt: meta.updatedAt ?? history?.lastAt, empty: !history?.lines.length, projectPath };
    }));
    return entries.filter((entry): entry is NonNullable<typeof entry> => entry !== undefined)
      .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  }
  /** The searchable lines (visible text of every message not superseded) of a session, from the startup index. */
  historyLines(id: string): readonly SearchLine[] { return this.histories.get(id)?.lines ?? []; }
  private matches(terms: Term[], meta: SessionMeta): Found | undefined {
    const lines = this.historyLines(meta.id);
    const title = displayTitle(meta, lines[0]?.text);
    const found = lines.flatMap((line) => { const spans = matchMessage(terms, line.text, title); return spans ? [{ ...line, spans }] : []; }).reverse();
    return found.length || matchesAll(terms, title) ? { meta, title, lines: found } : undefined;
  }
  /** Conversations with a message, or a title, that holds every word of the query; the latest first. */
  async find(terms: Term[], among: (meta: SessionMeta) => boolean = () => true): Promise<Found[]> {
    if (!terms.length) return [];
    return (await this.list()).filter(among).sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))
      .flatMap((meta) => this.matches(terms, meta) ?? []);
  }
  async settings() {
    const settings = (await readJson<Settings>(join(this.root, "settings.json")))!;
    if (!system.directChat) {
      const removed = settings.runtimes.some(runtime => runtime.kind === "openai-chat" && runtime.id === settings.activeRuntimeId);
      settings.runtimes = settings.runtimes.filter(runtime => runtime.kind !== "openai-chat");
      if (removed) settings.activeRuntimeId = settings.runtimes[0]?.id ?? harness.id;
    }
    const legacy = !settings.runtimes.some(({ readOnlyMode }) => readOnlyMode);
    const defaults = settings.handoff.recentTurns === 6 && settings.handoff.maxChars === 30_000 && settings.handoff.memoryMaxChars === 15_000;
    return { ...settings, delegation: normalizeDelegation(settings.delegation), mcpApprovals: (settings.mcpApprovals ?? []).filter(a => a.expires === undefined || a.expires > Date.now()),
      handoff: { ...settings.handoff, recentTurns: legacy && defaults ? 3 : settings.handoff.recentTurns },
      runtimes: settings.runtimes.map((runtime) => ({ readOnlyMode: defaultSettings.runtimes.find(({ id }) => id === runtime.id)?.readOnlyMode, ...runtime })),
    };
  }
  async saveSettings(settings: Settings) { await atomicJson(join(this.root, "settings.json"), settings); }
  /** An approval, model cache update and preference edit can all arrive at the same time.
   * Read inside the queue so each writer sees the changes made by the previous writer. */
  updateSettings(change: (settings: Settings) => void) {
    const write = async () => {
      const current = await this.settings();
      change(current);
      await this.saveSettings(current);
      return current;
    };
    if (!system.projectCommand) return write();
    const action = this.settingsWrites.then(write);
    this.settingsWrites = action.then(() => {}, () => {});
    return action;
  }
  async projects() { return await readJson<Record<string, ProjectDisplay>>(join(this.root, "projects.json")) ?? {}; }
  async saveProject(path: string, change: Partial<ProjectDisplay>) {
    const action = this.projectWrites.then(async () => {
      const projects = await this.projects();
      const baseline = projects[path] ?? { name: basename(path) || path, order: Math.max(-1, ...Object.values(projects).map(({ order }) => order)) + 1, collapsed: false };
      projects[path] = { ...baseline, ...change };
      await atomicJson(join(this.root, "projects.json"), projects);
      return projects;
    });
    this.projectWrites = action.then(() => {}, () => {});
    return action;
  }
  async removeProject(path: string) {
    const action = this.projectWrites.then(async () => {
      const projects = await this.projects();
      delete projects[path];
      await atomicJson(join(this.root, "projects.json"), projects);
      return projects;
    });
    this.projectWrites = action.then(() => {}, () => {});
    return action;
  }
  async roles() { return (await readJson<Role[]>(join(this.root, "roles.json")))!; }
  async saveRoles(roles: Role[]) { await atomicJson(join(this.root, "roles.json"), roles); }
  async remove(id: string) {
    await rm(this.sessionDir(id), { recursive: true });
    this.histories.delete(id);
  }

  private historyPath(id: string) { return join(this.sessionDir(id), "messages.jsonl"); }
  private async historyBytes(id: string): Promise<Buffer> {
    try { return await readFile(this.historyPath(id)); }
    catch (error) { if (!missing(error)) throw error; return Buffer.alloc(0); }
  }

  private async indexHistory(id: string) {
    const index: HistoryIndex = { end: 0, seq: 0, lines: [] };
    indexBytes(index, await this.historyBytes(id));
    this.histories.set(id, index);
    return index;
  }

  async messages(id: string, includeSuperseded = false): Promise<Message[]> {
    const bytes = await this.historyBytes(id);
    return bytes.subarray(0, bytes.lastIndexOf(10) + 1).toString("utf8")
      .split("\n").filter(Boolean).map((line, index) => ({ seq: index + 1, ...JSON.parse(line) as Message }))
      .filter((message) => includeSuperseded || !message.superseded);
  }
  async supersede(id: string, ids: readonly string[], replacement?: Message) {
    const messages = await this.messages(id, true);
    const obsolete = new Set(ids);
    const lines = messages.map((message) => obsolete.has(message.id) ? { ...message, superseded: true } : message);
    if (replacement) { replacement.seq = (lines.at(-1)?.seq ?? 0) + 1; lines.push(replacement); }
    await this.replaceHistory(id, lines);
  }
  async replaceHistory(id: string, lines: Message[]) {
    const file = this.historyPath(id);
    const scratch = file + "." + randomUUID() + ".tmp";
    try {
      const body = lines.map((line) => JSON.stringify(line)).join("\n") + (lines.length ? "\n" : "");
      await writeFile(scratch, body, { mode: 0o600, flag: "wx" });
      await system.replace(scratch, file);
      const index: HistoryIndex = { end: Buffer.byteLength(body), seq: 0, lines: [] };
      for (const line of lines) indexMessage(index, line);
      this.histories.set(id, index);
    } finally { await rm(scratch, { force: true }); }
  }
  async append(id: string, message: Message) {
    const handle = await open(this.historyPath(id), "a+", 0o600);
    try {
      const index = this.histories.get(id) ?? { end: 0, seq: 0, lines: [] };
      const size = (await handle.stat()).size;
      if (size > index.end) {
        // Only scan new bytes. Discard a torn final record, never a complete line.
        const tail = handle.createReadStream({ start: index.end, end: size - 1, autoClose: false });
        indexBytes(index, Buffer.concat(await tail.toArray()));
        if (index.end < size) await truncate(this.historyPath(id), index.end);
      }
      message.seq = index.seq + 1;
      const line = JSON.stringify(message) + "\n";
      await handle.appendFile(line);
      index.end += Buffer.byteLength(line);
      indexMessage(index, message);
      this.histories.set(id, index);
    } finally { await handle.close(); }
  }
}
