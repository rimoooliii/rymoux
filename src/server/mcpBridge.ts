// Stdio MCP server that the agent CLIs start for Rymoux. It lists the delegation tools and forwards each call to
// the Rymoux server that started the agent (loopback HTTP, authorised by the agent process's key).
// The JSON-RPC framing and dispatch come from the ACP SDK's generic app builder; only the MCP methods are answered here.
import { Readable, Writable } from "node:stream";
import { agent, ndJsonStream } from "@agentclientprotocol/sdk";
import { delegationTools, historyTools, specTools } from "./delegateText.js";

const port = process.env.RYMOUX_PORT;
const key = process.env.RYMOUX_AGENT_KEY;
const raw = <T>(params: unknown) => (params ?? {}) as T;
// Main sessions get every tool; side sessions the history tools and saving a spec; workers the read-only ones.
const tools = process.env.RYMOUX_TOOLS === "history" ? [...historyTools] : process.env.RYMOUX_TOOLS === "side" ? [...historyTools, ...specTools]
  : [...delegationTools, ...historyTools, ...specTools];
type Id = string | number | null;
const calls = new Map<Id, AbortController>();

async function call(tool: string, args: unknown, signal: AbortSignal) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/agent/${tool}`, {
      method: "POST", signal, body: JSON.stringify(args ?? {}),
      headers: { "content-type": "application/json", "x-rymoux-agent": key ?? "" },
    });
    const text = await response.text();
    return { content: [{ type: "text", text }], isError: !response.ok };
  } catch (error) {
    if (signal.aborted) throw error;
    return { content: [{ type: "text", text: "Rymoux 无法完成这次调用：" + (error instanceof Error ? error.message : String(error)) }], isError: true };
  }
}

agent({ name: "rymoux-mcp" })
  .onRequest("initialize", raw<{ protocolVersion?: string }>, ({ params }) => ({
    protocolVersion: params.protocolVersion ?? "2025-06-18",
    capabilities: { tools: { listChanged: false } },
    serverInfo: { name: "rymoux", version: "1" },
  }))
  .onNotification("notifications/initialized", raw, () => {})
  .onNotification("notifications/cancelled", raw<{ requestId?: Id }>, ({ params }) => {
    if (params.requestId !== undefined) calls.get(params.requestId)?.abort();
  })
  .onRequest("ping", raw, () => ({}))
  .onRequest("tools/list", raw, () => ({ tools }))
  .onRequest("tools/call", raw<{ name?: string; arguments?: unknown }>, async ({ params, requestId, signal }) => {
    if (!tools.some(({ name }) => name === params.name)) return { content: [{ type: "text", text: "未知工具：" + params.name }], isError: true };
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener("abort", abort, { once: true });
    calls.set(requestId, controller);
    try { return await call(params.name!, params.arguments, controller.signal); }
    finally { calls.delete(requestId); signal.removeEventListener("abort", abort); }
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin) as unknown as ReadableStream<Uint8Array>));
