import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { homedir } from "node:os";
import { join } from "node:path";
import type { InitializeParams } from "./codex-types/InitializeParams.js";
import type { AgentMessageDeltaNotification } from "./codex-types/v2/AgentMessageDeltaNotification.js";
import type { CommandExecutionRequestApprovalParams } from "./codex-types/v2/CommandExecutionRequestApprovalParams.js";
import type { FileChangeRequestApprovalParams } from "./codex-types/v2/FileChangeRequestApprovalParams.js";
import type { GetAccountParams } from "./codex-types/v2/GetAccountParams.js";
import type { GetAccountResponse } from "./codex-types/v2/GetAccountResponse.js";
import type { ItemCompletedNotification } from "./codex-types/v2/ItemCompletedNotification.js";
import type { ItemStartedNotification } from "./codex-types/v2/ItemStartedNotification.js";
import type { Model } from "./codex-types/v2/Model.js";
import type { ModelListParams } from "./codex-types/v2/ModelListParams.js";
import type { ModelListResponse } from "./codex-types/v2/ModelListResponse.js";
import type { ThreadResumeParams } from "./codex-types/v2/ThreadResumeParams.js";
import type { ThreadResumeResponse } from "./codex-types/v2/ThreadResumeResponse.js";
import type { ThreadSetNameParams } from "./codex-types/v2/ThreadSetNameParams.js";
import type { ThreadSetNameResponse } from "./codex-types/v2/ThreadSetNameResponse.js";
import type { ThreadStartParams } from "./codex-types/v2/ThreadStartParams.js";
import type { ThreadStartResponse } from "./codex-types/v2/ThreadStartResponse.js";
import type { TurnCompletedNotification } from "./codex-types/v2/TurnCompletedNotification.js";
import type { ThreadTokenUsageUpdatedNotification } from "./codex-types/v2/ThreadTokenUsageUpdatedNotification.js";
import type { TokenUsageBreakdown } from "./codex-types/v2/TokenUsageBreakdown.js";
import type { TurnInterruptParams } from "./codex-types/v2/TurnInterruptParams.js";
import type { TurnStartParams } from "./codex-types/v2/TurnStartParams.js";
import type { TurnStartResponse } from "./codex-types/v2/TurnStartResponse.js";
import type { UserInput } from "./codex-types/v2/UserInput.js";
import type { AgentHost, Binding, ConfigOption, RunEvent, Runtime, RuntimeConfig, TurnInput } from "./types.js";
import { agentEnv, appServerClient, appServerConnection } from "./acp.js";
import { accessibleFile } from "./files.js";
import { readJson } from "./store.js";
import { system } from "../system/index.js";

const parse = <T>(value: unknown) => value as T;
const decisions = [
  { optionId: "accept", name: "允许一次", kind: "allow_once" },
  { optionId: "decline", name: "拒绝一次", kind: "reject_once" },
];
type Decision = "accept" | "decline" | "cancel";
type Active = { threadId: string; turnId?: string; interrupted: boolean; resolve: (turn: TurnCompletedNotification) => void; usageBase?: TokenUsageBreakdown };
const modes = [{ value: "read-only", name: "只读" }, { value: "untrusted", name: "手动" }, { value: "workspace-write", name: "工作区写入" }];

// The desktop CLI can learn about new models before Rymoux has opened its first thread.
// Use only its public picker entries for the cold menu. A live model/list takes precedence.
export async function coldCodexOptions(saved: ConfigOption[], home = process.env.CODEX_HOME || join(homedir(), ".codex")): Promise<ConfigOption[]> {
  type Catalog = { models: { slug: string; display_name: string; visibility: string; default_reasoning_level?: string; supported_reasoning_levels?: { effort: string }[] }[] };
  const catalog = await readJson<Catalog>(join(home, "models_cache.json")).catch(() => undefined);
  if (!Array.isArray(catalog?.models)) return saved;
  const options = catalog.models.filter((item) => item.visibility === "list")
    .map(({ slug, display_name, default_reasoning_level, supported_reasoning_levels }) => ({
      value: slug, name: display_name, ...reasoning(supported_reasoning_levels?.map(item => item.effort), default_reasoning_level),
    }));
  if (!options.length) return saved;
  const prior = saved.find((item) => item.category === "model");
  if (!prior) {
    const first = options[0];
    return [{ id: "model", category: "model", name: "模型", type: "select", currentValue: first.reasoning ? first.value : "", options },
      ...first.reasoning ? [first.reasoning, { id: "mode", category: "mode", name: "模式", type: "select" as const, currentValue: "read-only", options: modes }] : [], ...saved];
  }
  const added = options.filter(({ value }) => !prior.options?.some((item) => item.value === value));
  const existing = prior.options?.map(item => {
    const levels = options.find(next => next.value === item.value)?.reasoning;
    return levels ? { ...item, reasoning: levels } : item;
  }) ?? [];
  return saved.map((item) => item === prior ? { ...item, options: [...added, ...existing] } : item);
}

function reasoning(values?: string[], preferred?: string): { reasoning?: ConfigOption } {
  if (!system.perModelEffort || !values?.length) return {};
  return { reasoning: { id: "effort", category: "thought_level", name: "推理强度", type: "select",
    currentValue: preferred && values.includes(preferred) ? preferred : values[0], options: values.map(value => ({ value, name: value })) } };
}

export function modelOptions(models: Model[], model?: string, effort?: string, mode = "read-only"): ConfigOption[] {
  const available = models.filter((item) => !item.hidden);
  const selected = available.find((item) => item.model === model) ?? available.find((item) => item.isDefault) ?? available[0];
  const levels = selected?.supportedReasoningEfforts.map((level) => ({
    value: level.reasoningEffort, name: level.reasoningEffort, description: level.description,
  })) ?? [];
  return [
    { id: "model", category: "model", name: "模型", type: "select", currentValue: selected?.model ?? "",
      options: available.map((item) => ({ value: item.model, name: item.displayName, description: item.description,
        ...reasoning(item.supportedReasoningEfforts.map(level => level.reasoningEffort), item.defaultReasoningEffort) })) },
    { id: "effort", category: "thought_level", name: "推理强度", type: "select",
      currentValue: levels.some((level) => level.value === effort) ? effort! : selected?.defaultReasoningEffort ?? "", options: levels },
    { id: "mode", category: "mode", name: "模式", type: "select", currentValue: mode, options: modes },
  ];
}

/** Rymoux's MCP servers as `-c` overrides for this app-server process (never written to ~/.codex). Codex waits 60 s for
 * a tool call by default; a delegation may take longer. Codex asks before each MCP call through an elicitation that
 * Rymoux does not show; delegate is Rymoux's own read-only tool, so its calls are approved. */
export function codexMcpArgs(host?: AgentHost, timeoutSeconds = 300) {
  // Codex's own web search, not the sandbox's network, is how a worker goes online.
  const web = host?.webSearch === undefined ? [] : ["-c", "web_search=" + JSON.stringify(host.webSearch ? "live" : "disabled")];
  return [...web, ...(host?.mcpServers ?? []).flatMap(({ name, command, args, env }) => {
    const key = "mcp_servers." + name;
    const table = "{" + Object.entries(env).map(([item, value]) => item + "=" + JSON.stringify(value)).join(",") + "}";
    return ["-c", key + ".command=" + JSON.stringify(command), "-c", key + ".args=" + JSON.stringify(args),
      "-c", key + ".env=" + table, "-c", key + ".tool_timeout_sec=" + timeoutSeconds, "-c", key + '.default_tools_approval_mode="approve"'];
  })];
}

export class CodexRuntime implements Runtime {
  private child?: ChildProcessWithoutNullStreams;
  private ended?: ChildProcessWithoutNullStreams;
  private closed?: ChildProcessWithoutNullStreams;
  private peer?: ReturnType<typeof appServerConnection>;
  private models: Model[] = [];
  private voice = false;
  private selected = new Map<string, { model?: string; effort?: string; mode?: string }>();
  private pending = new Map<string, (decision: Decision) => void>();
  private commentary = new Map<string, string>();
  private itemPaths = new Map<string, string[]>();
  private sequence = 0;
  private active?: Active;
  options: ConfigOption[] = [];
  folder?: string;
  exited?: Promise<unknown>;

  constructor(private config: RuntimeConfig, private emit: (event: RunEvent) => void, private log?: (packet: unknown) => void, private host?: AgentHost) {}

  get alive() {
    return this.child?.pid !== undefined && this.child.exitCode === null && this.child.signalCode === null && this.child !== this.ended && this.child !== this.closed;
  }

  private async connect(cwd: string) {
    if (this.alive && this.peer) return this.peer;
    const { file, args } = system.launch(this.config.command!, [...this.config.args ?? [], ...codexMcpArgs(this.host),
      ...this.voice ? ["-c", "mcp_servers={}", "-c", "agents.enabled=false", "-c", 'web_search="disabled"',
        ...["apps", "plugins", "hooks", "memories", "shell_tool", "unified_exec", "multi_agent", "multi_agent_v2"].flatMap(flag => ["--disable", flag])] : []]);
    const child = spawn(file, args, {
      cwd, env: agentEnv(this.host), shell: false, stdio: ["pipe", "pipe", "pipe"],
    });
    this.child = child;
    this.folder = cwd;
    this.exited = new Promise((resolve) => { child.once("exit", resolve); child.once("error", resolve); });
    child.stderr.resume();
    await once(child, "spawn");
    const client = appServerClient()
      .onNotification("item/agentMessage/delta", parse<AgentMessageDeltaNotification>, ({ params }) => {
        if (!this.matches(params)) return;
        const note = this.commentary.get(params.itemId);
        if (note === undefined) this.emit({ type: "text", text: params.delta });
        else this.commentary.set(params.itemId, note + params.delta);
      })
      .onNotification("item/started", parse<ItemStartedNotification>, ({ params }) => this.tool(params, "in_progress"))
      .onNotification("item/completed", parse<ItemCompletedNotification>, ({ params }) => this.tool(params, "completed"))
      .onNotification("thread/tokenUsage/updated", parse<ThreadTokenUsageUpdatedNotification>, ({ params }) => {
        if (!this.matches(params)) return;
        // The thread total minus what it was before this turn's first model call; cached input is part of input.
        const { total, last } = params.tokenUsage;
        const base = this.active!.usageBase ??= {
          totalTokens: total.totalTokens - last.totalTokens, inputTokens: total.inputTokens - last.inputTokens,
          cachedInputTokens: total.cachedInputTokens - last.cachedInputTokens, cacheWriteInputTokens: total.cacheWriteInputTokens - last.cacheWriteInputTokens,
          outputTokens: total.outputTokens - last.outputTokens, reasoningOutputTokens: total.reasoningOutputTokens - last.reasoningOutputTokens,
        };
        this.emit({ type: "usage", usage: {
          input: total.inputTokens - base.inputTokens, cached: total.cachedInputTokens - base.cachedInputTokens,
          output: total.outputTokens - base.outputTokens, cacheWrite: total.cacheWriteInputTokens - base.cacheWriteInputTokens,
        } });
      })
      .onNotification("turn/completed", parse<TurnCompletedNotification>, ({ params }) => {
        if (this.matches({ threadId: params.threadId, turnId: params.turn.id })) this.active!.resolve(params);
      })
      .onRequest("item/commandExecution/requestApproval", parse<CommandExecutionRequestApprovalParams>,
        async ({ params }) => ({ decision: await this.permission(params, params.command ?? "运行命令",
          { kind: "execute", command: params.command ?? undefined }) }))
      .onRequest("item/fileChange/requestApproval", parse<FileChangeRequestApprovalParams>,
        async ({ params }) => ({ decision: await this.permission(params, "修改文件", { kind: "edit", paths: this.itemPaths.get(params.itemId) }) }));
    const peer = appServerConnection(client, child, this.log);
    this.peer = peer;
    void peer.closed.then(() => { this.closed = child; });
    child.once("close", () => {
      for (const id of this.pending.keys()) this.respond(id, null);
      peer.close(new Error("Codex app-server 进程退出"));
    });
    try {
      await peer.agent.request<unknown, InitializeParams>("initialize", {
        clientInfo: { name: "rymoux", title: "rymoux", version: "0.1.0" },
        capabilities: { experimentalApi: false, requestAttestation: false, explicitGatewayOauth: true },
      });
      await peer.agent.notify("initialized");
      const { account } = await peer.agent.request<GetAccountResponse, GetAccountParams>("account/read", { refreshToken: false });
      if (account?.type !== "chatgpt") throw new Error("Codex Authentication required，请用 ChatGPT 账号登录 Codex CLI");
      let cursor: string | null = null;
      const models: Model[] = [];
      do {
        const page: ModelListResponse = await peer.agent.request<ModelListResponse, ModelListParams>("model/list", { cursor, includeHidden: this.voice });
        models.push(...page.data);
        cursor = page.nextCursor;
      } while (cursor);
      this.models = models;
      return peer;
    } catch (error) {
      this.kill();
      throw error;
    }
  }

  private matches(params: { threadId: string; turnId: string }) {
    return this.active?.threadId === params.threadId && (!this.active.turnId || this.active.turnId === params.turnId);
  }

  private tool(params: ItemStartedNotification | ItemCompletedNotification, status: string) {
    if (!this.matches(params)) return;
    const item = params.item;
    if (item.type === "agentMessage" && system.separateCommentary) {
      if (status === "in_progress" && item.phase === "commentary") this.commentary.set(item.id, "");
      if (status === "completed" && this.commentary.has(item.id)) {
        const title = item.text || this.commentary.get(item.id);
        if (title) this.emit({ type: "tool", id: item.id, title, status });
        this.commentary.delete(item.id);
      }
      return;
    }
    if (system.turnReview && (item.type === "sleep" || item.type === "imageView" || item.type === "webSearch" ||
      item.type === "imageGeneration" || item.type === "dynamicToolCall" || item.type === "collabAgentToolCall")) {
      this.emit({ type: "tool", id: item.id, status, title: item.type === "dynamicToolCall" ? item.tool : "工具" });
      return;
    }
    if (item.type === "fileChange") this.itemPaths.set(item.id, item.changes.map(({ path }) => path));
    if (item.type === "mcpToolCall") {
      this.emit({ type: "tool", id: item.id, title: item.server + ": " + item.tool, status: item.status === "failed" ? "failed" : status });
      return;
    }
    if (item.type === "commandExecution" || item.type === "fileChange") {
      // Codex reads files through shell commands; its parsed actions say which. `cat` reads a whole file.
      const reads = item.type === "commandExecution" ? item.commandActions.filter((action) => action.type === "read") : [];
      this.emit({ type: "tool", id: item.id, title: item.type === "commandExecution" ? item.command : "修改文件", status: item.status ?? status,
        paths: item.type === "fileChange" ? item.changes.map(({ path }) => path) : reads.length ? reads.map(({ path }) => String(path)) : undefined,
        ...(item.type === "fileChange" ? { kind: "edit" } : { command: item.command, ...(system.turnReview && item.exitCode != null && { exitCode: item.exitCode }) }),
        ...(reads.length && { kind: "read", partial: !reads.every(({ command }) => /^\s*cat\s/.test(command)) }) });
    }
  }

  private permission(params: { threadId: string; turnId: string }, title: string, detail: { kind?: string; paths?: string[]; command?: string } = {}): Promise<Decision> {
    if (this.voice || !this.matches(params) || this.active?.interrupted) return Promise.resolve("cancel");
    const requestId = "codex-" + ++this.sequence;
    return new Promise((resolve) => {
      this.pending.set(requestId, resolve);
      this.emit({ type: "permission", permission: { requestId, title, input: params, options: decisions, ...detail } });
    });
  }

  async startVoice(cwd: string, instructions: string) {
    this.voice = true;
    const peer = await this.connect(cwd);
    const model = this.models.find(m => m.inputModalities.includes("audio"));
    if (!model) throw new Error("Codex 未提供支持音频输入的模型");
    const { thread } = await peer.agent.request<ThreadStartResponse, ThreadStartParams>("thread/start", {
      cwd, model: model.model, ephemeral: true, sandbox: "read-only", approvalPolicy: "never",
      baseInstructions: instructions, developerInstructions: instructions,
      config: { project_doc_max_bytes: 0, web_search: "disabled", mcp_servers: {}, agents: { enabled: false } },
    });
    this.selected.set(thread.id, { model: model.model, effort: model.supportedReasoningEfforts[0]?.reasoningEffort });
    return thread.id;
  }

  async start(cwd: string) {
    const peer = await this.connect(cwd);
    const answer = await peer.agent.request<ThreadStartResponse, ThreadStartParams>("thread/start", {
      cwd, sandbox: "read-only", approvalPolicy: "on-request", approvalsReviewer: "user",
    });
    this.selected.set(answer.thread.id, { model: answer.model });
    this.options = modelOptions(this.models, answer.model);
    return answer.thread.id;
  }

  async restore(binding: Binding) {
    const peer = await this.connect(binding.cwd);
    const answer = await peer.agent.request<ThreadResumeResponse, ThreadResumeParams>("thread/resume", {
      threadId: binding.nativeSessionId, cwd: binding.cwd, excludeTurns: true, sandbox: "read-only",
      approvalPolicy: "on-request", approvalsReviewer: "user",
    }).catch(() => undefined);
    if (!answer) return false;
    this.selected.set(binding.nativeSessionId, { model: answer.model });
    this.options = modelOptions(this.models, answer.model);
    return true;
  }

  async setTitle(threadId: string, name: string) {
    await this.peer!.agent.request<ThreadSetNameResponse, ThreadSetNameParams>("thread/name/set", { threadId, name });
  }

  async setOption(id: string, key: string, value: string | boolean) {
    if (typeof value !== "string") throw new Error("无效的 Codex 选项");
    const current = this.selected.get(id) ?? {};
    const options = modelOptions(this.models, current.model, current.effort, current.mode);
    if (!options.find((option) => option.id === key)?.options?.some((option) => option.value === value)) {
      throw new Error("Codex 当前模型或配置不支持该选项");
    }
    const next = { ...current, [key]: value };
    this.selected.set(id, next);
    this.options = modelOptions(this.models, next.model, next.effort, next.mode);
    return this.options;
  }

  async prompt(id: string, input: TurnInput, audio?: string) {
    const peer = this.peer!;
    const choice = this.selected.get(id) ?? {};
    const model = this.models.find((item) => item.model === choice.model) ?? this.models.find((item) => item.isDefault);
    const level = model?.supportedReasoningEfforts.find((entry) => entry.reasoningEffort === choice.effort);
    const workspaceWrite = choice.mode === "workspace-write" || choice.mode === "untrusted";
    const blocks: UserInput[] = [{ type: "text", text: input.text, text_elements: [] }];
    if (this.voice && audio) blocks.push({ type: "audio", url: audio });
    if (model?.inputModalities.includes("image")) {
      for (const attachment of input.attachments.filter(({ kind }) => kind === "image")) {
        const file = await accessibleFile(input.cwd, attachment.path);
        blocks.push({ type: "localImage", path: file.absolute });
      }
    }
    const pendingTurn = new Promise<TurnCompletedNotification>((resolve) => {
      this.active = { threadId: id, interrupted: false, resolve };
    });
    try {
      const { turn } = await peer.agent.request<TurnStartResponse, TurnStartParams>("turn/start", {
        threadId: id, input: blocks,
        model: model?.model, effort: level?.reasoningEffort,
        approvalPolicy: this.voice ? "never" : choice.mode === "untrusted" ? "untrusted" : "on-request", approvalsReviewer: "user",
        sandboxPolicy: workspaceWrite
          ? { type: "workspaceWrite", writableRoots: [input.cwd, ...this.host?.writableRoots ?? []], networkAccess: false, excludeSlashTmp: true, excludeTmpdirEnvVar: true }
          : { type: "readOnly", networkAccess: false },
      });
      this.active!.turnId = turn.id;
      if (this.active!.interrupted && turn.status === "inProgress") await this.cancel(id);
      const completed = turn.status === "inProgress"
        ? (await Promise.race([
          pendingTurn,
          peer.closed.then(() => { throw new Error("Codex app-server 在回复期间退出"); }),
        ])).turn
        : turn;
      if (completed.status === "failed") throw new Error(completed.error?.message ?? "Codex 回复失败");
      return completed.status === "interrupted" ? "cancelled" : "end_turn";
    } finally { this.active = undefined; this.commentary.clear(); this.itemPaths.clear(); }
  }

  async cancel(id: string) {
    if (this.active?.threadId !== id) return;
    this.active.interrupted = true;
    for (const request of this.pending.keys()) this.respond(request, null);
    const turnId = this.active.turnId;
    if (turnId) await this.peer?.agent.request<unknown, TurnInterruptParams>("turn/interrupt", { threadId: id, turnId });
  }

  respond(id: string, option: string | null) {
    const resolve = this.pending.get(id);
    this.pending.delete(id);
    resolve?.(option === "accept" || option === "decline" ? option : "cancel");
  }

  kill() {
    for (const id of this.pending.keys()) this.respond(id, null);
    if (this.child && this.child !== this.ended) system.end(this.ended = this.child);
  }
}
