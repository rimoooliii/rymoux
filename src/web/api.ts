import type { ConfigOption, Message, Permission, RunEvent, SessionMeta, ToolActivity } from "../server/types.js";
import { say } from "../i18n/index.js";

export interface Inflight { waitingForTool?: string; text: string; tools: ToolActivity[]; permissions: Permission[]; phase: "starting" | "thinking"; startedAt: number; thought: string; seq?: number }
export interface SessionView { meta: SessionMeta; messages: Message[]; inflight: Inflight | null; /** Replies whose changes were taken back. */ undone?: string[] }
export interface RuntimeInfo { id: string; label: string; available: boolean; installed?: boolean; /** Its agents work without a sandbox on this system. */ unsandboxed?: boolean; reason?: string; options: ConfigOption[]; readOnlyMode?: string; sideOptions?: ConfigOption[] }
export interface Status { desktopVersion?: string; runtime: RuntimeInfo | null; runtimes: RuntimeInfo[]; locked: boolean; sideLocked?: boolean; firstRun?: boolean; contact?: { mail: string; version: string } }

export async function api<T>(path: string, method = "GET", data?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api" + path, {
    method, signal, headers: data === undefined || data instanceof FormData ? undefined : { "Content-Type": "application/json" },
    body: data === undefined || data instanceof FormData ? data : JSON.stringify(data),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error ?? (response.status === 413 ? say("附件超过 50 MB") : say("请求失败")));
  return body;
}

export const fileUrl = (sessionId: string, path: string) =>
  "/api/sessions/" + encodeURIComponent(sessionId) + "/files?path=" + encodeURIComponent(path);
