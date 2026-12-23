// Local ACP peer without native modes. Only touches the test's temporary workspace.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION, type SessionConfigOption } from "@agentclientprotocol/sdk";

const stream = ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin) as unknown as ReadableStream<Uint8Array>);
const values = new Map<string, string>();
const options = (): SessionConfigOption[] => [
  { id: "model", type: "select", name: "Model", category: "model", currentValue: values.get("model") ?? "base",
    options: [{ value: "base", name: "Base" }, { value: "other", name: "Other" }] },
  { id: "reasoning_effort", type: "select", name: "Effort", category: "thought_level", currentValue: values.get("reasoning_effort") ?? "low",
    options: [{ value: "low", name: "Low" }, { value: "high", name: "High" }] },
];
let cwd = "";
const connection = new AgentSideConnection(client => ({
  async initialize() { return { protocolVersion: PROTOCOL_VERSION }; },
  async authenticate() { return {}; },
  async newSession(params) {
    cwd = params.cwd;
    return { sessionId: crypto.randomUUID(), configOptions: options() };
  },
  async setSessionConfigOption({ configId, value }) {
    if (!options().some(option => option.id === configId)) throw new Error("Unknown ACP option");
    values.set(configId, String(value));
    return { configOptions: options() };
  },
  async prompt({ sessionId, prompt }) {
    const content = await readFile(join(cwd, "input.txt"), "utf8");
    const file = join(cwd, "figures", "output.txt");
    const results = [];
    for (const kind of ["edit", "execute", "other"] as const) {
      const { outcome } = await client.requestPermission({ sessionId,
        toolCall: { toolCallId: kind, kind, title: kind, locations: [{ path: file }] },
        options: [{ kind: "allow_once", name: "Allow", optionId: "yes" }, { kind: "reject_once", name: "Deny", optionId: "no" }],
      });
      if (outcome.outcome !== "selected") throw new Error("Missing decision");
      results.push(outcome.optionId);
      if (kind === "edit" && outcome.optionId === "yes") await writeFile(file, content);
    }
    const policy = prompt[0].type === "text" ? prompt[0].text.split("。")[0] : "";
    await client.sessionUpdate({ sessionId, update: { sessionUpdate: "agent_message_chunk", content: {
      type: "text", text: [policy, content, ...values.values(), ...results].join("|"),
    } } });
    return { stopReason: "end_turn" as const };
  },
  async cancel() {},
}), stream);
await connection.closed;
