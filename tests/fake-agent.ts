import { Readable, Writable } from "node:stream";
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from "@agentclientprotocol/sdk";
import { setTimeout as delay } from "node:timers/promises";
const stream = ndJsonStream(
  Writable.toWeb(process.stdout),
  Readable.toWeb(process.stdin) as unknown as ReadableStream<Uint8Array>,
);
let count = 0;
let finish: (() => void) | undefined;
const connection = new AgentSideConnection((client) => ({
  async initialize() { return { protocolVersion: PROTOCOL_VERSION }; },
  async authenticate() { return {}; },
  async newSession() { return { sessionId: "native-" + ++count }; },
  async prompt({ sessionId, prompt }) {
    const first = prompt[0];
    const text = first?.type === "text" ? first.text : "";
    const scenario = process.env.RYMOUX_FAKE_BEHAVIOR ?? (text.split("<request>\n").at(-1)?.split("\n</request>")[0] ?? "");
    async function send(text: string) {
      await client.sessionUpdate({ sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } });
    }
    await send(sessionId + ":");
    if (scenario === "exit") process.exit(17);
    if (scenario === "max_tokens" || scenario === "max_turn_requests" || scenario === "refusal") return { stopReason: scenario } as const;
    if (scenario === "permission") {
      const result = await client.requestPermission({
        sessionId, toolCall: { toolCallId: "file", title: "Write fixture", rawInput: { name: "test.txt" } },
        options: [
          { optionId: "a", name: "Allow", kind: "allow_once" },
          { optionId: "r", name: "Deny", kind: "reject_once" },
        ],
      });
      await send(result.outcome.outcome === "selected" ? result.outcome.optionId : "cancelled");
    }
    if (scenario === "hang") await new Promise(() => {});
    if (scenario === "cancel") {
      await new Promise<void>((resolve) => { finish = resolve; });
      return { stopReason: "cancelled" as const };
    }
    await delay(15);
    await send("done");
    return { stopReason: "end_turn" as const, usage: { inputTokens: 200, outputTokens: 30, cachedReadTokens: 800, cachedWriteTokens: 0, totalTokens: 1030 } };
  },
  async cancel() { finish?.(); finish = undefined; },
}), stream);
await connection.closed;
