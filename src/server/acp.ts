import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { Readable, Writable } from "node:stream";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { client, ClientSideConnection, ndJsonStream, PROTOCOL_VERSION } from "@agentclientprotocol/sdk";
import type { AnyMessage, ClientApp, ContentBlock, RequestPermissionResponse, SessionConfigOption, SessionUpdate } from "@agentclientprotocol/sdk";
import type { AgentHost, Binding, ConfigOption, RunEvent, Runtime, RuntimeConfig, TurnInput } from "./types.js";
import { accessibleFile } from "./files.js";
import { system } from "../system/index.js";

export function appServerConnection(peer: ClientApp, child: ChildProcessWithoutNullStreams, log?: (packet: unknown) => void) {
  const stream = ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout) as unknown as ReadableStream<Uint8Array>);
  const writer = stream.writable.getWriter();
  return peer.connect({
    readable: stream.readable.pipeThrough(new TransformStream<AnyMessage, AnyMessage>({
      transform(packet, controller) {
        log?.(packet);
        // The app-server stdio envelope omits jsonrpc. The SDK owns framing and dispatch.
        controller.enqueue({ ...packet, jsonrpc: "2.0" });
      },
    })),
    writable: new WritableStream<AnyMessage>({
      write(packet) {
        const { jsonrpc: _version, ...wire } = packet;
        log?.(wire);
        return writer.write(wire as AnyMessage);
      },
      close: () => writer.close(),
      abort: (reason) => writer.abort(reason),
    }),
  });
}

export const appServerClient = client;

/** The environment of an agent process: never the user's provider keys; only what Rymoux gives this process on
 * purpose (`host.env`, e.g. the DeepSeek key from the Keychain for dsh). */
export function agentEnv(host?: AgentHost) {
  const env = system.environment();
  for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "OPENAI_API_KEY",
    "CODEX_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "DEEPSEEK_API_KEY"]) delete env[name];
  return { ...env, ...host?.env };
}

/** The MCP server and tool behind a tool call: Claude Code names it mcp__server__tool; Antigravity's
 * call_mcp_tool carries ServerName and ToolName. */
export function mcpTool(name: unknown, input: unknown) {
  const raw = (input ?? {}) as { ServerName?: unknown; ToolName?: unknown };
  if (typeof raw.ServerName === "string" && typeof raw.ToolName === "string") return { server: raw.ServerName, tool: raw.ToolName };
  const match = typeof name === "string" ? /^mcp__(.+?)__(.+)$/.exec(name) : null;
  return match ? { server: match[1], tool: match[2] } : undefined;
}

// A read with a line window (offset/limit, start/end, a range) is partial; one without reads the whole file.
const ranged = /^(?:offset|limit|start|end|range|lines?|view_?range|start_?line|end_?line|line_?(?:start|end|range))$/i;
function partialRead(input: unknown) {
  return typeof input === "object" && input !== null && Object.entries(input).some(([key, value]) => ranged.test(key) && value != null);
}
// dsh reports its file tools as kind "other" with the path only in the input (seen with 0.3.0-rc.2).
const pathKeys = ["file_path", "filePath", "path", "absolute_path", "notebook_path"];
function inputPaths(input: unknown) {
  if (typeof input !== "object" || input === null) return undefined;
  const paths = pathKeys.map((key) => (input as Record<string, unknown>)[key]).filter((value): value is string => typeof value === "string" && value !== "");
  return paths.length ? paths : undefined;
}

export function normalizeOptions(options: SessionConfigOption[]): ConfigOption[] {
  return options.map((option) => ({
    id: option.id, name: option.name, type: option.type, currentValue: option.currentValue, category: option.category,
    options: option.type === "select" ? option.options.flatMap((item) => "options" in item ? item.options : [item]) : undefined,
  }));
}

export function mapUpdate(update: SessionUpdate): RunEvent | undefined {
  switch (update.sessionUpdate) {
    case "agent_message_chunk":
      if (update.content.type === "text") return { type: "text", text: update.content.text };
      break;
    case "agent_thought_chunk":
      if (update.content.type === "text") return { type: "thought", text: update.content.text };
      break;
    case "tool_call":
    case "tool_call_update": {
      const kind = update.kind === "other" && /^(?:read|read_file|view_file)$/i.test(update.title ?? "") ? "read" : update.kind ?? undefined;
      return { type: "tool", id: update.toolCallId, title: update.title ?? undefined, status: update.status ?? undefined,
        paths: update.locations?.map(({ path }) => path) ?? inputPaths(update.rawInput), kind,
        ...(kind === "execute" && typeof (update.rawInput as { command?: unknown } | undefined)?.command === "string" && { command: (update.rawInput as { command: string }).command }),
        ...(kind === "read" && update.rawInput != null && { partial: partialRead(update.rawInput) }) };
    }
    case "config_option_update":
      return { type: "config", options: normalizeOptions(update.configOptions) };
    case "usage_update":
      return { type: "context", used: update.used, size: update.size, ...(update.cost && { cost: { amount: update.cost.amount, currency: update.cost.currency } }) };
  }
}

export class AcpRuntime implements Runtime {
  private child?: ChildProcessWithoutNullStreams;
  /** The process this runtime has put an end to. */
  private ended?: ChildProcessWithoutNullStreams;
  /** The process whose connection has closed: it is ending, though its exit may be reported later. */
  private closed?: ChildProcessWithoutNullStreams;
  private connection?: ClientSideConnection;
  private sequence = 0;
  private permissions = new Map<string, (reply: RequestPermissionResponse) => void>();
  private activeSession?: string;
  private restoring = false;
  // Claude Code names a tool only in its tool_call updates; its permission request comes after, with the same id.
  private toolNames = new Map<string, string>();
  private calls = new Map<string, { title?: string; kind?: string; rawInput?: unknown; locations?: { path: string }[] }>();
  private capabilities?: Awaited<ReturnType<ClientSideConnection["initialize"]>>["agentCapabilities"];
  options: ConfigOption[] = [];
  folder?: string;
  exited?: Promise<unknown>;

  constructor(
    private config: RuntimeConfig,
    private emit: (event: RunEvent) => void,
    private log?: (packet: unknown) => void,
    private host?: AgentHost,
  ) {}

  /** Session parameters that attach Rymoux's tools. Identical for every session of this process, so the agent's tool
   * list never changes after a session starts. */
  private attachments() {
    const mcpServers = (this.host?.mcpServers ?? []).map(({ name, command, args, env }) =>
      ({ name, command, args, env: Object.entries(env).map(([key, value]) => ({ name: key, value })) }));
    const settings = this.host?.claudeSettings;
    return { mcpServers, ...(settings && { _meta: { claudeCode: { options: { settings } } } }) };
  }

  get alive() {
    return this.child?.pid !== undefined && this.child.exitCode === null && this.child.signalCode === null && this.child !== this.ended && this.child !== this.closed;
  }

  private async connect(cwd: string) {
    if (this.alive && this.connection) return this.connection;
    const { file, args } = system.launch(this.config.command!, this.config.args ?? []);
    const child = spawn(file, args, {
      cwd, env: agentEnv(this.host), shell: false, stdio: ["pipe", "pipe", "pipe"],
    });
    this.child = child;
    this.folder = cwd;
    this.exited = new Promise((resolve) => { child.once("exit", resolve); child.once("error", resolve); });
    child.stderr.resume();
    child.once("close", () => {
      if (this.child !== child) return;
      for (const id of this.permissions.keys()) this.respond(id, null);
      this.connection = undefined;
    });
    await once(child, "spawn");
    const stream = ndJsonStream(
      Writable.toWeb(child.stdin),
      Readable.toWeb(child.stdout) as unknown as ReadableStream<Uint8Array>,
    );
    const output = stream.writable.getWriter();
    const connection = new ClientSideConnection(() => ({
      sessionUpdate: async ({ sessionId, update }) => {
        if (child !== this.child || this.restoring || (this.activeSession && sessionId !== this.activeSession)) return;
        const toolName = (update as { _meta?: { claudeCode?: { toolName?: unknown } } })._meta?.claudeCode?.toolName;
        if ((update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") && typeof toolName === "string") this.toolNames.set(update.toolCallId, toolName);
        // dsh asks to widen its sandbox naming only the tool call: keep what the call said about itself.
        if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
          const known = this.calls.get(update.toolCallId) ?? {};
          this.calls.set(update.toolCallId, { ...known, ...Object.fromEntries(Object.entries({ title: update.title, kind: update.kind, rawInput: update.rawInput, locations: update.locations })
            .filter(([, value]) => value !== undefined && value !== null)) });
          if (this.calls.size > 500) this.calls.delete(this.calls.keys().next().value!);
        }
        const event = mapUpdate(update);
        if (!event) return;
        if (event.type === "config") this.options = event.options;
        this.emit(event);
      },
      requestPermission: ({ sessionId, toolCall: asked, options }) => {
        if (child !== this.child || sessionId !== this.activeSession) return Promise.resolve({ outcome: { outcome: "cancelled" } });
        const toolCall = { ...this.calls.get(asked.toolCallId), ...Object.fromEntries(Object.entries(asked).filter(([, value]) => value !== undefined && value !== null)) } as typeof asked;
        const requestId = String(++this.sequence);
        return new Promise((resolve) => {
          this.permissions.set(requestId, resolve);
          const raw = toolCall.rawInput as { command?: unknown } | undefined;
          const command = typeof raw?.command === "string" ? raw.command : Array.isArray(raw?.command) ? raw.command.join(" ") : undefined;
          const meta = (toolCall as { _meta?: { claudeCode?: { toolName?: unknown } } })._meta;
          const mcp = mcpTool(meta?.claudeCode?.toolName ?? this.toolNames.get(toolCall.toolCallId), toolCall.rawInput);
          const title = toolCall.title ?? "";
          const kind = toolCall.kind !== "other" ? toolCall.kind ?? undefined : /^(?:read|read_file|view_file)$/i.test(title) ? "read"
            : /^(?:edit|write|write_file|apply_patch|multi_edit)$/i.test(title) ? "edit" : /^(?:bash|shell|exec|run_command)$/i.test(title) ? "execute" : "other";
          this.emit({ type: "permission", permission: { requestId, title: toolCall.title ?? "工具操作",
            input: toolCall.rawInput, options: options.map(({ optionId, name, kind }) => ({ optionId, name, kind })),
            kind, paths: toolCall.locations?.map(({ path }) => path) ?? inputPaths(toolCall.rawInput), command, ...(mcp && { mcp }) } });
        });
      },
    }), {
      readable: stream.readable.pipeThrough(new TransformStream<AnyMessage, AnyMessage>({
        transform: (packet, controller) => { this.log?.(packet); controller.enqueue(packet); },
      })),
      writable: new WritableStream<AnyMessage>({
        write: (packet) => { this.log?.(packet); return output.write(packet); },
        close: () => output.close(),
        abort: (error) => output.abort(error),
      }),
    });
    this.connection = connection;
    void connection.closed.then(() => { this.closed = child; });
    try {
      const result = await connection.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} });
      if (result.protocolVersion !== PROTOCOL_VERSION) throw new Error("ACP 协议版本不兼容");
      this.capabilities = result.agentCapabilities;
      return connection;
    } catch (error) {
      this.kill();
      throw error;
    }
  }

  async start(cwd: string) {
    const connection = await this.connect(cwd);
    const response = await connection.newSession({ cwd, ...this.attachments() });
    this.activeSession = response.sessionId;
    this.options = normalizeOptions(response.configOptions ?? []);
    return response.sessionId;
  }

  async restore(binding: Binding) {
    const connection = await this.connect(binding.cwd);
    const params = { cwd: binding.cwd, sessionId: binding.nativeSessionId, ...this.attachments() };
    this.restoring = true;
    try {
      if (this.capabilities?.sessionCapabilities?.resume != null) {
        const response = await connection.resumeSession(params).catch(() => undefined);
        if (response) {
          this.activeSession = binding.nativeSessionId;
          this.options = normalizeOptions(response.configOptions ?? []);
          return true;
        }
      }
      if (this.capabilities?.loadSession) {
        const response = await connection.loadSession(params).catch(() => undefined);
        if (response) {
          this.activeSession = binding.nativeSessionId;
          this.options = normalizeOptions(response.configOptions ?? []);
          return true;
        }
      }
      return false;
    } finally { this.restoring = false; }
  }

  async setOption(id: string, configId: string, value: string | boolean) {
    const response = await this.connection!.setSessionConfigOption({
      sessionId: id, configId, ...(typeof value === "boolean" ? { type: "boolean", value } : { value }),
    });
    this.options = normalizeOptions(response.configOptions);
    return this.options;
  }

  async prompt(id: string, input: TurnInput) {
    this.activeSession = id;
    const prompt: ContentBlock[] = [{ type: "text", text: input.text }];
    for (const attachment of input.attachments) {
      const file = await accessibleFile(input.cwd, attachment.path);
      if (file.type.image && this.capabilities?.promptCapabilities?.image) {
        prompt.push({ type: "image", mimeType: file.type.mime, data: (await readFile(file.absolute)).toString("base64") });
      } else {
        prompt.push({ type: "resource_link", mimeType: file.type.mime, name: attachment.name, uri: pathToFileURL(file.absolute).href });
      }
    }
    const response = await this.connection!.prompt({ sessionId: id, prompt });
    // ACP reports input without the cache reads and writes; Rymoux counts input including them.
    const usage = response.usage;
    if (usage) {
      const cached = usage.cachedReadTokens ?? 0, cacheWrite = usage.cachedWriteTokens ?? 0;
      this.emit({ type: "usage", usage: { input: usage.inputTokens + cached + cacheWrite, cached, output: usage.outputTokens, cacheWrite } });
    }
    return response.stopReason;
  }

  async cancel(id: string) {
    for (const requestId of this.permissions.keys()) this.respond(requestId, null);
    await this.connection?.cancel({ sessionId: id });
  }

  respond(requestId: string, optionId: string | null) {
    const resolve = this.permissions.get(requestId);
    if (!resolve) return;
    this.permissions.delete(requestId);
    resolve({ outcome: optionId === null ? { outcome: "cancelled" } : { outcome: "selected", optionId } });
  }

  kill() {
    for (const id of this.permissions.keys()) this.respond(id, null);
    if (this.child && this.child !== this.ended) system.end(this.ended = this.child);
  }
}
