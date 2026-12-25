import { Readable, Writable } from "node:stream";
import { agent, ndJsonStream, type AnyMessage } from "@agentclientprotocol/sdk";
import type { TurnStartParams } from "../src/server/codex-types/v2/TurnStartParams.js";

const cast = <T>(raw: unknown) => raw as T;
const stream = ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin) as unknown as ReadableStream<Uint8Array>);
const writer = stream.writable.getWriter();
const server = agent()
  .onRequest("initialize", cast<unknown>, () => ({ userAgent: "fake-codex", codexHome: "/tmp", platformFamily: "unix", platformOs: "test" }))
  .onNotification("initialized", cast<unknown>, () => {})
  .onRequest("account/read", cast<unknown>, () => ({ account: { type: "chatgpt" }, requiresOpenaiAuth: true }))
  .onRequest("model/list", cast<unknown>, () => ({
    data: [{ model: "fixture-model", displayName: "Fixture", isDefault: true, hidden: false,
      defaultReasoningEffort: "medium", inputModalities: ["text"], supportedReasoningEfforts: [{ reasoningEffort: "medium", description: "Fixture" }] }],
    nextCursor: null,
  }))
  .onRequest("thread/start", cast<unknown>, () => ({ model: "fixture-model", thread: { id: "thread-fixture" } }))
  .onRequest("thread/resume", cast<unknown>, () => ({ model: "fixture-model", thread: { id: "thread-fixture" } }))
  .onRequest("thread/name/set", cast<{ threadId: string; name: string }>, ({ params }) => {
    if (params.threadId !== "thread-fixture" || params.name !== "量子纠错码原理") throw new Error("Unexpected thread name");
    return {};
  })
  .onRequest("turn/start", cast<TurnStartParams>, async ({ params, client }) => {
    const { threadId } = params;
    const turnId = "turn-fixture";
    const said = async (id: string, phase: string, ...deltas: string[]) => {
      const item = { type: "agentMessage", id, phase, text: "" };
      await client.notify("item/started", { threadId, turnId, item });
      for (const delta of deltas) await client.notify("item/agentMessage/delta", { threadId, turnId, itemId: id, delta });
      await client.notify("item/completed", { threadId, turnId, item: { ...item, text: deltas.join("") } });
    };
    await said("remark-1", "commentary", "我先核对", "文件。");
    const command = { type: "commandExecution", id: "command", command: "ls", commandActions: [], status: "completed" };
    await client.notify("item/started", { threadId, turnId, item: { ...command, status: "inProgress" } });
    await client.notify("item/completed", { threadId, turnId, item: command });
    await said("remark-2", "commentary", "文件都在，现在写答案。");
    await said("message", "final_answer", "fixture reply");
    await said("message-2", "final_answer", "second ", "piece");
    // Two model calls in one turn, on a thread that already had usage from earlier turns.
    const usage = (input: number, cached: number, output: number) => ({ totalTokens: input + output, inputTokens: input, cachedInputTokens: cached, cacheWriteInputTokens: 0, outputTokens: output, reasoningOutputTokens: 0 });
    await client.notify("thread/tokenUsage/updated", { threadId, turnId, tokenUsage: { total: usage(1500, 1000, 100), last: usage(500, 0, 50), modelContextWindow: null } });
    await client.notify("thread/tokenUsage/updated", { threadId, turnId, tokenUsage: { total: usage(2700, 2000, 160), last: usage(1200, 1000, 60), modelContextWindow: null } });
    await client.notify("turn/completed", { threadId, turn: { id: turnId, status: "completed" } });
    return { turn: { id: turnId, status: "inProgress" } };
  });
const connection = server.connect({
  readable: stream.readable.pipeThrough(new TransformStream<AnyMessage, AnyMessage>({
    transform(packet, controller) { controller.enqueue({ ...packet, jsonrpc: "2.0" }); },
  })),
  writable: new WritableStream<AnyMessage>({
    write(packet) {
      const { jsonrpc: _version, ...wire } = packet;
      return writer.write(wire as AnyMessage);
    },
  }),
});
await connection.closed;
