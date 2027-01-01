import { createCode, insideFolder, listFolder, readCode, trashFiles, trashFolders, writeCode } from "./code.js";
import { describeView } from "./codeView.js";
import { Runs, suggestCommand } from "./run.js";
import { Terminals } from "./terminals.js";
import { currentText, forgetOlder, folderStore, keep, plan, switchTo, textIn, versionStore, VersionsGone } from "./versions.js";
import { codeFile } from "./codeFiles.js";
import { Folders } from "./folders.js";
import { displayTitle, historyTitle } from "./title.js";
import { accessSync, constants, createReadStream, existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { appendFile, mkdir, mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { basename, delimiter, dirname, isAbsolute, join, relative } from "node:path";
import { homedir, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import { Hono, type Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import { getMimeType } from "hono/utils/mime";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { changesIn, repositoryRoot } from "../git/changes.js";
import { createWorktree, getWorktreeStatus, inspectRepository, removeWorktree } from "../git/worktree.js";
import { agents, withModes } from "./agents/index.js";
import { pruneCopies } from "./workspace.js";
import { AcpRuntime, agentEnv } from "./acp.js";
import { CodexRuntime, coldCodexOptions } from "./codex.js";
import { Dictation } from "./dictation.js";
import { rulesOf } from "./polishes.js";
import { exportFormats, exportSession, type ExportFormat } from "./export.js";
import { Conflict, errorMessage, Runner, type Hosts } from "./runner.js";
import { DelegateError, Delegations } from "./delegate.js";
import { diagnostics, ErrorLog } from "./diagnostics.js";
import { historyToolNames } from "./delegateText.js";
import { HistoryError, readHistory, searchHistory } from "./historyTools.js";
import { forget, remember, remembered } from "./conventions.js";
import { listSessionsTool, listSpecs, listSpecsTool, readSpecTool, removeSpec, saveSpec, saveSpecTool, SpecError } from "./specs.js";
import { normalizeDelegation } from "./tiers.js";
import { searchAll } from "./search.js";
import { Store } from "./store.js";
import { clearCopies, referencedPaths } from "./conversation.js";
import { moveSessions, namedBy, previewMove } from "./moveSessions.js";
import { folderOf, guardFolders, othersFile, settleFolder, sizeOf, unguardFolders } from "./sessionFolder.js";
import { verifyReference } from "./references.js";
import { accessibleFile, FileError, resolveWithin, maxSvgBytes, openWorkspaceItem, saveAttachment, saveSvgFigure, saveUpload, shareFile } from "./files.js";
import { library, libraryRoot, picture, removeCard, writeCard, type CardInput } from "./knowledge.js";
import { changeMemory, inspectMemory, type MemoryAction } from "./memory.js";
import { academicWriting, loadProject, projectMacros } from "./project.js";
import type { AgentHost, Attachment, ConfigOption, ProjectDisplay, Role, RuntimeConfig, RuntimeFactory, SessionMeta, Settings } from "./types.js";
import { sayIn, type Language } from "../i18n/index.js";

// dsh patch overlays. An overlay replaces a plugin's whole config, so the sandbox entry repeats dsh's own defaults
// (dsh 0.3.0-rc.2) and only adds the rx log folder as a writable root.
const dshMainPatch = (rxLogs: string) => `- id: sandbox-policy
  config:
    mode: !!js process.env.DSH_PERMISSION_MODE ?? 'workspace-write'
    workspaceRoot: !!js process.cwd()
    additionalWritableRoots:
      - ${JSON.stringify(rxLogs)}
`;
// Workers never delegate further (dsh's own subagents included); a read-only task also loses the file-writing tools,
// a task without the web loses the web tools. Commands stay (rx), inside dsh's sandbox.
const dshWorkerPatch = (rxLogs: string, writes: boolean, web: boolean) => dshMainPatch(rxLogs) +
  ["tool-workflow", "tool-subagent", "tool-subagent-fork", "tool-subagent-control", "tool-agent-team", ...(web ? [] : ["tool-web"])]
    .map((id) => `- id: ${id}\n  disabled: true\n`).join("") +
  (writes ? "" : "- id: tool-fs\n  config:\n    write: false\n    edit: false\n    applyPatch: false\n");

/** Where the agents find rx (installed beside the app's node; in development, the repository's bin/). */
export const rxDirectory = fileURLToPath(new URL("../../bin/", import.meta.url));
function bridgeCommand() {
  const here = fileURLToPath(new URL(".", import.meta.url));
  if (existsSync(join(here, "mcpBridge.mjs"))) return { command: process.execPath, args: [join(here, "mcpBridge.mjs")] };
  return { command: process.execPath, args: ["--disable-warning=DEP0205", "--import", import.meta.resolve("tsx"), join(here, "mcpBridge.ts")] };
}

async function refreshModels(store: Store, runtimeId: string) {
  const config = (await store.settings()).runtimes.find(({ id }) => id === runtimeId);
  if (!config?.command || config.kind !== "acp" || !hasCommand(config.command)) return false;
  const version = (await promisify(execFile)(config.command, ["--version"], { shell: false, timeout: 5000 })).stdout.trim();
  if (!version || (await store.settings()).cliVersions?.[runtimeId] === version) return false;
  const cwd = await mkdtemp(join(tmpdir(), "rymoux-models-"));
  const runtime = new AcpRuntime(config, () => {});
  try {
    await runtime.start(cwd);
    const options = runtime.options ?? [];
    if (!options.length) return false;
    const current = await store.settings();
    await store.saveSettings({ ...current, configCache: { ...current.configCache, [runtimeId]: options }, cliVersions: { ...current.cliVersions, [runtimeId]: version } });
    return true;
  } finally { runtime.kill(); await rm(cwd, { recursive: true, force: true }); }
}

/** The commands that update what is older than Rymoux knows it. */
export async function outdated(programs: { command: string; run: string; version?: string }[]) {
  const parts = (version: string) => /\d+\.\d+\.\d+/.exec(version)?.[0].split(".").map((part) => part.padStart(6, "0")).join(".") ?? "";
  const found = await Promise.all(programs.map(async ({ command, run, version }) => {
    const installed = version && parts((await promisify(execFile)(command, ["--version"], { shell: false, timeout: 5000 }).catch(() => ({ stdout: "" }))).stdout);
    return installed && installed < parts(version) ? run : undefined;
  }));
  return found.filter((run) => run !== undefined);
}

function findCommand(command: string) {
  const candidates = isAbsolute(command) ? [command] : (process.env.PATH ?? "").split(delimiter).map((path) => join(path, command));
  return candidates.find((path) => { try { accessSync(path, constants.X_OK); return true; } catch { return false; } });
}
export function hasCommand(command?: string) { return Boolean(command && findCommand(command)); }
/** The sign-in command with the program's path: a terminal's PATH may not have it (just installed, or inside an app). */
function signInWith([command, ...args]: string[]) {
  return [(findCommand(command) ?? join(homedir(), ".local/bin", command)).replace(homedir() + "/", "~/"), ...args].join(" ");
}

class InputError extends Error {}

async function workspace(value: unknown) {
  if (value === "" || value === undefined) return undefined;
  if (typeof value !== "string" || !isAbsolute(value)) throw new InputError("请输入工作目录的绝对路径");
  const info = await stat(value).catch(() => undefined);
  if (!info?.isDirectory()) throw new InputError("工作目录不存在");
  return value;
}

function validSession(id: string) { return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id); }

function redact(value: unknown): string {
  const packet = JSON.stringify(value, (key, value) => /^(authorization|api[_-]?key|access[_-]?token|refresh[_-]?token)$/i.test(key) ? undefined : value);
  return packet.replace(/\bBearer +[A-Za-z0-9._+-]+|\bsk-[A-Za-z0-9_-]+/gi, "[redacted]");
}

/** The interface language, for what is written here in full: exported files, diagnostics, a page's error. The page says which. */
const spoken = (c: Context): Language => getCookie(c, "rymoux-language") === "en" ? "en" : "zh";

export async function createApp(opts: { store: Store; port: number; token: string; factory?: RuntimeFactory; delegationWindow?: number; firstRun?: boolean; dictation?: Pick<Dictation, "open" | "write" | "polish" | "edit" | "close"> }) {
  const { store, port, token } = opts;
  await store.init();
  const errors = new ErrorLog(store.root);
  await errors.trim();
  // A new data folder: the page opens the runtime check once, until that check has been asked for.
  let firstRun = opts.firstRun ?? false;
  let settings = await store.settings();
  const initialCodex = await coldCodexOptions(settings.configCache.codex ?? []);
  let logWrites: Promise<unknown> = Promise.resolve();
  const log = (runtimeId: string, packet: unknown) => {
    if (!settings.debugProtocolLog) return;
    const directory = join(store.root, "logs");
    const line = redact({ runtimeId, at: new Date().toISOString(), packet }) + "\n";
    logWrites = logWrites.then(async () => {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await appendFile(join(directory, "protocol.ndjson"), line, { mode: 0o600 });
    }).catch(() => console.error("无法写入协议日志"));
  };
  const runtimeFactory: RuntimeFactory = opts.factory ?? ((config, emit, host) => {
    const recordPacket = (packet: unknown) => log(config.id, packet);
    if (config.kind === "app-server") return new CodexRuntime(config, emit, recordPacket, host);
    return new AcpRuntime(config, emit, recordPacket, host);
  });
  // dsh accepts an extra writable root only if it exists and is a physical path (no symlinked folder on the way).
  await mkdir(join(store.root, "rx"), { recursive: true, mode: 0o700 });
  const rxLogs = await realpath(join(store.root, "rx"));
  const patches = join(store.root, "delegate");
  await mkdir(patches, { recursive: true, mode: 0o700 });
  const mainPatch = join(patches, "dsh-main.yml");
  await writeFile(mainPatch, dshMainPatch(rxLogs), { mode: 0o600 });
  const workerPatches: Record<string, string> = {};
  for (const writes of [false, true]) for (const web of [false, true]) {
    const file = join(patches, `dsh-worker-${writes ? "write" : "read"}-${web ? "web" : "local"}.yml`);
    await writeFile(file, dshWorkerPatch(rxLogs, writes, web), { mode: 0o600 });
    workerPatches[`${writes}:${web}`] = file;
  }
  await rm(join(patches, "dsh-worker.yml"), { force: true });
  const bridge = bridgeCommand();
  const pathWithRx = rxDirectory.replace(/\/$/, "") + delimiter + (process.env.PATH ?? "");
  // Claude Code can replace a tool result before the model sees it: long Bash output goes through rx's rules there.
  const rxHook = { PostToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: JSON.stringify(join(rxDirectory, "rx")) + " --claude-hook", timeout: 30 }] }] };
  const hosts: Hosts = {
    prepare(key, config, role, session) {
      const policy = role === "worker" ? session.policy : undefined;
      const writes = Boolean(policy?.writes.length), web = Boolean(policy?.web);
      const { args = [], env, ...extra } = agents[config.id]?.launch?.({ worker: Boolean(policy), web, patch: policy ? workerPatches[`${writes}:${web}`] : mainPatch, hooks: rxHook }) ?? {};
      // Every agent that takes MCP tools gets Rymoux's: main sessions all of them, side sessions the history tools and
      // saving a spec, workers the read-only history tools.
      const mcpServers: AgentHost["mcpServers"] = [{ name: "rymoux", command: bridge.command, args: bridge.args, env: { RYMOUX_PORT: String(port), RYMOUX_AGENT_KEY: key, ...(role !== "main" && { RYMOUX_TOOLS: role === "worker" ? "history" : "side" }) } }];
      return { config: args.length ? { ...config, args: [...config.args ?? [], ...args] } : config,
        host: { mcpServers, env: { PATH: pathWithRx, RYMOUX_RX_DIR: rxLogs, ...(policy && { RYMOUX_RX_OWNER: session.id }), ...env }, writableRoots: [rxLogs], ...extra } };
    },
  };
  const runner = new Runner(store, runtimeFactory, undefined, hosts);
  const noticeListeners = new Set<(id: string, text: string) => void>();
  const delegations = new Delegations({
    store, runner, records: join(store.root, "delegations.jsonl"), rxLogs,
    options: (runtimeId) => { const live = runner.options(runtimeId); return live.length ? live : settings.configCache[runtimeId]; },
    notInstalled: (runtimeId) => {
      const config = settings.runtimes.find(({ id }) => id === runtimeId);
      return config && !installed(config) ? config.label : undefined;
    },
    notice: (id, text) => noticeListeners.forEach((listener) => listener(id, text)),
    window: opts.delegationWindow,
  });
  runner.hooks = delegations;
  const folders = new Folders(store.root);
  runner.news = (folder, by, since) => folders.news(folder, by, since);
  runner.made = (folder, by, made, created, code) => folders.made(folder, by, made, created, { code });
  const runs = new Runs();
  const terminals = new Terminals(store.root);
  const dictation = opts.dictation ?? new Dictation((emit) => new CodexRuntime(settings.runtimes.find(({ id }) => agents[id]?.dictates)!, emit, (packet) => log("dictation", packet)));
  runner.closing = () => { runs.close(); terminals.closeAll(); dictation.close(); };
  await pruneCopies(join(store.root, "snapshots"));
  const kept = await store.list(), ids = new Set(kept.map(({ id }) => id));
  for (const root of new Set(kept.flatMap(({ cwd, worktree }) => [cwd, worktree?.repoRoot]))) if (root) await clearCopies(root, ids).catch((error) => errors.add("旧的对话副本", errorMessage(error)));
  runner.watch((id, event) => { if (event.type === "error") errors.add("回合", event.message); });
  await delegations.init();
  const app = new Hono<{ Variables: { session: SessionMeta } }>();
  const assetRoot = fileURLToPath(new URL("../../dist/", import.meta.url));
  const validHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

  app.use("*", async (c, next) => {
    if (!validHosts.has(c.req.header("host") ?? "")) return c.text("Host rejected", 403);
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Content-Type-Options", "nosniff");
    await next();
  });

  app.get("/", (c, next) => {
    if (c.req.query("token") !== token) return next();
    setCookie(c, "rymoux", token, { path: "/", httpOnly: true, sameSite: "Strict" });
    return c.redirect("/");
  });
  app.use("/api/*", async (c, next) => {
    if (getCookie(c, "rymoux") !== token) return c.json({ error: "未授权" }, 401);
    // The cookie goes with requests from any page on this computer's address, whatever its port (a site being developed,
    // a previewed page). Only Rymoux's own page may ask: requests here can run commands.
    const origin = c.req.header("origin");
    if (origin !== undefined && !validHosts.has(origin.replace(/^http:\/\//, ""))) return c.json({ error: "来源不允许" }, 403);
    c.header("Cache-Control", "no-store");
    await next();
  });
  async function sessionFor(id: string) { return validSession(id) ? store.get(id) : undefined; }
  const changing = new Map<string, Set<string>>();
  // A project change spans multiple families. Guard the snapshot from concurrent creates and edits.
  let projectChange = false;
  let mutations = 0;
  app.use("/api/*", async (c, next) => {
    if (c.req.method === "GET" || !/^\/api\/(sessions|projects)(\/|$)/.test(c.req.path) || /\/(stop|permission|close-side|open|code|terminal|terminal\/\w+)$/.test(c.req.path)) return next();
    const bulk = c.req.path === "/api/projects/folder" || c.req.path === "/api/projects/memory";
    if (projectChange || (bulk && mutations)) throw new Conflict("项目正在更新，请稍后再试");
    if (bulk) projectChange = true;
    mutations++;
    try { await next(); } finally { mutations--; if (bulk) projectChange = false; }
  });
  async function duringUpdate<T>(group: string, key: string, action: () => Promise<T>) {
    const pending = changing.get(group) ?? new Set<string>();
    if (pending.has("family") || pending.has(key) || (key === "family" && pending.size)) throw new Conflict("会话正在更新，请稍后再试");
    pending.add(key);
    changing.set(group, pending);
    try { return await action(); } finally {
      pending.delete(key);
      if (!pending.size) changing.delete(group);
    }
  }
  /** Whether something of this conversation is running, that its files must not be moved from under. */
  const atWork = (meta: SessionMeta) => runner.isRunning(meta.id) || Boolean(meta.inFlight) || runs.running(meta.id) || delegations.editingBlocked(meta.id);
  const howToMove = () => ({ edits: (root: string) => folders.seq(root),
    // Outside the Mac app there is no Trash: what was copied also stays where it was.
    ...(process.env.RYMOUX_EXECUTABLE && { trash: trashFolders }) });
  async function childrenOf(session: SessionMeta) {
    if (session.kind === "side") return [];
    const sides = (await store.list()).filter((side) => side.parentId === session.id);
    if (sides.some((side) => runner.isRunning(side.id))) throw new Conflict("请先停止正在运行的侧栏会话");
    return sides;
  }
  for (const pattern of ["/api/sessions/:id", "/api/sessions/:id/*"]) {
    app.use(pattern, async (c, next) => {
      if (c.var.session) return next();
      const session = await sessionFor(c.req.param("id") ?? "");
      if (!session) return c.json({ error: "会话不存在" }, 404);
      c.set("session", session);
      // Keep turn startup and file writes out of a move/delete. Stop and permission must stay reachable.
      if (c.req.method === "GET" || /\/(stop|permission|close-side|open|code|terminal|terminal\/\w+)$/.test(c.req.path)) return next();
      const group = session.parentId ?? session.id;
      const family = c.req.method === "PATCH" || c.req.method === "DELETE" || c.req.path.includes("/worktree");
      return duringUpdate(group, family ? "family" : session.id, next);
    });
  }
  app.onError((error, c) => {
    if (error instanceof Conflict) return c.json({ error: error.message }, 409);
    if (error instanceof InputError || error instanceof SyntaxError || error instanceof FileError || error instanceof VersionsGone) return c.json({ error: error.message }, 400);
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return c.json({ error: "文件不存在" }, 404);
    errors.add(c.req.method + " " + c.req.path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ":id"), errorMessage(error));
    return c.json({ error: errorMessage(error) }, 500);
  });

  // The MCP bridge of an agent process calls back here; its key names the process, and so the turn it runs.
  app.post("/agent/:tool", bodyLimit({ maxSize: 256 * 1024 }), async (c) => {
    const tool = c.req.param("tool");
    const caller = runner.caller(c.req.header("x-rymoux-agent") ?? "");
    if (!caller) return c.json({ error: "没有正在运行的回合可以调用" }, 409);
    const input = await c.req.json<Record<string, unknown>>().catch(() => { throw new DelegateError("需要 JSON"); });
    // History is read-only and open to every agent; the current request itself is not a hit.
    if (historyToolNames.has(tool)) {
      try {
        if (tool === "list_sessions") return c.json(await listSessionsTool(store, caller.sessionId, input));
        if (tool === "list_specs") return c.json(await listSpecsTool(store, caller.sessionId));
        if (tool === "read_spec") return c.json(await readSpecTool(store, input));
        if (tool === "search_history") {
          const current = (await store.messages(caller.sessionId)).findLast(({ role }) => role === "user")?.id;
          return c.json(await searchHistory(store, caller.sessionId, input, current));
        }
        return c.json(await readHistory(store, caller.sessionId, input));
      } catch (error) {
        if (error instanceof HistoryError || error instanceof SpecError) return c.json({ error: error.message }, 400);
        throw error;
      }
    }
    if (tool === "save_spec") {
      if (caller.worker) return c.json({ error: "worker 不能改规范库" }, 403);
      try {
        const result = await saveSpecTool(store, input);
        runner.announce("", { type: "specs" });
        return c.json(result);
      } catch (error) {
        if (error instanceof SpecError) return c.json({ error: error.message }, 400);
        throw error;
      }
    }
    if (caller.kind !== "main" || caller.worker) return c.json({ error: "只有主会话可以下派" }, 403);
    try {
      const parent = caller.sessionId;
      if (tool === "delegate") return c.json(await delegations.delegate(parent, input));
      if (tool === "delegate_wait") return c.json(await delegations.wait(parent, input, c.req.raw.signal));
      if (tool === "delegate_status") return c.json(await delegations.status(parent, input));
      if (tool === "delegate_message") return c.json(await delegations.message(parent, String(input.id ?? ""), String(input.text ?? "")));
      if (tool === "delegate_cancel") return c.json(await delegations.cancel(parent, Array.isArray(input.ids) ? input.ids.map(String) : []));
      return c.json({ error: "未知工具" }, 404);
    } catch (error) {
      if (error instanceof DelegateError) return c.json({ error: error.message }, 400);
      throw error;
    }
  });
  // The activity panel: delegations of one main session or all, and the actions on a worker.
  app.get("/api/delegations", async (c) => {
    const session = c.req.query("session");
    if (session && !validSession(session)) throw new InputError("无效会话");
    return c.json(await delegations.list({ parent: session || undefined }));
  });
  app.get("/api/delegations/stats", async (c) => c.json(await delegations.stats()));
  // 恢复到开工前: the changes view shows the diff first (message "restore:<batch>"); this runs it after the user confirms.
  app.post("/api/delegations/:parent/batch/:batch/restore", async (c) => {
    const parent = c.req.param("parent");
    if (!validSession(parent) || !await store.get(parent)) throw new InputError("无效会话");
    if (runner.isRunning(parent)) throw new Conflict("请先停止主会话当前的轮次");
    try { return c.json(await delegations.restoreBatch(parent, Number(c.req.param("batch")))); }
    catch (error) { if (error instanceof DelegateError) return c.json({ error: error.message }, 400); throw error; }
  });
  app.post("/api/delegations/:parent/:item", async (c) => {
    const parent = c.req.param("parent"), item = c.req.param("item");
    if (!validSession(parent) || !/^d\d+$/.test(item)) throw new InputError("无效下派项");
    const { action, text, model, tier } = await c.req.json<{ action?: string; text?: string; model?: string; tier?: string }>();
    try {
      if (action === "stop") return c.json(await delegations.cancel(parent, [item]));
      if (action === "message" && typeof text === "string") return c.json(await delegations.message(parent, item, text));
      if (action === "model" && typeof model === "string") return c.json(await delegations.switchModel(parent, item, model));
      if (action === "tier" && typeof tier === "string") return c.json(await delegations.switchTier(parent, item, tier));
      if (action === "rerun" && typeof tier === "string") return c.json(await delegations.rerun(parent, item, tier));
      if (action === "undo") return c.json(await delegations.undo(parent, item));
      throw new InputError("无效操作");
    } catch (error) {
      if (error instanceof DelegateError) throw new InputError(error.message);
      throw error;
    }
  });
  app.post("/api/references/verify", bodyLimit({ maxSize: 4096 }), async c => {
    if (!c.req.header("content-type")?.startsWith("application/json")) throw new InputError("需要 JSON");
    const { href } = await c.req.json<{ href?: string }>();
    if (typeof href !== "string") throw new InputError("需要文献链接");
    return c.json(await verifyReference(href));
  });
  // An empty session, which never sends a prompt, for the models of an agent that only names them there.
  const discovered: Record<string, ConfigOption[]> = {}, probing: Record<string, Promise<void> | undefined> = {};
  async function discover(config: RuntimeConfig) {
    const probe = runtimeFactory(config, event => {
      if (event.type === "permission") probe.respond(event.permission.requestId, null);
    });
    const cwd = await mkdtemp(join(tmpdir(), "rymoux-models-"));
    try {
      await probe.start(cwd);
      discovered[config.id] = probe.options ?? [];
    } finally {
      probe.kill();
      await rm(cwd, { recursive: true, force: true });
    }
  }
  const installed = (config: RuntimeConfig) => Boolean(opts.factory) || !config.command || hasCommand(config.command);
  function runtimeStatus(config: RuntimeConfig) {
    const reason = runner.failure(config.id) ??
      (!installed(config) ? `找不到 ${config.command}` : undefined);
    const live = runner.options(config.id);
    const side = runner.options(config.id, "side");
    const saved = settings.configCache[config.id] ?? [];
    let options = live.length ? live : config.kind === "app-server" ? initialCodex : saved;
    if (!options.length && agents[config.id]?.asksForModels) options = side.length ? side : discovered[config.id] ?? [];
    return { id: config.id, label: config.label, available: !reason, installed: installed(config), reason, readOnlyMode: config.readOnlyMode,
      sideOptions: side.length ? withModes(config.id, side) : side, options: withModes(config.id, options) };
  }
  // Whether a folder is inside a Git repository: decides if a new conversation can start in its own worktree.
  app.get("/api/repository", async (c) => {
    const cwd = c.req.query("cwd");
    if (!cwd || !isAbsolute(cwd)) return c.json({});
    const root = await repositoryRoot(cwd).catch(() => undefined);
    return c.json(root ? { root } : {});
  });
  app.get("/api/status", async (c) => {
    settings = await store.settings();
    const chosen = settings.runtimes.find(({ id }) => id === c.req.query("probe"));
    if (chosen && agents[chosen.id]?.asksForModels) {
      const status = runtimeStatus(chosen);
      if (status.available && !status.options.some(option => option.category === "model")) {
        await (probing[chosen.id] ??= discover(chosen).finally(() => { probing[chosen.id] = undefined; }));
      }
    }
    const config = settings.runtimes.find((runtime) => runtime.id === settings.activeRuntimeId);
    return c.json({ runtime: config ? runtimeStatus(config) : null,
      runtimes: settings.runtimes.map(runtimeStatus), locked: runner.isBusy("main"), sideLocked: runner.isBusy("side"), ...(firstRun && { firstRun }),
      ...(process.env.RYMOUX_CONTACT && { contact: { mail: process.env.RYMOUX_CONTACT, version: process.env.RYMOUX_VERSION ?? "" } }) });
  });
  async function checkRuntimes() {
    const entries = (await store.settings()).runtimes;
    return Promise.all(entries.map(async (config) => {
      const result = (state: string, hint?: string, commands?: string[]) => ({ id: config.id, state, hint, commands });
      if (opts.factory) return result(runner.options(config.id).length ? "connected" : "unknown");
      // Everything this runtime needs, each with its install command, and how to sign in afterwards.
      const agent = agents[config.id], guide = agent?.setup;
      const absent = guide?.install.filter(({ command }) => command === agent.config.command ? !installed(config) : !hasCommand(command)) ?? [];
      if (!installed(config) || absent.length) return result("missing", guide ? guide.note : `安装 ${config.command} 后重新打开 Rymoux。`,
        guide && [...absent.map(({ run }) => run), signInWith(guide.login)]);
      if (agent?.asksForModels) {
        const ready = discovered[config.id]?.length || runner.options(config.id).length || runner.options(config.id, "side").length;
        return result(ready ? "connected" : "unknown", agent.asksForModels.hint);
      }
      if (!agent?.signedIn || !guide) return result("unknown");
      const [name, ...args] = agent.signedIn.command;
      const signIn = "在终端运行下面的命令完成登录。", login = [signInWith(guide.login)];
      try {
        const { stdout, stderr } = await promisify(execFile)(name, args, { shell: false, timeout: 5000, maxBuffer: 64 * 1024 });
        if (!agent.signedIn.yes(stdout, stderr)) return result("signed-out", signIn, login);
        const behind = await outdated(guide.install);
        return behind.length ? result("connected", "连接它的程序有新版本，更新后才有最新的模型。在终端运行下面的命令，再重新打开 Rymoux。", behind) : result("connected");
      } catch (reason) {
        const failure = reason as { stdout?: string; stderr?: string };
        return /not (?:logged|signed) in|authentication required|"loggedIn"\s*:\s*false|please.*(?:login|sign in)/i.test((failure.stdout ?? "") + (failure.stderr ?? ""))
          ? result("signed-out", signIn, login) : result("unknown", "检查本机命令或网络后重新检测。");
      }
    }));
  }
  app.get("/api/runtime-check", async (c) => {
    firstRun = false;
    return c.json(await checkRuntimes());
  });
  app.get("/api/diagnostics", async (c) => {
    const states = await checkRuntimes();
    return c.text(await diagnostics(errors, settings.runtimes.map((config) => ({ label: config.label, state: states.find(({ id }) => id === config.id)?.state ?? "unknown",
      commands: [...new Set([...agents[config.id]?.setup?.install.map(({ command }) => command) ?? [], ...config.command ? [config.command] : []])].filter(hasCommand) })), spoken(c)));
  });
  app.get("/api/settings", async (c) => {
    settings = await store.settings();
    const { activeRuntimeId, debugProtocolLog, handoff, proactiveFigures = true, autoApproveFigures = true, inkColors = true, layeredReplies = true, delegation, approvals } = settings;
    return c.json({ activeRuntimeId, debugProtocolLog, handoff, proactiveFigures, autoApproveFigures, inkColors, layeredReplies, delegation, approvals });
  });
  app.patch("/api/settings", async (c) => {
    settings = await store.settings();
    const body = await c.req.json<Partial<Pick<Settings, "activeRuntimeId" | "debugProtocolLog" | "handoff" | "proactiveFigures" | "autoApproveFigures" | "inkColors" | "layeredReplies" | "delegation" | "approvals">>>();
    // Tiers and what is allowed for a day can change while turns and workers run.
    if (body.delegation !== undefined || body.approvals !== undefined) {
      const keys = Object.keys(body).filter((key) => key !== "delegation" && key !== "approvals");
      if (keys.length) throw new InputError("档次和其他设置请分开保存");
      if (body.delegation !== undefined) {
        const delegation = normalizeDelegation(body.delegation);
        if (!delegation.tiers.every((tier) => tier.name.trim() && settings.runtimes.some(({ id }) => id === tier.runtimeId))
          || new Set(delegation.tiers.map(({ name }) => name.trim())).size !== delegation.tiers.length
          || new Set(delegation.tiers.map(({ id }) => id)).size !== delegation.tiers.length) throw new InputError("档次无效：名称不能为空或重复，运行时必须能读写文件");
        settings = { ...settings, delegation: { ...delegation, tiers: delegation.tiers.map((tier) => ({ ...tier, name: tier.name.trim() })) } };
      }
      if (body.approvals !== undefined) {
        // Only revoking happens here; what is allowed for a day is added from a permission card.
        if (!Array.isArray(body.approvals)) throw new InputError("设置无效");
        const kept = new Set(body.approvals.map((entry) => JSON.stringify(entry)));
        settings = { ...settings, approvals: settings.approvals.filter((entry) => kept.has(JSON.stringify(entry))) };
      }
      await store.saveSettings(settings);
      await runner.approvals.load();
      return c.json({ ok: true });
    }
    if (runner.busy) throw new Conflict("请等待当前轮次结束");
    const next = { ...settings, ...body };
    if (!settings.runtimes.some(({ id }) => id === next.activeRuntimeId) || typeof next.debugProtocolLog !== "boolean" ||
      (next.proactiveFigures !== undefined && typeof next.proactiveFigures !== "boolean") ||
      (next.autoApproveFigures !== undefined && typeof next.autoApproveFigures !== "boolean") ||
      (next.inkColors !== undefined && typeof next.inkColors !== "boolean") ||
      (next.layeredReplies !== undefined && typeof next.layeredReplies !== "boolean") ||
      !next.handoff || ![next.handoff.maxChars, next.handoff.recentTurns]
        .every((value) => Number.isSafeInteger(value) && value >= 0)) throw new InputError("设置无效");
    settings = { ...settings, activeRuntimeId: next.activeRuntimeId, debugProtocolLog: next.debugProtocolLog,
      proactiveFigures: next.proactiveFigures ?? settings.proactiveFigures,
      autoApproveFigures: next.autoApproveFigures ?? settings.autoApproveFigures,
      inkColors: next.inkColors ?? settings.inkColors,
      layeredReplies: next.layeredReplies ?? settings.layeredReplies,
      handoff: { maxChars: next.handoff.maxChars, recentTurns: next.handoff.recentTurns } };
    await store.saveSettings(settings);
    return c.json({ ok: true });
  });
  app.get("/api/roles", async (c) => c.json(await store.roles()));
  app.post("/api/roles", async (c) => {
    if (runner.busy) throw new Conflict("请等待当前轮次结束");
    const role = roleInput(await c.req.json());
    const next = { ...role, id: randomUUID() };
    await store.saveRoles([...(await store.roles()), next]);
    return c.json(next, 201);
  });
  app.put("/api/roles/:id", async (c) => {
    if (runner.busy) throw new Conflict("请等待当前轮次结束");
    const roles = await store.roles();
    const index = roles.findIndex(({ id }) => id === c.req.param("id"));
    if (index < 0) return c.json({ error: "角色不存在" }, 404);
    const edited = { ...roleInput(await c.req.json()), id: roles[index].id };
    roles[index] = edited;
    await store.saveRoles(roles);
    return c.json(edited);
  });
  app.delete("/api/roles/:id", async (c) => {
    if (runner.busy) throw new Conflict("请等待当前轮次结束");
    const id = c.req.param("id");
    if (id === "general") throw new InputError("默认角色必须保留");
    await store.saveRoles((await store.roles()).filter((role) => role.id !== id));
    return c.json({ ok: true });
  });
  app.get("/api/knowledge", async c => c.json(await library(store)));
  app.get("/api/knowledge/:id/image", async c => {
    const data = await picture(store, c.req.param("id"));
    c.header("Content-Type", "image/png");
    return c.body(new Uint8Array(data));
  });
  app.delete("/api/knowledge/:id", async c => {
    await removeCard(store, c.req.param("id"), c.req.query("hash"));
    return c.json({ ok: true });
  });
  app.post("/api/knowledge/open", async c => {
    if (!c.req.header("content-type")?.startsWith("application/json")) throw new InputError("需要 JSON");
    await openWorkspaceItem(await libraryRoot(store));
    return c.json({ ok: true });
  });
  app.post("/api/knowledge", bodyLimit({ maxSize: 25 * 1024 * 1024 }), async c => {
    if (!c.req.header("content-type")?.startsWith("application/json")) throw new InputError("需要 JSON");
    return c.json(await writeCard(store, await c.req.json<CardInput>()));
  });
  app.get("/api/search", async c => {
    const offset = Number(c.req.query("offset") ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new InputError("搜索位置无效");
    const session = c.req.query("session");
    if (session !== undefined && !validSession(session)) throw new InputError("找不到会话");
    return c.json(await searchAll(store, c.req.query("q") ?? "", { offset, session }));
  });
  app.get("/api/sessions", async (c) => {
    const parent = c.req.query("parent");
    if (parent && !(await sessionFor(parent))) throw new InputError("找不到主会话");
    const sessions = await store.summaries(c.req.query("q"), parent, c.req.query("scope") === "side");
    for (const session of sessions) session.title = runner.currentTitle(session.id) ?? session.title;
    return c.json(sessions);
  });
  // Each project with its academic writing switch as it applies (the user's choice, else the worked-out default).
  const withSwitches = async (projects: Record<string, ProjectDisplay>) => Object.fromEntries(await Promise.all(Object.entries(projects)
    .map(async ([path, project]) => [path, { ...project, academicWriting: await academicWriting(path, project.academicWriting) }] as const)));
  app.get("/api/projects", async (c) => c.json(await withSwitches(await store.projects())));
  // Specs (规范): the library, kept in Rymoux's data folder.
  const validSpecs = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 50 && value.every((id) => typeof id === "string" && /^[\w-]{1,64}$/.test(id));
  async function projectSpecs(cwd?: string) {
    if (!cwd) return [];
    const real = await realpath(cwd).catch(() => cwd);
    return (await store.projects())[real]?.specs ?? [];
  }
  app.get("/api/specs", async (c) => c.json([...await listSpecs(store), ...await listSpecs(store, "polish")]));
  app.post("/api/specs", async (c) => {
    try { return c.json(await saveSpec(store, await c.req.json())); }
    catch (error) { if (error instanceof SpecError) throw new InputError(error.message); throw error; }
  });
  app.put("/api/specs/:id", async (c) => {
    try { return c.json(await saveSpec(store, { ...await c.req.json<object>(), id: c.req.param("id") })); }
    catch (error) { if (error instanceof SpecError) throw new InputError(error.message); throw error; }
  });
  app.delete("/api/specs/:id", async (c) => {
    try { await removeSpec(store, c.req.param("id")); } catch (error) { if (error instanceof SpecError) throw new InputError(error.message); throw error; }
    return c.json({ ok: true });
  });
  // A new conversation's folder, before its first message: its own roles and macros.
  app.get("/api/project", async (c) => {
    const directory = await workspace(c.req.query("cwd"));
    if (!directory) throw new InputError("请选择项目文件夹");
    const real = await realpath(directory);
    return c.json({ roles: (await loadProject(directory)).roles, macros: await projectMacros(directory), specs: await projectSpecs(directory),
      academicWriting: await academicWriting(directory, (await store.projects())[real]?.academicWriting) });
  });
  app.put("/api/projects", async (c) => {
    const { path, name, collapsed, order, pinned, academicWriting: academic, specs } = await c.req.json<{ path?: string } & Partial<ProjectDisplay>>();
    if (pinned !== undefined && typeof pinned !== "boolean") throw new InputError("无效置顶状态");
    if (specs !== undefined && !validSpecs(specs)) throw new InputError("无效规范");
    if (academic !== undefined && typeof academic !== "boolean") throw new InputError("无效设置");
    if (typeof path !== "string" || !isAbsolute(path)) throw new InputError("请选择项目文件夹");
    if (name !== undefined && (typeof name !== "string" || !name.trim())) throw new InputError("项目名称不能为空");
    if (collapsed !== undefined && typeof collapsed !== "boolean") throw new InputError("无效折叠状态");
    if (order !== undefined && (!Number.isSafeInteger(order) || order < 0)) throw new InputError("无效项目顺序");
    const projects = await store.projects();
    const directory = projects[path] ? path : await realpath((await workspace(path))!);
    return c.json(await store.saveProject(directory, {
      ...(name !== undefined ? { name: name.trim() } : {}), ...(collapsed !== undefined ? { collapsed } : {}), ...(order !== undefined ? { order } : {}),
      ...(pinned !== undefined ? { pinned } : {}), ...(academic !== undefined ? { academicWriting: academic } : {}), ...(specs !== undefined ? { specs } : {}),
    }).then(withSwitches));
  });
  app.delete("/api/projects", async (c) => {
    const path = c.req.query("path");
    if (typeof path !== "string" || !isAbsolute(path)) throw new InputError("请选择项目文件夹");
    return c.json(await store.removeProject(path));
  });
  async function memoryRoot(path: unknown, write = false) {
    if (typeof path !== "string" || !isAbsolute(path)) throw new InputError("请选择项目文件夹");
    const mains = (await store.summaries()).filter(s => s.projectPath === path);
    if (!Object.hasOwn(await store.projects(), path) && !mains.length) throw new Conflict("项目不存在，请刷新");
    if (await realpath((await workspace(path))!) !== path) throw new Conflict("项目目录已变化，请重新选择");
    if (write) {
      const ids = new Set(mains.map(s => s.id));
      if (mains.some(s => delegations.editingBlocked(s.id)) ||
          (await store.list()).some(s => ids.has(s.parentId ?? s.id) && (s.inFlight || runner.isRunning(s.id))))
        throw new Conflict("请等目标项目中的会话及后台任务结束后再写入");
    }
    return path;
  }
  app.get("/api/projects/memory", async c =>
    c.json(await inspectMemory(await memoryRoot(c.req.query("path")))));
  app.post("/api/projects/memory", async c => {
    if (!c.req.header("content-type")?.startsWith("application/json")) throw new InputError("需要 JSON");
    const change = await c.req.json<{ path: string } & MemoryAction>();
    const root = await memoryRoot(change.path, change.action !== "migrate");
    if (change.action === "migrate") await memoryRoot(change.destination, true);
    await changeMemory(root, change);
    return c.json({ ok: true });
  });
  // :remember[…] in a reply: added to (or taken out of) "## 约定" in the session's AGENTS.md only on the user's click.
  app.post("/api/sessions/:id/remember", async (c) => {
    const meta = c.var.session;
    if (!meta.cwd) throw new InputError("这个会话没有工作目录，没有 AGENTS.md 可写");
    const { text, undo, check } = await c.req.json<{ text?: string; undo?: boolean; check?: boolean }>();
    const root = await realpath(meta.cwd);
    if (check) return c.json({ remembered: await remembered(root, text) });
    return c.json(undo ? await forget(root, text) : await remember(root, text));
  });
  // A file under memory/, opened with the system's app (MEM1: the panel shows AGENTS.md and opens the rest).
  app.post("/api/projects/memory/open", async c => {
    const { path, name } = await c.req.json<{ path?: string; name?: string }>();
    if (typeof name !== "string" || !/^memory\/[^\0]+$/.test(name) || name.split("/").includes("..")) throw new InputError("只能打开 memory/ 下的文件");
    const root = await memoryRoot(path);
    await openWorkspaceItem(root, name);
    return c.json({ ok: true });
  });
  app.post("/api/projects/folder", async (c) => {
    if (!c.req.header("content-type")?.startsWith("application/json")) throw new InputError("需要 JSON");
    const { path, action, destination, members, sessionId, confirmPath, preview } = await c.req.json<{
      path: string; action: string; destination?: string; members?: string[]; sessionId?: string; confirmPath?: string; preview?: boolean;
    }>();
    if (typeof path !== "string" || !isAbsolute(path) || !["open", "move", "detach", "trash", "delete", "deleteAndTrash"].includes(action))
      throw new InputError("无效的项目操作");
    const projects = await store.projects();
    const mains = (await store.summaries()).filter(s => s.projectPath === path);
    if (!projects[path] && !mains.length) throw new Conflict("项目已变更，请刷新");
    const trash = action === "trash" || action === "deleteAndTrash";
    const deleting = action === "delete" || action === "deleteAndTrash";
    if ((trash || action === "open") && await realpath((await workspace(path))!) !== path)
      throw new Conflict("文件夹路径已变化，请重新选择");
    if (action === "open") {
      await openWorkspaceItem(path);
      return c.json({ ok: true });
    }
    if (sessionId !== undefined && (action !== "trash" || mains.length !== 1 || mains[0].id !== sessionId))
      throw new Conflict("多个会话共用此文件夹，请从项目菜单操作，或只解除当前会话的关联");
    const ids = new Set(mains.map(s => s.id));
    if (!Array.isArray(members) || ids.size !== members.length || !members.every(id => ids.has(id)) || new Set(members).size !== ids.size)
      throw new Conflict("项目会话已变化，请重新确认");
    const all = await store.list();
    const affected = all.filter(s => ids.has(s.parentId ?? s.id));
    if (affected.some(atWork)) throw new Conflict("请先停止项目中正在运行的会话");
    if (affected.some(s => s.worktree && !s.worktree.removed)) throw new Conflict("请先移除会话工作树");
    let target: string | undefined;
    if (action === "move") {
      const folder = await workspace(destination);
      if (!folder) throw new InputError("请选择目标文件夹");
      target = await realpath(folder);
      if (path === target) return c.json(projects);
    }
    if (trash) {
      if (confirmPath !== path) throw new InputError("需要确认完整文件夹路径");
      const home = homedir();
      const data = await realpath(store.root);
      const inside = (file: string, root: string) => file === root || file.startsWith(root + "/");
      if (!process.env.RYMOUX_EXECUTABLE) throw new Conflict("请在 Mac 版 Rymoux 中使用废纸篓");
      if (dirname(path) === "/" || inside(home, path) || inside(data, path) || inside(path, data)
        || ["/System", "/Library", "/Applications", "/usr", "/bin", "/sbin", "/private/etc", "/private/var/db", join(home, "Library"), join(home, ".Trash")].some(root => inside(path, root))
        || (dirname(path) === home && (basename(path).startsWith(".") || ["Desktop", "Documents", "Downloads", "Movies", "Music", "Pictures", "Public", "Applications"].includes(basename(path)))))
        throw new Conflict("无法移走系统目录、个人主目录或应用数据目录");
      const other = all.filter(s => s.cwd && !ids.has(s.parentId ?? s.id));
      const paths = await Promise.all(other.map(s => realpath(s.cwd!).catch(() => s.cwd!)));
      if (paths.some(p => inside(p, path)) || Object.keys(projects).some(p => p !== path && inside(p, path)))
        throw new Conflict("文件夹内还有其他项目或会话，请先解除关联");
    }
    if (preview) return c.json(await previewMove(store, affected, target));
    // Never fall back to permanent removal. The sessions stay intact if Finder cannot trash the folder.
    if (!deleting) await moveSessions(store, affected, target, { ...howToMove(), ...(trash && { whole: path }) });
    else if (trash) await trashFolders([path]);
    if (deleting) {
      await removeSessions(affected.sort((a, b) => Number(!!b.parentId) - Number(!!a.parentId)));
    } else {
      if (target && !projects[target]) {
        const display = projects[path];
        await store.saveProject(target, display ? { ...display, name: display.name === basename(path) ? basename(target) : display.name } : {});
      }
    }
    return c.json(await store.removeProject(path));
  });
  app.post("/api/sessions", async (c) => {
    const { title, cwd, runtimeId, roleId, choices, parentId } = await c.req.json<{
      title?: string; cwd?: string; runtimeId?: string; roleId?: string; choices?: Record<string, string | boolean>; parentId?: string;
    }>();
    if (title !== undefined && typeof title !== "string") throw new InputError("无效标题");
    const parent = typeof parentId === "string" ? await sessionFor(parentId) : undefined;
    if (parentId !== undefined && (!parent || parent.kind === "side")) throw new InputError("找不到主会话");
    const config = settings.runtimes.find(({ id }) => id === (runtimeId ?? settings.activeRuntimeId)) ?? (parent && !runtimeId ? settings.runtimes[0] : undefined);
    if (!config) throw new InputError("无效 Runtime");
    const directory = parent && cwd === undefined ? parent.cwd : await workspace(cwd);
    if (roleId !== undefined && ![...(await store.roles()), ...(await loadProject(directory)).roles].some(({ id }) => id === roleId)) throw new InputError("找不到角色");
    if (choices && Object.entries(choices).some(([id, value]) => !validChoice(config, id, value, Boolean(parent)))) throw new InputError("当前 Runtime 不支持该选项");
    const create = async () => c.json(await store.create({ title, cwd: directory, roleId, choices, parentId: parent?.id }, config.id), 201);
    if (!parent) return create();
    return duringUpdate(parent.id, randomUUID(), async () => {
      const current = await store.get(parent.id);
      if (!current || current.cwd !== parent.cwd) throw new Conflict("主会话已变化");
      return create();
    });
  });
  app.get("/api/sessions/:id", async (c) => {
    const meta = c.var.session;
    const messages = await store.messages(meta.id);
    meta.title = runner.currentTitle(meta.id) ?? displayTitle(meta, messages[0]?.content);
    const undone = meta.cwd && messages.some(({ changes }) => changes) ? Object.keys(await folders.undone(await realpath(meta.cwd).catch(() => meta.cwd!))) : [];
    return c.json({ meta, messages: messages.map((message) => message.view ? { ...message, view: { active: message.view.active } } : message), inflight: runner.snapshot(meta.id) ?? null, ...(undone.length && { undone }) });
  });
  app.delete("/api/sessions/:id/messages/:message", async c => {
    const meta = c.var.session;
    const id = c.req.param("message");
    const parent = meta.parentId ?? meta.id;
    if (runner.isRunning(meta.id) || meta.inFlight || runner.isRunning(parent) || delegations.editingBlocked(parent))
      throw new Conflict("请等当前会话及其后台任务结束再删除消息");
    const children = await childrenOf(meta);
    const all = await store.messages(meta.id, true);
    const index = all.findIndex(m => m.id === id && !m.superseded);
    if (index < 0) return c.json({ error: "消息不存在" }, 404);

    // Keep sequence numbers for existing records. Later diagnostic snapshots may include the removed text.
    const kept = all.filter(m => m.id !== id);
    for (const m of kept.slice(index)) delete m.sentContext;
    const next = { ...meta, pinnedMessageIds: meta.pinnedMessageIds.filter(key => key !== id) };
    if (!meta.titleLocked && !all.slice(0, index).some(m => !m.superseded && m.role === "user"))
      Object.assign(next, { title: historyTitle(kept), retitled: undefined });
    // A resumed CLI thread cannot unsee deleted content. Discard both its disk and in-memory bindings.
    async function reset(session: SessionMeta) {
      runner.forget(session.id);
      await store.save({ ...session, bindings: {}, binding: undefined,
        parentSyncedSeq: session.parentSyncedSeq === undefined ? undefined : 0 });
    }
    for (const child of children) {
      if (child.worker) continue;
      const history = await store.messages(child.id, true);
      const shared = history.filter(m => m.sentContext?.includes("<main-context>"));
      if (child.parentSyncedSeq === undefined && !shared.length && !Object.values(child.bindings ?? {}).some(b => b.parentSyncedSeq)) continue;
      await reset(child);
      if (shared.length) {
        for (const m of shared) delete m.sentContext;
        await store.replaceHistory(child.id, history);
      }
    }
    await reset(next);
    await store.replaceHistory(meta.id, kept);
    return c.json({ ok: true });
  });
  app.delete("/api/sessions/:id", async (c) => {
    const session = c.var.session;
    const sides = await childrenOf(session);
    await runner.stopAndWait(session.id);
    await delegations.forget(session.id);
    // Asked for in the question before: its files go to the Trash. When they cannot, nothing is deleted.
    const own = c.req.query("files") && !session.parentId && session.folder ? join(sessionRoot(session), session.folder) : undefined;
    if (own && existsSync(own)) { await trashFolders([own]); await unguardFolders(sessionRoot(session)); }
    await removeSessions([...sides, session]);
    return c.json({ ok: true });
  });
  async function removeSessions(items: SessionMeta[]) {
    for (const item of items) {
      if (item.kind === "side") runner.closeSide(item.id);
      else runner.forget(item.id);
      runs.stop(item.id); terminals.close(item.id); dropped.delete(item.id);
      await store.remove(item.id);
    }
  }
  app.post("/api/sessions/:id/worktree", async (c) => {
    const meta = c.var.session;
    if (runner.isRunning(meta.id) || meta.inFlight || (meta.worktree && !meta.worktree.removed)) throw new Conflict("会话正在运行或已有工作树");
    if ((await store.messages(meta.id, true)).length) throw new Conflict("只有尚无轮次的会话可以创建工作树");
    const { branch = "rymoux/" + meta.id.slice(0, 8) } = await c.req.json<{ branch?: string }>();
    if (typeof branch !== "string" || !branch || branch.includes("\0")) throw new InputError("无效的分支名称");
    const repoRoot = await repositoryRoot(meta.cwd);
    if (!repoRoot) throw new InputError("工作目录不在 Git 仓库内");
    const sides = await childrenOf(meta);
    const hash = createHash("sha256").update(repoRoot).digest("hex").slice(0, 8);
    const directory = join(store.root, "worktrees", basename(repoRoot) + "-" + hash);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const { worktree, baseCommit } = await createWorktree(repoRoot, { path: join(directory, meta.id), branch, base: "HEAD" })
      .catch((error) => { throw new Conflict(errorMessage(error)); });
    const updated = { ...meta, cwd: worktree.path, worktree: { path: worktree.path, branch, baseCommit, repoRoot } };
    await store.save(updated);
    for (const side of sides) if (side.cwd === meta.cwd && !side.worktree) await store.save({ ...side, cwd: updated.cwd });
    return c.json({ ...updated, projectPath: repoRoot }, 201);
  });
  app.post("/api/sessions/:id/worktree/remove", async (c) => {
    const meta = c.var.session;
    const tree = meta.worktree;
    if (!tree || tree.removed) throw new Conflict("会话没有可移除的工作树");
    if (runner.isRunning(meta.id) || meta.inFlight) throw new Conflict("请先停止当前轮次");
    const sides = await childrenOf(meta);
    const { worktrees } = await inspectRepository(tree.repoRoot);
    const current = worktrees.find((item) => item.path === tree.path);
    if (!current || current.branch !== tree.branch) throw new Conflict("工作树不存在或分支已变化");
    await unguardFolders(tree.path);
    const status = await getWorktreeStatus(tree.path);
    if (status.changes.length || status.ignored.length) return c.json({ error: "工作树中还有改动或被忽略的文件", status }, 409);
    await removeWorktree(tree.repoRoot, current).catch((error) => { throw new Conflict(errorMessage(error)); });
    const updated = { ...meta, cwd: tree.repoRoot, worktree: { ...tree, removed: true } };
    await store.save(updated);
    for (const side of sides) if (side.cwd === tree.path) await store.save({ ...side, cwd: updated.cwd });
    return c.json({ ...updated, projectPath: tree.repoRoot });
  });
  app.on("GET", ["/api/sessions/:id/changes", "/api/sessions/:id/changes/patch"], async (c) => {
    const meta = c.var.session;
    const patch = c.req.path.endsWith("/patch");
    const message = c.req.query("message");
    // "delegation:d3": the worker's own changes, from its before and in-scope after trees.
    const delegated = message?.startsWith("delegation:") ? message.slice("delegation:".length) : undefined;
    // "restore:2": everything changed in the working folder since the 2nd delegation began, before restoring it.
    const restoring = message?.startsWith("restore:") ? Number(message.slice("restore:".length)) : undefined;
    const trees = message === undefined ? undefined : restoring !== undefined ? await delegations.restoreTrees(meta.id, restoring).catch(() => undefined)
      : delegated ? await delegations.trees(meta.id, delegated).catch(() => undefined) : (await store.messages(meta.id, true))
      .find((item) => item.role === "assistant" && item.id === message)?.changes;
    if (message !== undefined && !trees) return c.json({ error: "找不到该回复的改动记录" }, 404);
    const root = trees && "outside" in trees && trees.outside && meta.cwd ? (await folderStore(meta.cwd, store.root)).gitDir : await repositoryRoot(meta.cwd);
    if (!root) return patch ? c.json({ error: "文件不在改动列表中" }, 404) : c.json({ kind: "none", files: [] });
    const review = await changesIn(root, meta.worktree?.removed ? undefined : meta.worktree?.baseCommit, trees);
    if (!patch) return c.json(review.summary);
    const file = review.summary.files.find((item) => item.path === c.req.query("path"));
    if (!file) return c.json({ error: "文件不在改动列表中" }, 404);
    const result = await review.patch(file);
    return typeof result === "string" ? c.text(result) : c.json(result);
  });
  // The session's workspace: every file its replies delivered (newest first, still on disk) and its figures.
  app.get("/api/sessions/:id/outputs", async (c) => {
    const meta = c.var.session;
    const root = sessionRoot(meta);
    const seen = new Set<string>();
    const files: { path: string; message: string; seq?: number; at: string }[] = [], figures: typeof files = [];
    for (const message of (await store.messages(meta.id)).reverse()) {
      if (message.role !== "assistant") continue;
      // Figures the reply shows inline count too: most figures reach the reader that way.
      const inline = [...referencedPaths(root, message.content)].filter((path) => /\.(?:png|jpe?g|gif|webp|svg)$/i.test(path));
      for (const path of [...message.files ?? [], ...message.figures ?? [], ...inline]) {
        if (seen.has(path)) continue;
        seen.add(path);
        if (!await stat(isAbsolute(path) ? path : join(root, path)).then((info) => info.isFile(), () => false)) continue;
        (/\.(?:png|jpe?g|gif|webp|tiff|heic|svg)$/i.test(path) ? figures : files).push({ path, message: message.id, seq: message.seq, at: message.createdAt });
      }
    }
    return c.json({ cwd: meta.cwd, files, figures });
  });
  app.get("/api/sessions/:id/export", async (c) => {
    const meta = c.var.session;
    const format = c.req.query("format") as ExportFormat;
    if (!exportFormats.includes(format)) throw new InputError("不支持的导出格式");
    const all = await store.messages(meta.id);
    const ids = c.req.query("ids")?.split(",").filter(Boolean);
    if (ids?.some((id) => !all.some((message) => message.id === id))) throw new InputError("找不到要导出的消息");
    // A partial export holds only what was picked: sentContext can carry other messages and project notes, so drop it.
    // A whole export leaves out background task reports (they are Rymoux's, not the conversation); picking one includes it.
    const messages = ids?.length ? all.filter(({ id }) => ids.includes(id)).map(({ sentContext: _context, ...message }) => message)
      : all.filter(({ origin }) => origin !== "delegation");
    const { body, contentType, filename } = await exportSession(format, meta, messages, await projectMacros(meta.cwd), meta.cwd ?? store.sessionDir(meta.id), spoken(c));
    const encodedName = encodeURIComponent(filename).replace(/['()*]/g, (char) => "%" + char.charCodeAt(0).toString(16).toUpperCase());
    c.header("Content-Type", contentType);
    c.header("Content-Disposition", "attachment; filename=rymoux." + filename.split(".").at(-1) + "; filename*=UTF-8''" + encodedName);
    return c.body(typeof body === "string" ? new TextEncoder().encode(body) : new Uint8Array(body));
  });
  const sessionRoot = (meta: SessionMeta) => meta.cwd ?? store.sessionDir(meta.id);
  app.get("/api/sessions/:id/project", async (c) => {
    const cwd = c.var.session.cwd;
    return c.json({ roles: (await loadProject(cwd)).roles, macros: await projectMacros(cwd), specs: await projectSpecs(cwd) });
  });
  app.post("/api/sessions/:id/attachments", bodyLimit({ maxSize: 50 * 1024 * 1024,
    onError: (c) => c.json({ error: "附件超过 50 MB" }, 413) }), async (c) => {
    const meta = c.var.session;
    if (runner.isRunning(meta.id)) throw new Conflict("请先停止当前轮次");
    const { file } = await c.req.parseBody();
    if (!(file instanceof File)) throw new InputError("请选择附件");
    const folder = await settleFolder(store, meta), root = sessionRoot(meta);
    if (!folder) return c.json(await saveAttachment(root, (await loadProject(meta.cwd)).attachmentsDir, file), 201);
    const saved = await saveUpload(root, folder, file);
    if (meta.cwd) await guardFolders(root);
    return c.json(saved, 201);
  });
  app.post("/api/sessions/:id/figures", bodyLimit({ maxSize: maxSvgBytes,
    onError: (c) => c.json({ error: "SVG 超过 2 MB" }, 413) }), async (c) => {
    const meta = c.var.session;
    if (!meta.cwd) throw new InputError("请先设置工作目录");
    const folder = await folderOf(store, meta), saved = await saveSvgFigure(meta.cwd, await c.req.text(), folder);
    if (folder) await guardFolders(meta.cwd);
    return c.json(saved, 201);
  });
  // The conversation's own folder: what is in it, showing it in the Finder, and clearing its intermediate files away.
  app.get("/api/sessions/:id/folder", async (c) => {
    const meta = c.var.session, folder = await folderOf(store, meta);
    if (!folder) return c.json({});
    const path = join(sessionRoot(meta), folder), all = await sizeOf(path);
    // Asked before the folder goes with its conversation: whether another one there still names its files.
    const used = c.req.query("used") && meta.cwd ? await namedBy(store, (await store.list()).filter(({ id, parentId }) => (parentId ?? id) !== (meta.parentId ?? meta.id)), await realpath(meta.cwd), folder) : undefined;
    return c.json({ folder, path, ...all, tmp: await sizeOf(join(path, "tmp")), ...(used !== undefined && { used }) });
  });
  app.post("/api/sessions/:id/folder", async (c) => {
    const { action } = await c.req.json<{ action?: string }>(), meta = c.var.session, folder = await folderOf(store, meta);
    if (!folder || !["show", "clean"].includes(action ?? "")) throw new InputError("这个会话没有自己的文件夹");
    if (action === "show") { await openWorkspaceItem(sessionRoot(meta), folder); return c.json({ ok: true }); }
    const main = meta.parentId ?? meta.id;
    if ((await store.list()).some((item) => (item.parentId ?? item.id) === main && atWork(item))) throw new Conflict("会话正在运行，请等它结束再清理");
    await trashFolders([await resolveWithin(sessionRoot(meta), folder + "/tmp")]);
    return c.json({ ok: true });
  });
  app.get("/api/sessions/:id/move", async (c) => c.json(await previewMove(store, [c.var.session, ...await childrenOf(c.var.session)], await workspace(c.req.query("cwd")))));
  app.post("/api/sessions/:id/share", async (c) => {
    const meta = c.var.session, { path } = await c.req.json<{ path?: string }>();
    if (!meta.cwd) throw new InputError("请先设置工作目录");
    const { root, inside } = await place(meta, path);
    const shared = await shareFile(meta.cwd, await resolveWithin(root, inside));
    await guardFolders(meta.cwd);
    return c.json({ path: shared });
  });
  app.get("/api/sessions/:id/files", async (c) => {
    const asked = c.req.query("path") ?? "", outside = isAbsolute(asked) ? await place(c.var.session, asked) : undefined;
    const file = await accessibleFile(outside?.root ?? sessionRoot(c.var.session), outside?.inside ?? asked);
    c.header("Content-Type", file.type.mime);
    c.header("Content-Length", String(file.size));
    c.header("Content-Security-Policy", "default-src 'none'; sandbox");
    if (!file.type.image) c.header("Content-Disposition", "attachment");
    // Shown by the web view's own PDF reader, which a sandbox would keep from starting.
    if (c.req.query("inline") && file.type.mime === "application/pdf") { c.header("Content-Disposition", "inline"); c.header("Content-Security-Policy", undefined); }
    return c.body(Readable.toWeb(createReadStream(file.absolute)) as unknown as ReadableStream<Uint8Array>);
  });
  // The code column: folders one level at a time, a file's text, and saving it over exactly the version that was read.
  /** The main conversation whose code column this is. */
  const mainOf = (meta: SessionMeta) => meta.parentId ?? meta.id;
  // Without a working folder the agent works in the session's own folder, beside Rymoux's records of it.
  const recordsOf = (meta: SessionMeta) => (path: string) => !meta.cwd && /^(?:meta\.json|messages\.jsonl)(?:\.|$)/.test(path);
  /** Where a file the page names lies: in the working folder, or outside it when the user dropped it on the column or a
   * reply of this conversation names it. `name`: how it is called from then on (relative inside, absolute outside). */
  const dropped = new Map<string, Set<string>>();
  async function place(meta: SessionMeta, path: unknown): Promise<{ root: string; inside: string; name: string }> {
    if (typeof path !== "string" || !path) throw new InputError("无效的文件路径");
    const root = sessionRoot(meta), inside = await insideFolder(root, path);
    if (inside !== undefined) {
      if (recordsOf(meta)(inside)) throw new FileError("这是 Rymoux 的会话记录，不能在这里打开");
      return { root, inside, name: inside };
    }
    const refused = new FileError("只能打开工作目录里的、回复提到的，或你拖进来的文件");
    if (!isAbsolute(path)) throw refused;
    // Refused before saying whether there is such a file.
    const file = await realpath(path).catch(() => path);
    if (!dropped.get(meta.id)?.has(file)) {
      const family = [meta, ...(await store.list()).filter(({ parentId }) => parentId === meta.id)];
      const named = await Promise.all(family.map(async ({ id }) => (await store.messages(id)).some(({ role, files, content }) => files?.includes(path) || (role === "assistant" && content.includes(path)))));
      if (!named.includes(true)) throw refused;
    }
    return { root: dirname(file), inside: basename(file), name: path };
  }
  const codePath = async (meta: SessionMeta, path: unknown) => (await place(meta, path)).name;
  // Files dropped on the column from the Finder: the Mac app says which; those outside the folder may be opened from then on.
  app.post("/api/sessions/:id/dropped", async (c) => {
    const { paths } = await c.req.json<{ paths?: string[] }>(), meta = c.var.session;
    if (!Array.isArray(paths) || paths.some((path) => typeof path !== "string" || !isAbsolute(path))) throw new InputError("无效的文件路径");
    const known = dropped.get(meta.id) ?? new Set<string>();
    dropped.set(meta.id, known);
    const names: string[] = [];
    for (const path of paths) {
      if (!(await stat(path)).isFile()) continue;
      const file = await realpath(path);
      known.add(file);
      names.push((await place(meta, file)).name);
    }
    return c.json(names);
  });
  /** The programs that can open a file, its usual one first (the Mac app knows them). */
  async function programs(file: string) {
    if (!process.env.RYMOUX_EXECUTABLE) return [];
    return JSON.parse((await promisify(execFile)(process.env.RYMOUX_EXECUTABLE, ["--apps-for", file], { shell: false })).stdout) as { name: string; path: string }[];
  }
  app.get("/api/sessions/:id/apps", async (c) => {
    const { root, inside } = await place(c.var.session, c.req.query("path"));
    return c.json(await programs(await resolveWithin(root, inside)));
  });
  app.get("/api/sessions/:id/tree", async (c) => {
    const folder = c.req.query("path") ?? "", records = recordsOf(c.var.session);
    return c.json((await listFolder(sessionRoot(c.var.session), folder)).filter(({ name }) => folder || !records(name)));
  });
  app.get("/api/sessions/:id/code", async (c) => {
    const { root, inside, name } = await place(c.var.session, c.req.query("path"));
    return c.json({ ...await readCode(root, inside), path: name });
  });
  // A new file, made by the user: known as a hand edit. One that is there already is only opened.
  app.post("/api/sessions/:id/code", async (c) => {
    const { path } = await c.req.json<{ path?: string }>(), root = await realpath(sessionRoot(c.var.session));
    if (typeof path !== "string") throw new InputError("无效的文件路径");
    const made = await createCode(root, path);
    if (made.created) { runner.touched(root, [made.path]); await folders.created(root, mainOf(c.var.session), made.path); }
    return c.json(made, made.created ? 201 : 200);
  });
  app.put("/api/sessions/:id/code", bodyLimit({ maxSize: 8 * 1024 * 1024, onError: (c) => c.json({ error: "文件超过 2 MB，请用本机程序编辑" }, 413) }), async (c) => {
    const { path, text, hash } = await c.req.json<{ path?: string; text?: string; hash?: string }>();
    if (typeof text !== "string" || typeof hash !== "string") throw new InputError("无效的保存请求");
    const { root, inside, name } = await place(c.var.session, path);
    const saved = await writeCode(root, inside, text, hash);
    if ("stale" in saved) return c.json({ error: "文件在别处被改过", file: saved.stale }, 409);
    const folder = await realpath(sessionRoot(c.var.session));
    runner.touched(folder, [name]);
    await folders.edited(folder, mainOf(c.var.session), name, saved.before, text);
    return c.json({ hash: saved.hash });
  });
  // Running a file: the command the user confirmed for it, or a suggestion to confirm.
  app.get("/api/sessions/:id/command", async (c) => {
    const root = await realpath(sessionRoot(c.var.session)), path = await codePath(c.var.session, c.req.query("path"));
    const confirmed = await folders.command(root, path);
    return c.json({ command: confirmed ?? suggestCommand(await store.messages(c.var.session.parentId ?? c.var.session.id), root, path), confirmed: confirmed !== undefined });
  });
  app.post("/api/sessions/:id/run", async (c) => {
    const { path, command } = await c.req.json<{ path?: string; command?: string }>();
    if (typeof command !== "string" || !command.trim() || command.length > 4000) throw new InputError("请填写要运行的命令");
    const meta = c.var.session, root = await realpath(sessionRoot(meta)), script = await codePath(meta, path);
    await folders.setCommand(root, script, command.trim());
    const records = recordsOf(meta), shown = await concerning(meta);
    if (runs.running(meta.id)) throw new Conflict("上一次运行还没结束");
    return new Response(runs.start(meta.id, root, command.trim(), (file) => records(file) || !shown(file), (files, before) => { runner.touched(root, files); return folders.made(root, mainOf(meta), files, (file) => !before.has(file), { script }); }),
      { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
  });
  // The terminal: opening it streams its output; typing and resizing come as requests of their own, in order.
  const size = (value: unknown, fallback: number) => typeof value === "number" && Number.isInteger(value) && value > 1 && value < 1000 ? value : fallback;
  app.post("/api/sessions/:id/terminal", async (c) => {
    const { cols, rows } = await c.req.json<{ cols?: number; rows?: number }>();
    return new Response(terminals.open(c.var.session.id, await realpath(sessionRoot(c.var.session)), size(cols, 80), size(rows, 24)), { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" } });
  });
  app.post("/api/sessions/:id/terminal/input", async (c) => {
    const { text } = await c.req.json<{ text?: string }>();
    if (typeof text === "string") terminals.write(c.var.session.id, text);
    return c.json({ ok: true });
  });
  app.post("/api/sessions/:id/terminal/resize", async (c) => {
    const { cols, rows } = await c.req.json<{ cols?: number; rows?: number }>();
    terminals.resize(c.var.session.id, size(cols, 80), size(rows, 24));
    return c.json({ ok: true });
  });
  app.post("/api/sessions/:id/terminal/close", (c) => { terminals.close(c.var.session.id); return c.json({ ok: true }); });
  // Previewing a web page of the working folder: under an address only Rymoux's page knows, and always in a sandbox of
  // its own, so that its scripts can neither act as Rymoux nor read its cookie. Hidden files (.env, .git) are not served.
  const previews = new Map<string, string>();
  app.get("/api/sessions/:id/preview", async (c) => {
    const root = await realpath(sessionRoot(c.var.session));
    const known = [...previews].find(([, folder]) => folder === root)?.[0] ?? randomBytes(24).toString("hex");
    previews.set(known, root);
    return c.json({ base: "/preview/" + known + "/" });
  });
  app.get("/preview/:key/*", async (c) => {
    const root = previews.get(c.req.param("key"));
    const path = decodeURIComponent(c.req.path.split("/").slice(3).join("/")) || "index.html";
    if (!root || path.split("/").some((part) => part.startsWith("."))) return c.text(sayIn(spoken(c), "找不到文件"), 404);
    const file = await resolveWithin(root, path), info = await stat(file);
    if (!info.isFile() || /^(?:meta\.json|messages\.jsonl)$/.test(path) && root.startsWith(await realpath(store.root))) return c.text(sayIn(spoken(c), "找不到文件"), 404);
    c.header("Content-Security-Policy", "sandbox allow-scripts allow-forms allow-modals allow-popups");
    c.header("Access-Control-Allow-Origin", "*");
    c.header("Cache-Control", "no-store");
    c.header("Content-Type", getMimeType(file) ?? "application/octet-stream");
    return c.body(Readable.toWeb(createReadStream(file)) as unknown as ReadableStream<Uint8Array>);
  });
  app.post("/api/sessions/:id/run/stop", (c) => { runs.stop(c.var.session.id); return c.json({ ok: true }); });
  // The results of the working folder: which are the latest, which are left from before, and clearing those away.
  // Other conversations' own files are not among them.
  const concerning = async (meta: SessionMeta) => { const folder = await folderOf(store, meta); return (path: string) => !othersFile(path, folder); };
  app.get("/api/sessions/:id/results", async (c) => c.json(await folders.results(await realpath(sessionRoot(c.var.session)), mainOf(c.var.session))));
  app.post("/api/sessions/:id/results", async (c) => {
    const { remove } = await c.req.json<{ remove?: string[] }>();
    const meta = c.var.session, root = await realpath(sessionRoot(meta)), by = mainOf(meta);
    const old = new Set((await folders.results(root, by)).old.map(({ path }) => path));
    if (!Array.isArray(remove) || remove.some((path) => !old.has(path))) throw new InputError("只能清理旧的结果文件");
    await trashFiles(root, remove);
    await folders.settled(root, by, remove);
    if (meta.cwd) await forgetOlder(await versionStore(meta.cwd, store.root));
    return c.json(await folders.results(root, by));
  });
  app.post("/api/sessions/:id/trash", async (c) => {
    const { root, inside } = await place(c.var.session, (await c.req.json<{ path?: string }>()).path);
    await trashFiles(root, [inside]);
    return c.json({ ok: true });
  });
  // Taking a turn's changes back, or bringing them forward again. Without `choice`: only what it would touch.
  app.post("/api/sessions/:id/undo", async (c) => {
    const { message, redo, choice } = await c.req.json<{ message?: string; redo?: boolean; choice?: "all" | "untouched" }>();
    const meta = c.var.session;
    const changes = (await store.messages(meta.id, true)).find(({ id }) => id === message)?.changes;
    if (!message || !changes || !meta.cwd) return c.json({ error: "找不到这一轮的改动记录" }, 404);
    const folder = await realpath(meta.cwd);
    if (runner.sessionsIn(folder).length) throw new Conflict("这个文件夹里还有回合在运行，请先等它结束或停止");
    const undone = (await folders.undone(folder))[message];
    if (Boolean(undone) !== Boolean(redo)) throw new Conflict(redo ? "这一轮没有撤回过" : "这一轮已经撤回");
    const versions = changes.outside ? await folderStore(meta.cwd, store.root) : { root: (await repositoryRoot(meta.cwd))! };
    const [from, to] = undone ? [undone.to, undone.from] : [changes.after, changes.before];
    const { now, paths, later } = await plan(versions, from, to);
    if (!choice) return c.json({ paths, later });
    const chosen = choice === "all" ? paths : paths.filter((path) => !later.includes(path));
    const texts = await Promise.all(chosen.map(async (path) => ({ path: relative(folder, join(versions.root, path)), before: await currentText(versions, path), after: await textIn(versions, to, path) })));
    const next = await switchTo(versions, to, chosen);
    await keep(versions, message, now, next);
    await folders.setUndone(folder, message, redo ? undefined : { from: now, to: next });
    for (const { path, before, after } of texts) if (after !== undefined && !path.startsWith("..") && codeFile.test(path)) await folders.edited(folder, mainOf(meta), path, before, after, true);
    return c.json({ paths: chosen, later: [] });
  });
  app.post("/api/sessions/:id/open", async (c) => {
    const { path, reveal, app } = await c.req.json<{ path?: string; reveal?: boolean; app?: string }>();
    if (path !== undefined && (typeof path !== "string" || !path)) throw new InputError("无效的文件路径");
    const { root, inside } = path ? await place(c.var.session, path) : { root: sessionRoot(c.var.session), inside: undefined };
    if (inside && app !== undefined) {
      const file = await resolveWithin(root, inside);
      if (!(await programs(file)).some((program) => program.path === app)) throw new InputError("这个软件打不开这个文件");
      await promisify(execFile)("open", ["-a", app, file], { shell: false });
      return c.json({ ok: true });
    }
    await openWorkspaceItem(root, inside, reveal === true);
    return c.json({ ok: true });
  });
  app.patch("/api/sessions/:id", async (c) => {
    const meta = c.var.session;
    if (runner.isRunning(meta.id)) throw new Conflict("请先停止当前轮次");
    const { title, cwd, runtimeId, roleId, option, pin, sharedParent, pinned, specs } = await c.req.json<{
      title?: string; cwd?: string; runtimeId?: string; roleId?: string; option?: { id: string; value: string | boolean }; pin?: string; sharedParent?: boolean;
      pinned?: boolean; specs?: string[];
    }>();
    if (specs !== undefined) {
      if (!validSpecs(specs)) throw new InputError("无效规范");
      meta.specs = specs.length ? specs : undefined;
    }
    if (pinned !== undefined) {
      if (typeof pinned !== "boolean") throw new InputError("无效置顶状态");
      meta.pinned = pinned || undefined;
    }
    if (title !== undefined && (typeof title !== "string" || !title.trim())) throw new InputError("标题不能为空");
    if (title !== undefined) { meta.title = title.trim(); meta.titleLocked = true; }
    const original = { ...meta };
    if (cwd !== undefined) meta.cwd = await workspace(cwd);
    if (sharedParent !== undefined) {
      if (meta.kind !== "side" || typeof sharedParent !== "boolean") throw new InputError("只有侧栏会话可更改共享");
      meta.parentSyncedSeq = sharedParent ? meta.parentSyncedSeq ?? 0 : undefined;
    }
    if (runtimeId !== undefined) {
      if (!settings.runtimes.some((runtime) => runtime.id === runtimeId)) throw new InputError("无效 Runtime");
      meta.runtimeId = runtimeId;
    }
    if (roleId !== undefined) {
      const global = await store.roles();
      const project = await loadProject(meta.cwd);
      if (![...project.roles, ...global].some((role) => role.id === roleId)) throw new InputError("找不到角色");
      meta.roleId = roleId;
    }
    if (option) {
      const config = settings.runtimes.find(({ id }) => id === meta.runtimeId);
      if (!config || !validChoice(config, option.id, option.value, meta.kind === "side")) throw new InputError("当前 Runtime 不支持该选项");
      meta.configChoices = { ...meta.configChoices, [meta.runtimeId]: { ...meta.configChoices[meta.runtimeId], [option.id]: option.value } };
    }
    if (pin !== undefined) {
      if (!(await store.messages(meta.id)).some((message) => message.id === pin)) throw new InputError("找不到消息");
      meta.pinnedMessageIds = meta.pinnedMessageIds.includes(pin)
        ? meta.pinnedMessageIds.filter((id) => id !== pin) : [...meta.pinnedMessageIds, pin];
    }
    if (meta.cwd !== original.cwd) {
      const sides = await childrenOf(original);
      if ([original, ...sides].some((item) => item.worktree && !item.worktree.removed)) throw new Conflict("请先移除会话工作树");
      if ([original, ...sides].some(atWork)) throw new Conflict("请先停止正在运行的会话和下派任务");
      await moveSessions(store, [original, ...sides], meta.cwd, howToMove());
      const { editsSeen, moved } = (await store.get(meta.id))!;
      Object.assign(meta, { editsSeen, moved });
    }
    await store.save(meta);
    // A main session switched to read-only takes write rights back from its running workers at once.
    if (option || runtimeId !== undefined) await delegations.parentChanged(meta.id);
    return c.json(meta);
  });
  function validChoice(config: RuntimeConfig, id: string, value: string | boolean, side = false) {
    const status = runtimeStatus(config);
    const item = (side && status.sideOptions.length ? status.sideOptions : status.options).find((item) => item.id === id);
    if (item?.category === "mode" && typeof value === "string" && /bypass|danger.full.access|yolo/i.test(value)) return false;
    return item?.type === "select" ? item.options?.some((choice) => choice.value === value) : item?.type === "boolean" && typeof value === "boolean";
  }
  /** The code column beside a side conversation: its files are the main conversation's. */
  async function sharedView(meta: SessionMeta, view: unknown) {
    const parent = view && meta.parentId ? await store.get(meta.parentId) : undefined;
    return parent && describeView(view, async (path) => { try { const { root, inside } = await place(parent, path); return await readCode(root, inside); } catch { return undefined; } });
  }
  const checkedAttachments = (meta: SessionMeta, attachments: Attachment[]) => Promise.all(attachments.map(async (attachment) => {
    if (typeof attachment?.path !== "string" || typeof attachment.name !== "string") throw new InputError("无效附件");
    const file = await accessibleFile(sessionRoot(meta), attachment.path);
    return { path: attachment.path, name: attachment.name, kind: file.type.image ? "image" as const : "file" as const,
      mimeType: file.type.mime, size: file.size };
  }));
  app.post("/api/sessions/:id/turns", async (c) => {
    const { text, attachments = [], freshNative, specs, view } = await c.req.json<{ text?: string; attachments?: Attachment[]; freshNative?: boolean; specs?: string[]; view?: unknown }>();
    if (specs !== undefined && !validSpecs(specs)) throw new InputError("无效规范");
    if (!Array.isArray(attachments) || typeof text !== "string" || (!text.trim() && !attachments.length)) throw new InputError("请输入消息或添加附件");
    const checked = await checkedAttachments(c.var.session, attachments);
    settings = await store.settings();
    const config = settings.runtimes.find((runtime) => runtime.id === c.var.session.runtimeId);
    if (!config) return c.json({ error: "当前 Runtime 不可用" }, 503);
    return c.json(await runner.start(c.var.session, text, config, checked, { freshNative: freshNative === true, ...(specs?.length && { specs }), view: await sharedView(c.var.session, view) }), 202);
  });
  app.post("/api/sessions/:id/revise", async (c) => {
    const meta = c.var.session;
    if (runner.isRunning(meta.id)) throw new Conflict("已有一轮对话正在运行");
    const { messageId, text, attachments, specs, view } = await c.req.json<{ messageId?: string; text?: string; attachments?: Attachment[]; specs?: string[]; view?: unknown }>();
    if ((specs !== undefined && !validSpecs(specs)) || (attachments !== undefined && !Array.isArray(attachments))) throw new InputError("无效的修改请求");
    const history = await store.messages(meta.id);
    const userIndex = history.at(-1)?.role === "user" ? history.length - 1 : history.length - 2;
    const user = history[userIndex];
    const previous = history.at(-1);
    const retry = text === undefined;
    if (user?.role !== "user" || (retry ? previous?.role !== "assistant" || previous.id !== messageId : user.id !== messageId || typeof text !== "string" || (!text.trim() && !(attachments ?? user.attachments)?.length))) {
      throw new InputError("只能编辑或重试最后一轮");
    }
    settings = await store.settings();
    const runtimeId = (retry ? previous?.runtimeId : undefined) ?? meta.runtimeId;
    const config = settings.runtimes.find(({ id }) => id === runtimeId);
    if (!config) throw new InputError("当前 Runtime 不可用");
    const model = retry && previous?.model;
    const option = model ? runtimeStatus(config).options.find((item) => ["model", "model_config"].includes(item.category ?? "") && item.options?.some(({ value }) => value === model)) : undefined;
    const options = option && model ? { ...meta.configChoices[runtimeId], [option.id]: model } : undefined;
    const supersede = retry ? [previous!.id] : history.slice(userIndex).map(({ id }) => id);
    // An edited message stands for the old one: what went with that goes with it, as far as the user left it.
    const files = retry || !attachments ? user.attachments : await checkedAttachments(meta, attachments);
    return c.json(await runner.start(meta, text ?? user.content, config, files, { supersede, reuse: retry ? user : undefined, options, specs: specs ?? user.specs, edits: user.edits, moved: user.moved, view: await sharedView(meta, view) }), 202);
  });
  app.post("/api/sessions/:id/stop", async (c) => { await runner.stop(c.var.session.id); return c.json({ ok: true }); });
  // For the user's next message, which follows as soon as this answers.
  app.post("/api/sessions/:id/cut", async (c) => { await runner.stopAndWait(c.var.session.id, true); return c.json({ ok: true }); });
  app.post("/api/sessions/:id/close-side", (c) => {
    const meta = c.var.session;
    if (meta.kind !== "side") throw new InputError("只有侧栏会话可关闭进程");
    runner.closeSide(meta.id);
    return c.json({ ok: true });
  });
  app.post("/api/sessions/:id/permission", async (c) => {
    const { requestId, optionId } = await c.req.json<{ requestId: string; optionId: string | null }>();
    if (!runner.respond(c.var.session.id, requestId, optionId)) return c.json({ error: "权限请求已结束或选项无效" }, 404);
    return c.json({ ok: true });
  });
  // One event stream for the whole page (a browser allows only ~6 connections per host, so not one per pane).
  // Text and thought go out as deltas numbered per session; structural events carry the whole in-flight state and the
  // activity map the sidebar uses.
  // Speech for a composer, piece by piece (a minute and a half at most is under 5 MB). Opened as the recording starts, so that the
  // first piece does not wait for it.
  app.post("/api/dictation/open", async (c) => { await dictation.open(); return c.json({ ok: true }); });
  app.post("/api/dictation", bodyLimit({ maxSize: 5 * 1024 * 1024 }), async (c) => c.json({ text: await dictation.write(new Uint8Array(await c.req.arrayBuffer())) }));
  app.post("/api/dictation/polish", bodyLimit({ maxSize: 256 * 1024 }), async (c) => {
    const { text, polish } = await c.req.json<{ text: string; polish?: string }>();
    return c.json({ text: await dictation.polish(text, rulesOf((await listSpecs(store, "polish")).find(({ id }) => id === polish))) });
  });
  app.post("/api/dictation/edit", bodyLimit({ maxSize: 256 * 1024 }), async (c) => {
    const { selection, request } = await c.req.json<{ selection: string; request: string }>();
    return c.json({ text: await dictation.edit(selection, request) });
  });
  app.get("/api/stream", (c) => streamSSE(c, async (stream) => {
    const unsubscribe = runner.watch((sessionId, event, seq) => {
      const delta = event.type === "text" || event.type === "thought";
      const data = JSON.stringify(delta ? { sessionId, event, seq }
        : { sessionId, event, seq, inflight: runner.snapshot(sessionId) ?? null, activity: runner.activity() });
      void stream.writeSSE({ data }).catch(() => unsubscribe());
    });
    try {
      await stream.writeSSE({ data: JSON.stringify({ event: { type: "hello" }, activity: runner.activity() }) });
      if (!stream.aborted) await new Promise<void>((resolve) => stream.onAbort(resolve));
    } finally { unsubscribe(); }
  }));
  app.get("/api/sessions/:id/inflight", (c) => c.json({ inflight: runner.snapshot(c.var.session.id) ?? null }));

  app.get("/assets/*", serveStatic({ root: assetRoot }));
  app.get("/", serveStatic({ path: join(assetRoot, "index.html") }));
  // The small window of dictation in other programs (Dictate.swift shows it).
  app.get("/float", serveStatic({ path: join(assetRoot, "float.html") }));
  app.get("/dev/render", serveStatic({ path: join(assetRoot, "index.html") }));
  app.get("/dev/typography", serveStatic({ path: join(assetRoot, "index.html") }));
  // A new version of Antigravity, or of the adapter of Claude Code, can bring new models: read the model list once per
  // version, in the background, so that the pickers offer them before the first turn.
  if (!opts.factory) for (const [id, { modelsByVersion }] of Object.entries(agents)) if (modelsByVersion) {
    void refreshModels(store, id).then((changed) => { if (changed) runner.announce("", { type: "models", runtimeId: id }); }).catch(() => undefined);
  }
  return { app, runner, delegations, onDelegationNotice: (listener: (id: string, text: string) => void) => noticeListeners.add(listener) };
}

function roleInput(body: Partial<Role>) {
  if (typeof body.name !== "string" || !body.name.trim() || typeof body.instructions !== "string") throw new InputError("需要角色名称和指令");
  return { name: body.name.trim(), instructions: body.instructions };
}

// Use the native launcher pipe. Hidden WebKit panes can be suspended while a turn runs.
// Notices name the session by its title, or by the start of its first question while it has none.
export function watchNotices(runner: Runner, store: Store, send: (id: string, state: string, label: string) => void) {
  const results = new Map<string, "complete" | "failed">();
  let queue = Promise.resolve();
  async function label(id: string) {
    const meta = await store.get(id);
    if (!meta) return "会话";
    const title = runner.currentTitle(id) ?? meta.title;
    if (meta.titleLocked || title !== "新会话") return title;
    const first = (await store.messages(id)).find(({ role }) => role === "user")?.content.replace(/\s+/g, " ").trim() ?? "";
    return first.length > 24 ? first.slice(0, 24) + "…" : first || title;
  }
  return runner.watch((id, event) => {
    if (event.type === "done" && event.stopReason !== "cancelled" && !results.has(id)) results.set(id, "complete");
    if (event.type === "error" && runner.isRunning(id) && !runner.isForceStopping(id)) results.set(id, "failed");
    const state = event.type === "turn_started" ? (results.delete(id), "start")
      : event.type === "permission" && runner.snapshot(id)?.permissions.length === 1 ? "permission"
      : event.type === "permission_resolved" && !runner.snapshot(id)?.permissions.length ? "clear"
      : event.type === "turn_ended" ? results.get(id) ?? "clear" : undefined;
    if (event.type === "turn_ended") results.delete(id);
    if (!state) return;
    // Keep each session's notices in order while titles are read.
    queue = queue.then(async () => send(id, state, state === "permission" || state === "complete" || state === "failed" ? await label(id) : ""));
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.RYMOUX_SERVER_PORT || 4317);
  const token = randomBytes(32).toString("hex");
  const root = process.env.RYMOUX_DATA_DIR || join(homedir(), ".local-ai-client");
  const firstRun = !existsSync(root);
  const store = new Store(root);
  // The Mac app discards stderr, so what the server reports there also goes to the error log.
  const errors = new ErrorLog(root), print = console.error;
  console.error = (...parts: unknown[]) => { errors.add("服务", parts.map(errorMessage).join(" ")); print(...parts); };
  process.on("uncaughtExceptionMonitor", (error) => errors.add("崩溃", errorMessage(error)));
  const { app, runner, onDelegationNotice } = await createApp({ store, port, token, firstRun });
  // Automatic continuation stopped: a system notification, so the user knows results are waiting.
  if (process.env.RYMOUX_EXECUTABLE) onDelegationNotice((id) => {
    void store.get(id).then((meta) => process.stdout.write("notice " + JSON.stringify({ id, state: "delegations", title: meta?.title ?? "下派" }) + "\n"));
  });
  if (process.env.RYMOUX_EXECUTABLE) watchNotices(runner, store, (id, state, title) => {
    process.stdout.write("notice " + JSON.stringify({ id, state, title }) + "\n");
  });
  const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, () => {
    console.log(`rymoux http://127.0.0.1:${port}/?token=${token}`);
  });
  process.on("exit", () => runner.close());
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => {
    runner.close();
    server.close(() => process.exit(0));
    if ("closeAllConnections" in server) server.closeAllConnections();
  });
}
