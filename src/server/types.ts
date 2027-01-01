export interface Role { id: string; name: string; instructions: string }

export interface RuntimeConfig {
  id: string; label: string; kind: "acp" | "app-server" | "openai-chat";
  command?: string; args?: string[]; baseUrl?: string; apiKeyEnv?: string;
  readOnlyMode?: string;
}

export interface Choice { value: string; name: string; description?: string | null; reasoning?: ConfigOption }
export interface ConfigOption {
  id: string; name: string; category?: string | null;
  type: "select" | "boolean"; currentValue: string | boolean; options?: Choice[];
}

export interface Binding {
  runtimeId: string; nativeSessionId: string; roleHash: string; cwd: string;
  agentsMdMtime?: number; inFlight: boolean;
}
/** lastSyncedSeq: this session's own messages the agent has seen; parentSyncedSeq (side sessions): main-session messages it has seen. */
export type RuntimeBinding = Binding & { lastSyncedSeq: number; parentSyncedSeq?: number; sentHints?: string[] };
export type SessionKind = "main" | "side";
export interface SessionMeta {
  id: string; title: string; cwd?: string; roleId: string; runtimeId: string;
  /** Project-relative directory, shared by the main conversation and its side tabs. */
  fileArea?: string;
  /** User-written. An empty string revokes an earlier request in a resumed session. */
  requirements?: string;
  updatedAt?: string; titleLocked?: boolean;
  /** The agent named the conversation again once it was under way (from the third turn on, once). */
  retitled?: boolean;
  configChoices: Record<string, Record<string, string | boolean>>;
  binding?: Binding; bindings?: Record<string, RuntimeBinding>; pinnedMessageIds: string[]; inFlight?: boolean;
  kind?: SessionKind; parentId?: string; parentSyncedSeq?: number;
  /** A read-only side session that a delegate call opened; its turns are the delegation's prompts, nothing else. */
  worker?: { item: string; tier: string };
  /** The delegation guidance this main session was given on its first turn. Tier changes reach only new sessions. */
  delegationGuide?: string;
  /** Fixed on a session's first turn, so that later changes to the project switch do not break its prompt cache:
   * whether its reply rules include the academic writing requirements, and Rymoux's own figure guidance. */
  replyRules?: { academic: boolean; figures: boolean; language?: boolean };
  /** The last of the folder's hand edits this conversation has been told about (see folders.ts). */
  editsSeen?: number;
  /** The ids of the specs used for this conversation (besides its project's). */
  specs?: string[];
  pinned?: boolean;
  worktree?: { path: string; branch: string; baseCommit: string; repoRoot: string; removed?: boolean };
}
export interface SessionSummary extends SessionMeta { empty: boolean; projectPath?: string }
/** `academicWriting`: the user's choice for the project's academic writing requirements; absent: worked out (see project.ts). */
/** `specs`: the ids of the specs used for every conversation in the project. */
export interface ProjectDisplay { name: string; order: number; collapsed: boolean; pinned?: boolean; academicWriting?: boolean; specs?: string[] }
export interface Attachment {
  path: string; kind: "image" | "file"; mimeType: string; name: string; size: number;
}
/** A hand edit an agent is told about: the hunks of its diff (empty when too long to send). `undo`: an agent's change taken back. */
export interface UserEdit { path: string; patch: string; undo?: boolean }
export type TurnStatus = "complete" | "cancelled" | "failed" | "interrupted";
/** `command`: what a shell call ran, for the run button to suggest. */
export interface ToolActivity { id: string; title: string; status: string; command?: string; exitCode?: number; beforeEdit?: boolean }
export interface Message {
  id: string; role: "user" | "assistant"; content: string; createdAt: string;
  seq?: number;
  attachments?: Attachment[]; runtimeId?: string; roleName?: string; model?: string;
  turnStartedAt?: number; status?: TurnStatus; stopReason?: string; error?: string; sentContext?: string; tools?: ToolActivity[]; superseded?: boolean;
  figures?: string[];
  /** Documents and code the turn created or changed in the working folder. */
  files?: string[];
  /** A user message: the ids of the specs sent with it (this message only). */
  specs?: string[];
  /** `outside`: in Rymoux's own store. An empty unavailable list means the turn recorded omissions;
   * older records cannot tell a missing file from one that was too large. `uncertain`: not known to be this turn's. */
  changes?: { before: string; after: string; outside?: true; unavailable?: string[]; uncertain?: string[] };
  /** A user message: what the user had changed by hand in the working folder since this conversation's last turn. */
  edits?: UserEdit[];
  /** A side conversation's message: the code column that was shared with it, as it was told (the page gets only the file's name). */
  view?: { active?: string; text?: string };
  /** Whether this turn continued the agent's own CLI session or started a new one from a handoff. */
  session?: "resumed" | "new";
  /** Tokens for this turn as the runtime reported them; `input` includes the cached part. */
  usage?: TurnUsage;
  /** Read-only investigations this turn handed to workers, one entry per delegate call. */
  delegations?: DelegationNote[];
  /** Written by Rymoux, not typed by the user: delegation results handed to the main agent. */
  origin?: "delegation";
}
/** `truncated`: at least one worker ran out of budget, was cancelled or failed. */
/** One delegate call of a turn: its items, and what each changed (files, by which worker and tier). */
export interface DelegationNote {
  items: string[]; workers: string[]; runtimeId?: string; seconds: number; truncated?: boolean;
  changes?: { item: string; worker: string; tier: string; files: { path: string; added: number | null; removed: number | null }[] }[];
}
/** A delegation tier: a named way of doing delegated work. The main agent sees only name, purpose and abilities. */
export interface Tier {
  id: string; name: string; purpose: string; runtimeId: string; model?: string; effort?: string;
  web: boolean; writes: boolean; concurrency?: number;
}
export interface DelegationSettings {
  tiers: Tier[]; defaultTier: string;
  maxTasks: number; concurrency: number; timeLimitMinutes: number; toolLimit: number;
  autoContinue: boolean; autoContinueRounds: number;
}
/** A third-party MCP tool the user allowed for good: answered "allow once" automatically. */
export interface McpApproval { expires?: number; project: string; runtimeId: string; server: string; tool: string; at: string }
export interface TurnUsage { input: number; cached: number; output: number; cacheWrite?: number }

export interface Settings {
  activeRuntimeId: string; debugProtocolLog: boolean;
  proactiveFigures?: boolean;
  /** Let replies mark a few phrases with the four semantic text colours (:key[…], :term[…], :ok[…], :warn[…]). */
  inkColors?: boolean;
  /** Ask for long replies as core sentences with folded details (:::detail[…] … :::). */
  layeredReplies?: boolean;
  autoApproveFigures?: boolean;
  handoff: { recentTurns: number; maxChars: number; memoryMaxChars: number };
  /** Who does delegated work: "economy" by default; "primary" is kept for the reverse direction. */
  delegation?: DelegationSettings;
  mcpApprovals?: McpApproval[];
  configCache: Record<string, ConfigOption[]>;
  /** The CLI version each runtime's cached options were read from: a new version refreshes them (new models). */
  cliVersions?: Record<string, string>;
  runtimes: RuntimeConfig[];
}
export interface Permission {
  requestId: string; title: string; input?: unknown;
  projectGrant?: { directory: string; action: string; day: boolean };
  /** ACP tool kind (edit, execute, ...), files it touches and the shell command, when the agent reports them. */
  kind?: string; paths?: string[]; command?: string;
  /** An MCP tool call: which server and tool, so the user can allow it for good. */
  mcp?: { server: string; tool: string };
  options: { optionId: string; name: string; kind: string }[];
}
export type RunEvent =
  | { type: "title"; title: string }
  | { type: "text"; text: string }
  | { type: "thought"; text: string }
  | { type: "phase" }
  | { type: "tool"; id: string; title?: string; status?: string; paths?: string[]; kind?: string; partial?: boolean; command?: string; exitCode?: number }
  | { type: "permission"; permission: Permission }
  | { type: "permission_resolved"; requestId: string }
  | { type: "config"; options: ConfigOption[] }
  | { type: "done"; stopReason: string }
  | { type: "usage"; usage: TurnUsage }
  /** ACP usage_update: the session's context in tokens, and its cost when the agent reports one. Not sent to the page. */
  | { type: "context"; used: number; size: number; cost?: { amount: number; currency: string } }
  /** A runtime's cached options changed outside any turn (a new CLI version): pages read the status again. */
  | { type: "models"; runtimeId: string }
  /** An agent saved a spec: pages read the library again. */
  | { type: "specs" }
  | { type: "error" | "warning"; message: string }
  | { type: "turn_started" | "turn_ended"; ended?: { startedAt: number; status: TurnStatus } }
  /** A delegated item of this main session changed (not part of any turn). */
  | { type: "delegation"; item: string; status: string };

export interface TurnInput {
  text: string; cwd: string; attachments: Attachment[];
  memory?: string; history?: { role: "user" | "assistant"; content: string }[]; model?: string; thoughtLevel?: string; mode?: string;
}
export interface Runtime {
  start(cwd: string): Promise<string>;
  prompt(id: string, input: TurnInput): Promise<string>;
  cancel(id: string): Promise<void>;
  respond(requestId: string, optionId: string | null): void;
  kill(): void;
  alive: boolean;
  /** Where its process works, and when that has ended. */
  folder?: string;
  exited?: Promise<unknown>;
  options?: ConfigOption[];
  restore?(binding: Binding): Promise<boolean>;
  setOption?(id: string, key: string, value: string | boolean): Promise<ConfigOption[]>;
}
/** What Rymoux attaches to one agent process: MCP servers (the delegate bridge), extra environment (rx on PATH),
 * Claude Code flag settings (the output hook) and, for Codex, extra writable roots (rx logs). */
export interface AgentHost {
  mcpServers: { name: string; command: string; args: string[]; env: Record<string, string> }[];
  env?: Record<string, string>;
  claudeSettings?: Record<string, unknown>;
  writableRoots?: string[];
  /** Codex: turn its own web search on or off for this process. */
  webSearch?: boolean;
}
export type RuntimeFactory = (config: RuntimeConfig, emit: (event: RunEvent) => void, host?: AgentHost) => Runtime;
