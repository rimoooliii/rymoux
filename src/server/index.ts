import { insideFolder, listFolder, readCode, trashFiles, writeCode } from "./code.js";
import { describeView } from "./codeView.js";
import { Runs, suggestCommand } from "./run.js";
import { Terminals } from "./terminals.js";
import { currentText, forgetOlder, folderStore, keep, plan, switchTo, textIn, versionStore, VersionsGone } from "./versions.js";
import { codeFile } from "./codeFiles.js";
import { editorOwner, Folders } from "./folders.js";
import { displayTitle, historyTitle } from "./title.js";
import { createReadStream, existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { appendFile, mkdir, mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { basename, delimiter, dirname, isAbsolute, join, relative, sep } from "node:path";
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
import { agent, agents } from "./agents/index.js";
import { dshMode, dshMainPatch, dshWorkerPatch } from "./agents/harness.js";
import { secretReads } from "./agents/claude.js";
import { modelEffort } from "./modes.js";
import { pruneCopies, toPosix } from "./workspace.js";
import { AcpRuntime, agentEnv } from "./acp.js";
import { VoiceSessions } from "./voice.js";
import { CodexRuntime, coldCodexOptions } from "./codex.js";
import { DeepSeekRuntime, deepSeekKey, desktopDeepSeekKey, setDesktopDeepSeekKey } from "./deepseek.js";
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
import { removeTranscript, writeTranscript, referencedPaths } from "./conversation.js";
import { areaDirectory, prepareArea, relocate } from "./sessionArea.js";
import { copySessionFiles } from "./sessionFiles.js";
import { verifyReference } from "./references.js";
import { accessibleFile, FileError, resolveWithin, maxSvgBytes, openWorkspaceItem, saveAttachment, saveSvgFigure } from "./files.js";
import { library, libraryRoot, picture, removeCard, writeCard, type CardInput } from "./knowledge.js";
import { changeMemory, inspectMemory, type MemoryAction } from "./memory.js";
import { academicWriting, loadProject, projectMacros } from "./project.js";
import type { AgentHost, Attachment, ConfigOption, McpApproval, ProjectDisplay, Role, RuntimeConfig, RuntimeFactory, SessionMeta, Settings } from "./types.js";
import { sayIn, type Language } from "../i18n/index.js";
import { system } from "../system/index.js";

/** Where the agents find rx (installed beside the app's node; in development, the repository's bin/). */
export const rxDirectory = fileURLToPath(new URL("../../bin/", import.meta.url));
function bridgeCommand() {
  const here = fileURLToPath(new URL(".", import.meta.url));
  if (existsSync(join(here, "mcpBridge.mjs"))) return { command: process.execPath, args: [join(here, "mcpBridge.mjs")] };
  return { command: process.execPath, args: ["--disable-warning=DEP0205", "--import", import.meta.resolve("tsx"), join(here, "mcpBridge.ts")] };
}

const launched = (command: string, args: string[], options: { timeout: number; maxBuffer?: number }) => {
  const { file, args: all } = system.launch(command, args);
  return promisify(execFile)(file, all, { ...options, shell: false });
};

async function refreshModels(store: Store, runtimeId: string) {
  const config = (await store.settings()).runtimes.find(({ id }) => id === runtimeId);
  if (!config?.command || config.kind !== "acp" || !hasCommand(config.command)) return false;
  const version = (await launched(config.command, ["--version"], { timeout: 5000 })).stdout.trim();
  if (!version || (await store.settings()).cliVersions?.[runtimeId] === version) return false;
  const cwd = await mkdtemp(join(tmpdir(), "rymoux-models-"));
  const runtime = new AcpRuntime(config, () => {});
  try {
    await runtime.start(cwd);
    const options = runtime.options ?? [];
    if (!options.length) return false;
    await store.updateSettings(current => {
      current.configCache[runtimeId] = options;
      current.cliVersions = { ...current.cliVersions, [runtimeId]: version };
    });
    return true;
  } finally { runtime.kill(); await system.removeFolder(cwd); }
}

export const hasCommand = (command?: string) => Boolean(command && system.find(command));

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

export async function createApp(opts: { store: Store; port: number; token: string; factory?: RuntimeFactory; delegationWindow?: number; firstRun?: boolean }) {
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
    if (config.kind === "openai-chat") return new DeepSeekRuntime(config, emit);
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
  const pathWithRx = system.onPath(rxDirectory) + delimiter + (process.env.PATH ?? "");
  // Claude Code can replace a tool result before the model sees it: long Bash output goes through rx's rules there.
  const rxHook = { PostToolUse: [system.rxHook(rxDirectory)] };
  const hosts: Hosts = {
    delegates: (config) => config.kind === "acp" || config.kind === "app-server",
    prepare(key, config, role, session) {
      const dsh = agent(config.id)?.localMode;
      const policy = role === "worker" ? session.policy : undefined;
      const writes = Boolean(policy?.writes.length), web = Boolean(policy?.web);
      // The DeepSeek key reaches dsh (its web search) only from the Keychain, and no other agent process.
      const key_ = dsh && system.directChat ? desktopDeepSeekKey() : undefined;
      const env: Record<string, string> = { PATH: pathWithRx, RYMOUX_RX_DIR: rxLogs, ...(key_ && { DEEPSEEK_API_KEY: key_ }),
        // dsh never asks before a command or an edit inside a writable sandbox, so every worker runs in its read-only
        // sandbox: writing (an edit, a command that writes) needs a widening request, which Rymoux answers by its rules.
        ...(policy && { RYMOUX_RX_OWNER: session.id }), ...(dsh && policy && { DSH_PERMISSION_MODE: "read-only" }) };
      // Every agent that takes MCP tools gets Rymoux's: main sessions all of them, side sessions the history tools and
      // saving a spec, workers the read-only history tools.
      const mcpServers: AgentHost["mcpServers"] = hosts.delegates(config)
        ? [{ name: "rymoux", command: bridge.command, args: bridge.args, env: { RYMOUX_PORT: String(port), RYMOUX_AGENT_KEY: key, ...(role !== "main" && { RYMOUX_TOOLS: role === "worker" ? "history" : "side" }) } }] : [];
      const patched = dsh ? { ...config, args: [...config.args ?? [], "--patch", policy ? workerPatches[`${writes}:${web}`] : mainPatch] } : config;
      // Rymoux's own tools are allowed outright; a worker's web tools follow its task.
      const claudeSettings = { hooks: rxHook, permissions: role === "main" || !policy ? { allow: ["mcp__rymoux"] }
        : { allow: ["mcp__rymoux", ...web ? ["WebSearch", "WebFetch"] : []], deny: web ? secretReads : ["WebSearch", "WebFetch"] } };
      return { config: patched, host: { mcpServers, env, writableRoots: [rxLogs], ...(agent(config.id)?.hooks && { claudeSettings }),
        ...(config.kind === "app-server" && policy && { webSearch: web }) } };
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
  runner.news = (folder, since, meta) => folders.news(folder, since, editorOwner(meta));
  runner.made = (folder, made, created, code, meta) => folders.made(folder, made, created, { code, owner: editorOwner(meta) });
  const runs = new Runs();
  const terminals = new Terminals(store.root);
  const voices = new VoiceSessions();
  runner.closing = () => { voices.close(); runs.close(); terminals.closeAll(); };
  await pruneCopies(join(store.root, "snapshots"));
  runner.watch((id, event) => { if (event.type === "error") errors.add("回合", event.message); });
  delegations.setApprovals(settings.mcpApprovals ?? []);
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
    // WebView2 keeps this origin across upgrades. An old HTML entry can reference
    // editor chunks that no longer exist, even after replacing the installer.
    c.header("Cache-Control", "no-store");
    if (c.req.query("token") !== token) return next();
    setCookie(c, "rymoux", token, { path: "/", httpOnly: true, sameSite: "Strict" });
    return c.redirect("/?launch=" + randomUUID());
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
  const changing = new Map<string, Set<string | symbol>>();
  const outsideUpdate = (path: string) => /\/(stop|permission|interruption|close-side|open|terminal\/\w+)$/.test(path)
    || (!system.turnReview && /\/(code|terminal)$/.test(path));
  // A project change spans multiple families. Guard the snapshot from concurrent creates and edits.
  let projectChange = false;
  let mutations = 0;
  app.use("/api/*", async (c, next) => {
    if (c.req.method === "GET" || !/^\/api\/(sessions|projects)(\/|$)/.test(c.req.path) || outsideUpdate(c.req.path)) return next();
    const bulk = c.req.path === "/api/projects/folder" || c.req.path === "/api/projects/memory";
    if (projectChange || (bulk && mutations)) throw new Conflict("项目正在更新，请稍后再试");
    if (bulk) projectChange = true;
    mutations++;
    try { await next(); } finally { mutations--; if (bulk) projectChange = false; }
  });
  async function duringUpdate<T>(group: string, key: string | symbol, action: () => Promise<T>) {
    const pending = changing.get(group) ?? new Set<string | symbol>();
    if (pending.has("family") || pending.has(key) || (key === "family" && pending.size)) throw new Conflict("会话正在更新，请稍后再试");
    pending.add(key);
    changing.set(group, pending);
    try { return await action(); } finally {
      pending.delete(key);
      if (!pending.size) changing.delete(group);
    }
  }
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
      if (c.req.method === "GET" || outsideUpdate(c.req.path)) return next();
      const group = session.parentId ?? session.id;
      // Multiple saves may queue for a file, but none may overlap a folder change.
      if (c.req.path.endsWith("/code")) return duringUpdate(group, Symbol(), next);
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
  app.post("/api/voice/:key", bodyLimit({ maxSize: 3 * 1024 * 1024 }), async c => {
    const key = c.req.param("key");
    if (!system.turnReview || !/^[a-f0-9-]{36}$/.test(key) || !c.req.header("content-type")?.startsWith("application/json"))
      throw new InputError("无效操作");
    const { audio, text, style, close } = await c.req.json<{ audio?: string; text: string; style?: string; close?: boolean }>();
    if (close === true) { voices.close(key); return c.json({ ok: true }); }
    const config = settings.runtimes.find(r => r.id === "codex" && r.kind === "app-server");
    if (!config) return c.json({ error: "当前 Runtime 不可用" }, 503);
    const valid = audio !== undefined ? typeof audio === "string" && /^data:audio\/wav;base64,UklGR[A-Za-z0-9+/]+=*$/.test(audio)
      : typeof text === "string" && text.trim() && (style === undefined || (typeof style === "string" && style.length <= 40000));
    if (!valid) throw new InputError("无效操作");
    try {
      return c.json({ text: await voices.run(key, config, audio ? { audio } : { text, style }) });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "";
      return c.json({ error: ["Codex 未提供支持音频输入的模型", "语音处理超时"].includes(reason) ? reason : "语音处理失败" }, 503);
    }
  });
  app.post("/api/references/verify", bodyLimit({ maxSize: 4096 }), async c => {
    if (!c.req.header("content-type")?.startsWith("application/json")) throw new InputError("需要 JSON");
    const { href } = await c.req.json<{ href?: string }>();
    if (typeof href !== "string") throw new InputError("需要文献链接");
    return c.json(await verifyReference(href));
  });
  // Only the selected Harness needs a cold catalogue. An empty ACP session never sends a prompt.
  let discovered: ConfigOption[] = [];
  let probing: Promise<void> | undefined;
  async function discoverDsh(config: RuntimeConfig) {
    const probe = runtimeFactory(config, event => {
      if (event.type === "permission") probe.respond(event.permission.requestId, null);
    });
    const cwd = await mkdtemp(join(tmpdir(), "rymoux-dsh-"));
    try {
      await probe.start(cwd);
      discovered = probe.options ?? [];
    } finally {
      probe.kill();
      await system.removeFolder(cwd);
    }
  }
  const installed = (config: RuntimeConfig) => Boolean(opts.factory) || !config.command || hasCommand(config.command);
  function runtimeStatus(config: RuntimeConfig) {
    const missingKey = config.kind === "openai-chat" && !deepSeekKey(config);
    const reason = runner.failure(config.id) ?? (missingKey ? "请设置 DEEPSEEK_API_KEY" : undefined) ??
      (!installed(config) ? `找不到 ${config.command}` : undefined);
    const live = runner.options(config.id);
    const side = runner.options(config.id, "side");
    const saved = settings.configCache[config.id] ?? [];
    const dsh = agent(config.id)?.localMode;
    let options = live.length ? live : agent(config.id)?.localCatalog ? initialCodex : saved;
    if (dsh && !options.length) options = side.length ? side : discovered;
    return { id: config.id, label: config.label, available: !reason, installed: installed(config), reason, ...(system.unsandboxed.includes(config.id) && { unsandboxed: true }), readOnlyMode: config.readOnlyMode,
      sideOptions: dsh && side.length ? [...side, dshMode] : side, options: dsh ? [...options, dshMode] : options };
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
    const probe = c.req.query("probe");
    if (agent(probe)?.probeModels) {
      const harness = settings.runtimes.find(runtime => runtime.id === probe);
      if (harness) {
        const status = runtimeStatus(harness);
        if (status.available && !status.options.some(option => option.category === "model")) {
          probing ??= discoverDsh(harness).finally(() => { probing = undefined; });
          await probing;
        }
      }
    }
    const config = settings.runtimes.find((runtime) => runtime.id === settings.activeRuntimeId);
    return c.json({ runtime: config ? runtimeStatus(config) : null,
      runtimes: settings.runtimes.map(runtimeStatus), locked: runner.isBusy("main"), sideLocked: runner.isBusy("side"), ...(firstRun && { firstRun }),
      ...(system.turnReview && process.env.RYMOUX_VERSION && { desktopVersion: process.env.RYMOUX_VERSION }),
      ...(process.env.RYMOUX_CONTACT && { contact: { mail: process.env.RYMOUX_CONTACT, version: process.env.RYMOUX_VERSION ?? "" } }) });
  });
  async function checkRuntimes() {
    const entries = (await store.settings()).runtimes;
    return Promise.all(entries.map(async (config) => {
      const result = (state: string, hint?: string, commands?: string[]) => ({ id: config.id, state, hint, commands });
      if (opts.factory) return result(runner.options(config.id).length ? "connected" : "unknown");
      // Everything this runtime needs, each with its install command, and how to sign in afterwards.
      const guide = system.installGuide[config.id], profile = agent(config.id);
      const absent = guide ? guide.install.filter(({ command }) => command === profile?.prerequisite ? !hasCommand(command) : !installed(config)) : [];
      if (!installed(config) || absent.length) return result("missing", guide ? guide.note : `安装 ${config.command} 后重新打开 Rymoux。`,
        guide && [...absent.map(({ run }) => run), system.signIn(guide.login[0], guide.login.slice(1))]);
      if (agent(config.id)?.localMode) {
        const ready = discovered.length || runner.options(config.id).length || runner.options(config.id, "side").length;
        return result(ready ? "connected" : "unknown", "使用 DeepSeek Harness 自己的凭据。选择此 Agent 加载模型，发送时验证账号。");
      }
      if (config.kind === "openai-chat") {
        if (!deepSeekKey(config)) return result("signed-out", "在常规设置中保存 DeepSeek API Key。");
        const probe = new DeepSeekRuntime(config, () => {});
        const timer = setTimeout(() => void probe.cancel(), 5000);
        try { await probe.start(); return result("connected"); }
        catch (reason) { return /DeepSeek HTTP 40[13]/.test(errorMessage(reason))
          ? result("signed-out", "检查 DeepSeek API Key 是否有效。") : result("unknown", "检查到 DeepSeek 的网络连接。"); }
        finally { clearTimeout(timer); }
      }
      const command = profile?.check;
      if (!command || !profile?.connected) return result("unknown");
      const [name, ...args] = command;
      const signIn = "在终端运行下面的命令完成登录。", login = [system.signIn(name, system.installGuide[config.id].login.slice(1))];
      try {
        const { stdout, stderr } = await launched(name, args, { timeout: profile.refreshModels ? system.googleCheckMs : 5000, maxBuffer: 64 * 1024 });
        return profile.connected(stdout, stderr) ? result("connected") : result("signed-out", signIn, login);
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
      commands: [...new Set([...system.installGuide[config.id]?.install.map(({ command }) => command) ?? [], ...config.command ? [config.command] : []])].filter(hasCommand) })), spoken(c)));
  });
  app.get("/api/settings", async (c) => {
    settings = await store.settings();
    const { activeRuntimeId, debugProtocolLog, handoff, proactiveFigures = true, autoApproveFigures = true, inkColors = true, layeredReplies = true, delegation, mcpApprovals } = settings;
    return c.json({ activeRuntimeId, debugProtocolLog, handoff, proactiveFigures, autoApproveFigures, inkColors, layeredReplies, delegation, mcpApprovals });
  });
  app.patch("/api/settings", async (c) => {
    const body = await c.req.json<Partial<Pick<Settings, "activeRuntimeId" | "debugProtocolLog" | "handoff" | "proactiveFigures" | "autoApproveFigures" | "inkColors" | "layeredReplies" | "delegation" | "mcpApprovals">> & { revoke?: McpApproval }>();
    settings = await store.updateSettings(current => {
      if (system.projectCommand && body.revoke) {
        const entry = body.revoke;
        // The settings page may predate other grants. Only remove the selected one.
        current.mcpApprovals = current.mcpApprovals?.filter(item => item.project !== entry.project || item.runtimeId !== entry.runtimeId
          || item.server !== entry.server || item.tool !== entry.tool || item.at !== entry.at);
        return;
      }
      // Tiers and remembered MCP approvals can change while turns and workers run: they reach only later work.
      if (body.delegation !== undefined || body.mcpApprovals !== undefined) {
        const keys = Object.keys(body).filter(key => key !== "delegation" && key !== "mcpApprovals");
        if (keys.length) throw new InputError("档次和其他设置请分开保存");
        if (body.delegation !== undefined) {
          const delegation = normalizeDelegation(body.delegation);
          if (!delegation.tiers.every(tier => tier.name.trim() && current.runtimes.some(({ id, kind }) => id === tier.runtimeId && kind !== "openai-chat"))
            || new Set(delegation.tiers.map(tier => tier.name.trim())).size !== delegation.tiers.length
            || new Set(delegation.tiers.map(tier => tier.id)).size !== delegation.tiers.length) throw new InputError("档次无效：名称不能为空或重复，运行时必须能读写文件");
          current.delegation = { ...delegation, tiers: delegation.tiers.map(tier => ({ ...tier, name: tier.name.trim() })) };
        }
        if (body.mcpApprovals !== undefined) {
          // Only revoking happens here; approvals are added from a permission card.
          if (!Array.isArray(body.mcpApprovals)) throw new InputError("设置无效");
          current.mcpApprovals = (current.mcpApprovals ?? []).filter(entry => body.mcpApprovals!.some(item =>
            item.project === entry.project && item.runtimeId === entry.runtimeId && item.server === entry.server && item.tool === entry.tool));
        }
        return;
      }
      if (runner.busy) throw new Conflict("请等待当前轮次结束");
      const next = { ...current, ...body };
      if (!current.runtimes.some(({ id }) => id === next.activeRuntimeId) || typeof next.debugProtocolLog !== "boolean" ||
        (next.proactiveFigures !== undefined && typeof next.proactiveFigures !== "boolean") ||
        (next.autoApproveFigures !== undefined && typeof next.autoApproveFigures !== "boolean") ||
        (next.inkColors !== undefined && typeof next.inkColors !== "boolean") ||
        (next.layeredReplies !== undefined && typeof next.layeredReplies !== "boolean") ||
        !next.handoff || ![next.handoff.maxChars, next.handoff.memoryMaxChars, next.handoff.recentTurns]
          .every(value => Number.isSafeInteger(value) && value >= 0)) throw new InputError("设置无效");
      current.activeRuntimeId = next.activeRuntimeId;
      current.debugProtocolLog = next.debugProtocolLog;
      current.proactiveFigures = next.proactiveFigures;
      current.autoApproveFigures = next.autoApproveFigures;
      current.inkColors = next.inkColors;
      current.layeredReplies = next.layeredReplies;
      current.handoff = { maxChars: next.handoff.maxChars, memoryMaxChars: next.handoff.memoryMaxChars, recentTurns: next.handoff.recentTurns };
    });
    if (!system.projectCommand && (body.delegation !== undefined || body.mcpApprovals !== undefined)) {
      delegations.setApprovals((await store.settings()).mcpApprovals ?? []);
    } else if (system.projectCommand && (body.mcpApprovals !== undefined || body.revoke)) {
      delegations.setApprovals(settings.mcpApprovals ?? []);
    }
    return c.json(system.projectCommand && body.revoke ? { ok: true, mcpApprovals: settings.mcpApprovals ?? [] } : { ok: true });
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
  app.get("/api/specs", async (c) => c.json(await listSpecs(store)));
  app.post("/api/specs", async (c) => {
    try { return c.json(await saveSpec(store, await c.req.json())); }
    catch (error) { if (error instanceof SpecError) throw new InputError(error.message); throw error; }
  });
  app.put("/api/specs/:id", async (c) => {
    try { return c.json(await saveSpec(store, { ...await c.req.json<object>(), id: c.req.param("id") })); }
    catch (error) { if (error instanceof SpecError) throw new InputError(error.message); throw error; }
  });
  app.delete("/api/specs/:id", async (c) => { await removeSpec(store, c.req.param("id")); return c.json({ ok: true }); });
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
    c.json(await inspectMemory(await memoryRoot(c.req.query("path")), settings.handoff.memoryMaxChars)));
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
  const inside = (file: string, root: string) => system.key(file) === system.key(root) || system.key(file).startsWith(system.key(root + sep));
  // A conversation's output folder may itself be the workspace of a different project.
  // Protect it even when recycling only the conversation folder, not the whole project.
  async function checkNested(folders: string[], owners: Set<string>, all: SessionMeta[], projects: Record<string, ProjectDisplay>, ownProject?: string) {
    if (!folders.length) return;
    const others = all.filter(s => s.cwd && !owners.has(s.parentId ?? s.id));
    const paths = await Promise.all(others.map(s => realpath(s.cwd!).catch(() => s.cwd!)));
    paths.push(...Object.keys(projects).filter(path => path !== ownProject));
    if (paths.some(path => folders.some(folder => inside(path, folder))))
      throw new Conflict("文件夹内还有其他项目或会话，请先解除关联");
  }
  async function checkAreaUse(areas: SessionMeta[], all?: SessionMeta[], projects?: Record<string, ProjectDisplay>) {
    if (!system.turnReview) return;
    const owners = areas.filter(item => item.fileArea && !item.parentId);
    const folders = (await Promise.all(owners.map(item => areaDirectory(store, item)))).filter((area): area is string => !!area);
    if (folders.length) await checkNested(folders, new Set(owners.map(item => item.id)), all ?? await store.list(), projects ?? await store.projects());
  }
  app.post("/api/projects/folder", async (c) => {
    if (!c.req.header("content-type")?.startsWith("application/json")) throw new InputError("需要 JSON");
    const { path, action, destination, members, sessionId, confirmPath } = await c.req.json<{
      path: string; action: string; destination?: string; members?: string[]; sessionId?: string; confirmPath?: string;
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
    if (affected.some(s => runner.isRunning(s.id) || s.inFlight)) throw new Conflict("请先停止项目中正在运行的会话");
    if (affected.some(s => s.worktree && !s.worktree.removed)) throw new Conflict("请先移除会话工作树");
    let target: string | undefined;
    if (action === "move") {
      const folder = await workspace(destination);
      if (!folder) throw new InputError("请选择目标文件夹");
      target = await realpath(folder);
      if (path === target) return c.json(projects);
      await checkAreaUse(affected, all, projects);
    }
    if (trash) {
      if (confirmPath !== path) throw new InputError("需要确认完整文件夹路径");
      const home = homedir();
      const data = await realpath(store.root);
      if (!process.env.RYMOUX_EXECUTABLE) throw new Conflict("请在 Mac 版 Rymoux 中使用废纸篓");
      if (system.protectedFolder(path, home) || inside(data, path) || inside(path, data))
        throw new Conflict("无法移走系统目录、个人主目录或应用数据目录");
      await checkNested([path], ids, all, projects, path);
    }
    if (!deleting) {
      checkFolderChange(affected);
      await copySessionFiles(store, affected.filter(s => !s.fileArea), target);
    }
    const recycle = async () => {
      await vacate(path, affected);
      await system.trashFolder(path);
    };
    const keepFiles = trash && !deleting && system.turnReview;
    if (trash && !keepFiles) await recycle();
    if (deleting) {
      await removeSessions(affected.sort((a, b) => Number(!!b.parentId) - Number(!!a.parentId)), !trash);
    } else {
      const updated = affected.map(session => ({ ...session, cwd: target }));
      if (system.turnReview) await relocate(store, affected, updated, keepFiles ? recycle : undefined);
      if (target && !projects[target]) {
        const display = projects[path];
        await store.saveProject(target, display ? { ...display, name: display.name === basename(path) ? basename(target) : display.name } : {});
      }
      if (!system.turnReview) await relocate(store, affected, updated);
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
    if (choices && Object.entries(choices).some(([id, value]) => !validChoice(config, id, value, Boolean(parent), choices.model))) throw new InputError("当前 Runtime 不支持该选项");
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
    const transcript = await store.transcriptMeta(meta);
    if (transcript.cwd) {
      const names = Object.fromEntries(settings.runtimes.map(r => [r.id, r.label]));
      await writeTranscript(transcript, kept, names, {}, "existing");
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
    if (c.req.query("trashFiles") === "1") await checkAreaUse([session]);
    await runner.stopAndWait(session.id);
    if (session.fileArea && !session.parentId && c.req.query("trashFiles") === "1") {
      const area = await areaDirectory(store, session);
      if (area) { await vacate(area, [session, ...sides]); await system.trashFolder(area); }
    }
    await delegations.forget(session.id);
    await removeSessions([...sides, session], true);
    return c.json({ ok: true });
  });
  function checkFolderChange(sessions: SessionMeta[]) {
    if (system.turnReview && sessions.some(({ id }) => terminals.opened(id) || runs.running(id)))
      throw new Conflict("请先结束相关会话的终端和运行中的脚本，再更换文件夹");
  }
  /** Before a folder goes away: what of Rymoux works in it leaves, where the system asks for that. */
  async function vacate(folder: string, sessions: SessionMeta[]) {
    if (!system.holdsFolders) return;
    for (const { id } of sessions) { runs.stop(id); terminals.close(id); }
    await runner.leave(folder);
  }
  async function removeSessions(items: SessionMeta[], transcripts: boolean) {
    for (const item of items) {
      if (transcripts) await removeTranscript(await store.transcriptMeta(item));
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
    checkFolderChange([meta, ...sides]);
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
    const status = await getWorktreeStatus(tree.path);
    if (status.changes.length || status.ignored.length) return c.json({ error: "工作树中还有改动或被忽略的文件", status }, 409);
    checkFolderChange([meta, ...sides]);
    await vacate(tree.path, [meta, ...sides]);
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
    const { body, contentType, filename } = await exportSession(format, meta, messages, await projectMacros(meta.cwd), store.workspace(meta), spoken(c));
    const encodedName = encodeURIComponent(filename).replace(/['()*]/g, (char) => "%" + char.charCodeAt(0).toString(16).toUpperCase());
    c.header("Content-Type", contentType);
    c.header("Content-Disposition", "attachment; filename=rymoux." + filename.split(".").at(-1) + "; filename*=UTF-8''" + encodedName);
    return c.body(typeof body === "string" ? new TextEncoder().encode(body) : new Uint8Array(body));
  });
  const sessionRoot = (meta: SessionMeta) => store.workspace(meta);
  app.get("/api/sessions/:id/project", async (c) => {
    const cwd = c.var.session.cwd;
    return c.json({ roles: (await loadProject(cwd)).roles, macros: await projectMacros(cwd), specs: await projectSpecs(cwd) });
  });
  app.post("/api/sessions/:id/attachments", bodyLimit({ maxSize: 50 * 1024 * 1024,
    onError: (c) => c.json({ error: "附件超过 50 MB" }, 413) }), async (c) => {
    const meta = c.var.session;
    if (runner.isRunning(meta.id) && !(system.turnReview && ["codex", "google"].includes(meta.runtimeId))) throw new Conflict("请先停止当前轮次");
    const { file } = await c.req.parseBody();
    if (!(file instanceof File)) throw new InputError("请选择附件");
    if (meta.fileArea) {
      await prepareArea(store, meta, "uploads");
      return c.json(await saveAttachment(sessionRoot(meta), meta.fileArea + "/uploads", file, true), 201);
    }
    const project = await loadProject(meta.cwd);
    return c.json(await saveAttachment(sessionRoot(meta), project.attachmentsDir, file), 201);
  });
  app.post("/api/sessions/:id/figures", bodyLimit({ maxSize: maxSvgBytes,
    onError: (c) => c.json({ error: "SVG 超过 2 MB" }, 413) }), async (c) => {
    const meta = c.var.session;
    if (!meta.cwd && !meta.fileArea) throw new InputError("请先设置工作目录");
    if (meta.fileArea) await prepareArea(store, meta, "figures");
    return c.json(await saveSvgFigure(sessionRoot(meta), await c.req.text(), meta.fileArea), 201);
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
    return { root: dirname(file), inside: basename(file), name: toPosix(path) };
  }
  const codePath = async (meta: SessionMeta, path: unknown) => (await place(meta, path)).name;
  // Files dropped on the column: the desktop app says which; those outside the folder may be opened from then on.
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
  /** The programs that can open a file, its usual one first (the desktop app knows them). */
  async function programs(file: string) {
    if (!process.env.RYMOUX_EXECUTABLE) return [];
    return system.appsFor(file);
  }
  app.get("/api/sessions/:id/apps", async (c) => {
    const { root, inside } = await place(c.var.session, c.req.query("path"));
    return c.json(await programs(await resolveWithin(root, inside)));
  });
  app.get("/api/sessions/:id/tree", async (c) => {
    const folder = c.req.query("path") ?? "", records = recordsOf(c.var.session);
    return c.json((await listFolder(sessionRoot(c.var.session), folder)).filter(({ name }) => folder || !records(name)));
  });
  // A prompt can outlive the folder shown when it opened. The page's cwd only vetoes an operation.
  const folderChanged = (meta: SessionMeta, cwd?: string) => system.turnReview && cwd !== undefined && cwd !== (meta.cwd ?? "");
  function checkCodeFolder(meta: SessionMeta, cwd?: string) {
    if (folderChanged(meta, cwd)) throw new Conflict("项目目录已变化，请重新选择");
  }
  app.post("/api/sessions/:id/new-file", async c => {
    const { path, cwd } = await c.req.json<{ path?: string; cwd?: string }>();
    checkCodeFolder(c.var.session, cwd);
    if (!path || typeof path !== "string" || !system.plain(path)) throw new InputError("无效的文件路径");
    const meta = c.var.session, root = sessionRoot(meta);
    const name = await insideFolder(root, path);
    if (!name || recordsOf(meta)(name) || name.split("/").some(part => part === ".." || !part)) throw new FileError("文件路径必须位于会话工作目录中");
    const directory = dirname(name) === "." ? await realpath(root) : await resolveWithin(root, toPosix(dirname(name)));
    try {
      const file = join(directory, basename(name));
      await writeFile(file, "", { flag: "wx" });
      runner.userEdited(file);
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (!(await stat(await resolveWithin(root, name))).isFile()) throw new FileError("无效的文件路径");
    }
    return c.json(name);
  });
  app.get("/api/sessions/:id/code", async (c) => {
    const { root, inside, name } = await place(c.var.session, c.req.query("path"));
    return c.json({ ...await readCode(root, inside), path: name, ...(system.turnReview && { cwd: c.var.session.cwd ?? "" }) });
  });
  app.put("/api/sessions/:id/code", bodyLimit({ maxSize: 8 * 1024 * 1024, onError: (c) => c.json({ error: "文件超过 2 MB，请用本机程序编辑" }, 413) }), async (c) => {
    const { path, text, hash, cwd } = await c.req.json<{ path?: string; text?: string; hash?: string; cwd?: string }>();
    if (typeof text !== "string" || typeof hash !== "string") throw new InputError("无效的保存请求");
    const moved = () => c.json({ error: "工作目录已更换，未保存。请先复制你的改动，再重新打开文件", moved: true }, 409);
    if (folderChanged(c.var.session, cwd)) return moved();
    const { root, inside, name } = await place(c.var.session, path);
    const saved = await writeCode(root, inside, text, hash);
    if ("moved" in saved) return moved();
    if ("stale" in saved) return c.json({ error: "文件在别处被改过", file: saved.stale }, 409);
    if (system.turnReview) runner.userEdited(join(await realpath(root), inside));
    await folders.edited(await realpath(sessionRoot(c.var.session)), name, saved.before, text, undefined, editorOwner(c.var.session));
    return c.json({ hash: saved.hash });
  });
  // Running a file: the command the user confirmed for it, or a suggestion to confirm.
  app.get("/api/sessions/:id/command", async (c) => {
    const root = await realpath(sessionRoot(c.var.session)), path = await codePath(c.var.session, c.req.query("path"));
    const confirmed = await folders.command(root, path);
    return c.json({ command: confirmed ?? suggestCommand(await store.messages(c.var.session.parentId ?? c.var.session.id), root, path), confirmed: confirmed !== undefined });
  });
  app.post("/api/sessions/:id/run", async (c) => {
    const { path, command, cwd } = await c.req.json<{ path?: string; command?: string; cwd?: string }>();
    checkCodeFolder(c.var.session, cwd);
    if (typeof command !== "string" || !command.trim() || command.length > 4000) throw new InputError("请填写要运行的命令");
    const meta = c.var.session, root = await realpath(sessionRoot(meta)), script = await codePath(meta, path);
    await folders.setCommand(root, script, command.trim());
    if (runs.running(meta.id)) throw new Conflict("上一次运行还没结束");
    return new Response(runs.start(meta.id, root, command.trim(), recordsOf(meta), (files, before) => folders.made(root, files, (file) => !before.has(file), { script, owner: editorOwner(meta) }), runner.watchRun(root, meta.fileArea)),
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
  app.get("/api/sessions/:id/results", async (c) => c.json(await folders.results(await realpath(sessionRoot(c.var.session)), editorOwner(c.var.session))));
  app.post("/api/sessions/:id/results", async (c) => {
    const { remove, cwd } = await c.req.json<{ remove?: string[]; cwd?: string }>();
    checkCodeFolder(c.var.session, cwd);
    const meta = c.var.session, root = await realpath(sessionRoot(meta));
    const old = new Set((await folders.results(root, editorOwner(meta))).old.map(({ path }) => path));
    if (!Array.isArray(remove) || remove.some((path) => !old.has(path))) throw new InputError("只能清理旧的结果文件");
    if (!await folders.settled(root, remove, editorOwner(meta), () => trashFiles(root, remove))) throw new Conflict("只能清理旧的结果文件");
    for (const path of remove) runner.userEdited(join(root, path));
    if (meta.cwd) await forgetOlder(await versionStore(meta.cwd, store.root));
    return c.json(await folders.results(root, editorOwner(meta)));
  });
  app.post("/api/sessions/:id/trash", async (c) => {
    const { path, cwd } = await c.req.json<{ path?: string; cwd?: string }>();
    checkCodeFolder(c.var.session, cwd);
    const { root, inside } = await place(c.var.session, path);
    await trashFiles(root, [inside]);
    if (system.turnReview) runner.userEdited(join(await realpath(root), inside));
    return c.json({ ok: true });
  });
  // Taking a turn's changes back, or bringing them forward again. Without `choice`: only what it would touch.
  app.post("/api/sessions/:id/undo", async (c) => {
    const { message, redo, choice, review } = await c.req.json<{ message?: string; redo?: boolean; choice?: "all" | "untouched"; review?: true | string }>();
    const meta = c.var.session;
    const changes = (await store.messages(meta.id, true)).find(({ id }) => id === message)?.changes;
    if (!message || !changes || !meta.cwd) return c.json({ error: "找不到这一轮的改动记录" }, 404);
    const folder = await realpath(meta.cwd);
    const requireIdle = (path: string) => {
      if (runner.sessionsIn(path).length) throw new Conflict("这个文件夹里还有回合在运行，请先等它结束或停止");
    };
    requireIdle(folder);
    const undone = (await folders.undone(folder))[message];
    if (Boolean(undone) !== Boolean(redo)) throw new Conflict(redo ? "这一轮没有撤回过" : "这一轮已经撤回");
    const versions = changes.outside ? await folderStore(meta.cwd, store.root) : { root: (await repositoryRoot(meta.cwd))! };
    if (system.turnReview && !versions.root) throw new VersionsGone("找不到这一轮的改动记录");
    const [from, to] = undone ? [undone.to, undone.from] : [changes.after, changes.before];
    const { now, paths, later, blocked, uncertain } = await plan(versions, from, to, changes, folder, undone?.paths);
    const version = system.turnReview && review && createHash("sha256")
      .update(JSON.stringify([system.key(folder), from, to, now, paths, later, blocked, uncertain])).digest("hex");
    if (version && choice && review !== version) throw new Conflict("文件在确认后发生变化，请重新查看改动");
    const protectedFiles = new Set([...later, ...uncertain]);
    const chosen = choice === "all" ? paths : paths.filter((path) => !protectedFiles.has(path));
    if (system.turnReview && choice === "all") for (const path of uncertain) requireIdle(join(versions.root, path));
    if (!choice || (system.turnReview && !chosen.length)) {
      return c.json({ paths: choice ? [] : paths, later, ...(blocked.length && { blocked }), ...(uncertain.length && { uncertain }), ...(version && { version }) });
    }
    const texts = await Promise.all(chosen.map(async (path) => ({ path: toPosix(relative(folder, join(versions.root, path))), before: await currentText(versions, path), after: await textIn(versions, to, path) })));
    const next = await switchTo(versions, to, chosen, now);
    await keep(versions, message, now, next);
    await folders.setUndone(folder, message, redo ? undefined : { from: now, to: next, ...(system.turnReview && { paths: chosen }) });
    for (const { path, before, after } of texts) if (after !== undefined && !path.startsWith("..") && codeFile.test(path)) await folders.edited(folder, path, before, after, true, editorOwner(meta));
    return c.json({ paths: chosen, later: [] });
  });
  app.post("/api/sessions/:id/open", async (c) => {
    const { path, reveal, app } = await c.req.json<{ path?: string; reveal?: boolean; app?: string }>();
    if (path !== undefined && (typeof path !== "string" || !path)) throw new InputError("无效的文件路径");
    const { root, inside } = path ? await place(c.var.session, path) : { root: sessionRoot(c.var.session), inside: undefined };
    if (inside && app !== undefined) {
      const file = await resolveWithin(root, inside);
      if (!(await programs(file)).some((program) => program.path === app)) throw new InputError("这个软件打不开这个文件");
      await system.openWith(app, file);
      return c.json({ ok: true });
    }
    await openWorkspaceItem(root, inside, reveal === true);
    return c.json({ ok: true });
  });
  app.patch("/api/sessions/:id", async (c) => {
    const meta = c.var.session;
    const beforeEdit = system.turnReview ? { ...meta } : undefined;
    if (runner.isRunning(meta.id)) throw new Conflict("请先停止当前轮次");
    const { title, cwd, runtimeId, roleId, option, pin, sharedParent, pinned, specs, requirements } = await c.req.json<{
      title?: string; cwd?: string; runtimeId?: string; roleId?: string; option?: { id: string; value: string | boolean }; pin?: string; sharedParent?: boolean;
      pinned?: boolean; specs?: string[]; requirements?: string;
    }>();
    if (requirements !== undefined && system.turnReview) {
      if (meta.kind === "side" || meta.worker || typeof requirements !== "string" || requirements.length > 2000) {
        throw new InputError("当前要求仅限主会话，最多 2000 个字符");
      }
      meta.requirements = requirements.trim();
    }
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
    const original = beforeEdit ?? { ...meta };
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
      if (!config || !validChoice(config, option.id, option.value, meta.kind === "side", meta.configChoices[meta.runtimeId]?.model)) throw new InputError("当前 Runtime 不支持该选项");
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
      if (meta.fileArea && meta.parentId) throw new Conflict("请在主会话中移动文件夹");
      if (sides.some(s => runner.isRunning(s.id) || s.inFlight)) throw new Conflict("请先停止正在运行的侧栏会话");
      checkFolderChange([original, ...sides]);
      if (meta.cwd) await checkAreaUse([original]);
      if (!meta.fileArea) await copySessionFiles(store, [original, ...sides], meta.cwd);
      await relocate(store, [original, ...sides], [meta, ...sides.map(side => ({ ...side, cwd: meta.cwd }))]);
    } else await store.save(meta);
    // A main session switched to read-only takes write rights back from its running workers at once.
    if (option || runtimeId !== undefined) await delegations.parentChanged(meta.id);
    return c.json(meta);
  });
  function validChoice(config: RuntimeConfig, id: string, value: string | boolean, side = false, model?: string | boolean) {
    const status = runtimeStatus(config);
    const options = side && status.sideOptions.length ? status.sideOptions : status.options;
    const item = (id === "effort" && modelEffort(options, model)) || options.find(item => item.id === id);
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
  app.post("/api/sessions/:id/interruption", async c => {
    const { key, send } = await c.req.json<{ key: string; send: boolean }>();
    if (typeof key !== "string" || typeof send !== "boolean") throw new InputError("无效的修改请求");
    runner.decideInterruption(c.var.session.id, key, send);
    return c.json({ ok: true });
  });
  app.post("/api/sessions/:id/turns", async (c) => {
    const { text, attachments = [], freshNative, specs, view, interrupt } = await c.req.json<{ interrupt?: { startedAt: number; key: string }; text?: string; attachments?: Attachment[]; freshNative?: boolean; specs?: string[]; view?: unknown }>();
    if (specs !== undefined && !validSpecs(specs)) throw new InputError("无效规范");
    if (!Array.isArray(attachments) || typeof text !== "string" || (!text.trim() && !attachments.length)) throw new InputError("请输入消息或添加附件");
    const checked = await checkedAttachments(c.var.session, attachments);
    settings = await store.settings();
    const config = settings.runtimes.find((runtime) => runtime.id === c.var.session.runtimeId);
    if (!config) return c.json({ error: "当前 Runtime 不可用" }, 503);
    const update = { freshNative: freshNative === true, ...(specs?.length && { specs }), view: await sharedView(c.var.session, view) };
    if (interrupt) {
      if (!Number.isSafeInteger(interrupt.startedAt) || typeof interrupt.key !== "string") throw new InputError("无效的修改请求");
      return c.json(await runner.interrupt(c.var.session, interrupt.startedAt, interrupt.key, text, config, checked, update), 202);
    }
    return c.json(await runner.start(c.var.session, text, config, checked, update), 202);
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
    return c.json(await runner.start(meta, text ?? user.content, config, files, { supersede, reuse: retry ? user : undefined, options, specs: specs ?? user.specs, edits: user.edits, view: await sharedView(meta, view) }), 202);
  });
  app.post("/api/sessions/:id/stop", async (c) => { await runner.stop(c.var.session.id); return c.json({ ok: true }); });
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
  app.get("/dev/render", serveStatic({ path: join(assetRoot, "index.html") }));
  app.get("/dev/typography", serveStatic({ path: join(assetRoot, "index.html") }));
  // A new Antigravity version can bring new models (Gemini Helium came with agy 1.6): read its model list once per
  // version, in the background, so that the pickers offer them before the first turn.
  if (!opts.factory) for (const { config, refreshModels: refresh } of agents) {
    if (refresh) void refreshModels(store, config.id).then((changed) => { if (changed) runner.announce("", { type: "models", runtimeId: config.id }); }).catch(() => undefined);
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
    // A recorded outcome supersedes the earlier runtime events, including a successful response that failed to save.
    if (event.type === "turn_ended" && event.ended) {
      const { status } = event.ended;
      if (status === "complete" || status === "failed") results.set(id, status);
      else results.delete(id);
    } else if (!system.turnReview) {
      if (event.type === "done" && event.stopReason !== "cancelled" && !results.has(id)) results.set(id, "complete");
      if (event.type === "error" && runner.isRunning(id) && !runner.isForceStopping(id)) results.set(id, "failed");
    }
    const state = event.type === "turn_started" ? (results.delete(id), "start")
      : event.type === "permission" && runner.snapshot(id)?.permissions.length === 1 ? "permission"
      : event.type === "permission_resolved" && !runner.snapshot(id)?.permissions.length ? "clear"
      : event.type === "turn_ended" ? results.get(id) ?? "clear" : undefined;
    if (event.type === "turn_ended") results.delete(id);
    if (!state) return;
    // Keep each session's notices in order while titles are read.
    queue = queue.then(async () => {
      const needsLabel = state === "permission" || state === "complete" || state === "failed";
      const title = needsLabel ? label(id) : Promise.resolve("");
      send(id, state, await (system.turnReview ? title.catch(() => "会话") : title));
    });
    if (system.turnReview) queue = queue.catch(() => console.error("未能发送桌面通知"));
  });
}

if (process.argv[1] && system.key(fileURLToPath(import.meta.url)) === system.key(process.argv[1])) {
  const port = Number(process.env.RYMOUX_SERVER_PORT || 4317);
  const token = randomBytes(32).toString("hex");
  const root = process.env.RYMOUX_DATA_DIR || system.dataFolder();
  // The desktop app may have made the folder already, for its own web view.
  const firstRun = !existsSync(join(root, "settings.json"));
  const store = new Store(root);
  // The desktop app discards stderr, so what the server reports there also goes to the error log.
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
  process.on("rymoux:deepseek-key-updated", (key: string | null) => {
    setDesktopDeepSeekKey(key);
    runner.clearFailure("deepseek");
  });
  const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, () => {
    console.log(`rymoux http://127.0.0.1:${port}/?token=${token}`);
  });
  process.on("exit", () => runner.close());
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => {
    runner.close();
    server.close(async () => {
      if (system.turnReview) await runner.settle().catch(error => console.error("未能保存本轮回复：" + errorMessage(error)));
      process.exit(0);
    });
    if ("closeAllConnections" in server) server.closeAllConnections();
  });
}
