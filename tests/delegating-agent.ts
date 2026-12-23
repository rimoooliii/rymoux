// Fake main agent (ACP) that uses the MCP servers Rymoux attaches. Its request names what to do:
//   calls [[tool, args], …]   starts the session's MCP server as a real client would, calls each tool in order, and
//                             replies with every result
//   tools                     replies with the MCP servers it was given
//   hold                      keeps the turn open until cancelled
//   permissions               asks for two MCP permissions (Antigravity's call_mcp_tool shape) and one Rymoux tool
//   anything else             replies "ack" (e.g. delegation results Rymoux hands over)
import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import { AgentSideConnection, client, ndJsonStream, PROTOCOL_VERSION, type McpServer } from "@agentclientprotocol/sdk";

const stream = ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin) as unknown as ReadableStream<Uint8Array>);
const servers = new Map<string, McpServer[]>();
const cancelled = new Map<string, () => void>();

async function callTools(server: McpServer, calls: [string, unknown][]) {
  if (!("command" in server)) throw new Error("expected a stdio MCP server");
  const env = Object.fromEntries(server.env.map(({ name, value }) => [name, value]));
  const child = spawn(server.command, server.args, { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "inherit"] });
  const peer = client().connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout) as unknown as ReadableStream<Uint8Array>));
  try {
    await peer.agent.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "1" } });
    const { tools } = await peer.agent.request<{ tools: { name: string }[] }, object>("tools/list", {});
    const results = [];
    for (const [name, args] of calls) {
      const result = await peer.agent.request<{ content: { text: string }[]; isError?: boolean }, object>("tools/call", { name, arguments: args });
      results.push({ name, isError: result.isError ?? false, value: (() => { try { return JSON.parse(result.content[0].text); } catch { return result.content[0].text; } })() });
    }
    return JSON.stringify({ tools: tools.map(({ name }) => name), results });
  } finally { child.kill(); }
}

new AgentSideConnection((connection) => ({
  async initialize() { return { protocolVersion: PROTOCOL_VERSION }; },
  async authenticate() { return {}; },
  async newSession({ mcpServers }) { const id = crypto.randomUUID(); servers.set(id, mcpServers); return { sessionId: id }; },
  async loadSession({ sessionId, mcpServers }) { servers.set(sessionId, mcpServers); return {}; },
  async prompt({ sessionId, prompt }) {
    const text = prompt[0]?.type === "text" ? prompt[0].text : "";
    const request = text.split("<request>\n").at(-1)?.split("\n</request>")[0] ?? "";
    const say = (chunk: string) => connection.sessionUpdate({ sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: chunk } } });
    if (request.startsWith("calls ")) {
      await say(await callTools(servers.get(sessionId)![0], JSON.parse(request.slice("calls ".length))));
      await connection.sessionUpdate({ sessionId, update: { sessionUpdate: "tool_call", toolCallId: "read-again", title: "Read", kind: "read", status: "completed",
        locations: [{ path: "src/a.ts" }], rawInput: { file_path: "src/a.ts" } } });
      return { stopReason: "end_turn" as const };
    }
    if (request === "tools") { await say(JSON.stringify(servers.get(sessionId))); return { stopReason: "end_turn" as const }; }
    if (request === "permissions") {
      const outcomes = [];
      for (const [server, tool] of [["ext", "search"], ["ext", "search"], ["rymoux", "delegate_status"]]) {
        const { outcome } = await connection.requestPermission({ sessionId,
          toolCall: { toolCallId: "mcp-" + outcomes.length, kind: "execute", title: "MCP Tool " + tool, rawInput: { ServerName: server, ToolName: tool, Arguments: {} } },
          options: [{ kind: "allow_once", name: "Allow", optionId: "allow" }, { kind: "allow_always", name: "Always", optionId: "always" }, { kind: "reject_once", name: "Deny", optionId: "deny" }] });
        outcomes.push(outcome.outcome === "selected" ? outcome.optionId : outcome.outcome);
      }
      await say(JSON.stringify(outcomes));
      return { stopReason: "end_turn" as const };
    }
    if (request === "hold") {
      await new Promise<void>((resolve) => cancelled.set(sessionId, resolve));
      return { stopReason: "cancelled" as const };
    }
    await say("ack");
    return { stopReason: "end_turn" as const };
  },
  async cancel({ sessionId }) { cancelled.get(sessionId)?.(); },
}), stream);
