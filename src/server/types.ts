export interface Role { id: string; name: string; instructions: string }

export interface RuntimeConfig {
  id: string; label: string; kind: "acp" | "app-server";
  command?: string; args?: string[];
  readOnlyMode?: string;
}

export interface Choice { value: string; name: string; description?: string | null }
export interface ConfigOption {
  id: string; name: string; category?: string | null;
  type: "select" | "boolean"; currentValue: string | boolean; options?: Choice[];
}

export interface Binding {
  runtimeId: string; nativeSessionId: string; cwd: string;
  /** Which of Rymoux's rules its session has been told, by name (see guidance.ts). */
  told?: Record<string, string>;
  agentsMdMtime?: number; inFlight: boolean;
}
/** lastSyncedSeq: this session's own messages the agent has seen; parentSyncedSeq (side sessions): main-session messages it has seen. */
/** relocated: files its session names were put elsewhere, and it has not been told yet (SessionMeta.relocated). */
export type RuntimeBinding = Binding & { lastSyncedSeq: number; parentSyncedSeq?: number; relocated?: true };
export type SessionKind = "main" | "side";
export interface SessionMeta {
  id: string; title: string; cwd?: string; roleId: string; runtimeId: string;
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
  /** Where a main conversation keeps its own files, relative to its working folder (see sessionFolder.ts). Absent for one from before. */
  folder?: string;
  /** The last of the folder's hand edits this conversation has been told about (see folders.ts). */
  editsSeen?: number;
  /** Set by a move until this session's next message tells its agent. */
  moved?: Moved;
  /** Earlier files were put into the conversations' folders once (scripts/tidy-files.ts): what each agent still to be told hears.
   * `files`: the first ones, from and to; `table`: the file with all `count` of them. */
  relocated?: Relocated;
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
/** A hand edit an agent is told about: the hunks of its diff (empty when too long to send). `undo`: an agent's change taken back.
 * `created`: a file the user made. */
export interface UserEdit { path: string; patch: string; undo?: boolean; created?: boolean }
export type TurnStatus = "complete" | "cancelled" | "failed" | "interrupted";
/** `command`: what a shell call ran, for the run button to suggest. */
export interface ToolActivity { id: string; title: string; status: string; command?: string }
/** `from`: the folder a conversation came from; `left`: files it mentions that did not come along. */
export interface Moved { from: string; left: string[] }
export interface Relocated { table: string; count: number; files: [from: string, to: string][] }
/** `at`: how many tools had been used by then. */
export interface Remark { text: string; at: number }
export interface Message {
  id: string; role: "user" | "assistant"; content: string; createdAt: string;
  seq?: number;
  attachments?: Attachment[]; runtimeId?: string; roleName?: string; model?: string;
  status?: TurnStatus; error?: string; sentContext?: string; tools?: ToolActivity[]; superseded?: boolean;
  /** What the agent said while it worked, apart from the answer (Codex marks it). */
  remarks?: Remark[];
  figures?: string[];
  /** Documents and code the turn created or changed in the working folder. */
  files?: string[];
  /** A user message: the ids of the specs sent with it (this message only). */
  specs?: string[];
  /** The working folder before and after the turn. `outside`: kept in Rymoux's own store, the folder has no repository. */
  changes?: { before: string; after: string; outside?: true };
  /** A user message: what the user had changed by hand in the working folder since this conversation's last turn. */
  edits?: UserEdit[];
  /** A user message: the conversation had been moved here from another folder, and what it names that stayed there. */
  moved?: Moved;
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
  /** A reply that the user's next message broke off. */
  cut?: true;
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
/** What the user allowed in a project, always or for a day (see approvals.ts): an MCP tool for one agent, or a command for all. */
export type Approval = { project: string; at: string; always?: true } & ({ runtimeId: string; server: string; tool: string } | { command: string });
export interface TurnUsage { input: number; cached: number; output: number; cacheWrite?: number }

export interface Settings {
  activeRuntimeId: string; debugProtocolLog: boolean;
  proactiveFigures?: boolean;
  /** Let replies mark a few phrases with the four semantic text colours (:key[…], :term[…], :ok[…], :warn[…]). */
  inkColors?: boolean;
  /** Ask for long replies as core sentences with folded details (:::detail[…] … :::). */
  layeredReplies?: boolean;
  autoApproveFigures?: boolean;
  handoff: { recentTurns: number; maxChars: number };
  /** Who does delegated work: "economy" by default; "primary" is kept for the reverse direction. */
  delegation?: DelegationSettings;
  approvals: Approval[];
  configCache: Record<string, ConfigOption[]>;
  /** The CLI version each runtime's cached options were read from: a new version refreshes them (new models). */
  cliVersions?: Record<string, string>;
  runtimes: RuntimeConfig[];
}
export interface Permission {
  requestId: string; title: string; input?: unknown;
  /** ACP tool kind (edit, execute, ...), files it touches and the shell command, when the agent reports them. */
  kind?: string; paths?: string[]; command?: string;
  /** An MCP tool call: which server and tool, so the user can allow it for a day. */
  mcp?: { server: string; tool: string };
  options: { optionId: string; name: string; kind: string }[];
  /** What "总是允许" (`always`) or "允许 24 小时" would cover: the commands, by what they run. */
  remember?: string[]; always?: true;
}
export type RunEvent =
  | { type: "title"; title: string }
  | { type: "text"; text: string }
  /** What the agent said about its work while it worked, whole: not part of the answer. */
  | { type: "remark"; text: string }
  | { type: "thought"; text: string }
  | { type: "phase" }
  | { type: "tool"; id: string; title?: string; status?: string; paths?: string[]; kind?: string; partial?: boolean; command?: string }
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
  | { type: "turn_started" | "turn_ended" }
  /** A delegated item of this main session changed (not part of any turn). */
  | { type: "delegation"; item: string; status: string };

export interface TurnInput {
  text: string; cwd: string; attachments: Attachment[];
  model?: string; thoughtLevel?: string; mode?: string;
}
export interface Runtime {
  start(cwd: string): Promise<string>;
  prompt(id: string, input: TurnInput): Promise<string>;
  cancel(id: string): Promise<void>;
  respond(requestId: string, optionId: string | null): void;
  kill(): void;
  alive: boolean;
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
