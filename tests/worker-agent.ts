// Fake worker (ACP). Records every prompt to $RYMOUX_WORKER_LOG and acts out the scenario its goal names
// ("目标：<scenario> …"), remembered per session so later messages continue it:
//   quotes          one true and one false file quote, one web source
//   edit A [B] [own]  asks to edit A and writes it; writes B without asking (a shell command would); with "own" its
//                   tool record names B (an agent that edits without asking)
//   edit2 A B       asks to edit A and writes it, waits, then asks to edit B
//   run CMD…        asks to run CMD (rx-wrapped as given) and runs it if allowed
//   check CMD       edits src/a.ts, then runs `rx sh -c CMD` itself
//   ask             needs input; answers once a message arrives
//   slow            waits for cancellation (partial text first)
//   busy            calls tools until stopped
//   crash           exits the process
//   crash-dsh       exits when run by the dsh tier, finishes when it takes over a handoff elsewhere
// A later message is echoed in the summary; the current model is too.
import { appendFile, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION, type SessionConfigOption } from "@agentclientprotocol/sdk";
import { rx } from "./here.js";

const stream = ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin) as unknown as ReadableStream<Uint8Array>);
const sessions = new Map<string, { cwd: string; scenario: string; args: string[]; model: string }>();
const cancelled = new Map<string, () => void>();
const record = (entry: object) => appendFile(process.env.RYMOUX_WORKER_LOG!, JSON.stringify({ ...entry, at: Date.now(), pid: process.pid }) + "\n");
const options = (model: string): SessionConfigOption[] => [{ id: "model", type: "select", name: "Model", category: "model", currentValue: model,
  options: [{ value: "small", name: "Small" }, { value: "large", name: "Large" }] }];
const answer = (body: object) => "```json\n" + JSON.stringify({ status: "done", observations: [], sources: [], hypotheses: [], coverage: { searched: [], not_searched: [] }, ...body }) + "\n```";

new AgentSideConnection((client) => ({
  async initialize() { return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: { loadSession: true } }; },
  async authenticate() { return {}; },
  async newSession({ cwd }) { const id = crypto.randomUUID(); sessions.set(id, { cwd, scenario: "", args: [], model: "small" }); return { sessionId: id, configOptions: options("small") }; },
  async loadSession({ sessionId, cwd }) {
    sessions.set(sessionId, { cwd, scenario: process.env.RYMOUX_WORKER_RESUME ?? "", args: [], model: "small", ...sessions.get(sessionId) });
    return { configOptions: options(sessions.get(sessionId)!.model) };
  },
  async setSessionConfigOption({ sessionId, value }) {
    const session = sessions.get(sessionId)!;
    session.model = String(value);
    await record({ sessionId, model: session.model });
    return { configOptions: options(session.model) };
  },
  async prompt({ sessionId, prompt }) {
    const session = sessions.get(sessionId)!;
    const text = prompt[0]?.type === "text" ? prompt[0].text : "";
    const goal = /目标：(.+)/.exec(text)?.[1].trim().split(/\s+/);
    if (goal && !session.scenario) { session.scenario = goal[0]; session.args = goal.slice(1); }
    const message = /主 agent 的补充说明：\n([\s\S]*?)\n按补充说明继续/.exec(text)?.[1];
    await record({ sessionId, text, env: { mode: process.env.DSH_PERMISSION_MODE ?? null, owner: process.env.RYMOUX_RX_OWNER ?? null }, args: process.argv.slice(2), scenario: session.scenario });
    const say = (chunk: string) => client.sessionUpdate({ sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: chunk } } });
    const tool = (id: string, kind: "read" | "edit" | "search" | "execute", path?: string, rawInput?: object) => client.sessionUpdate({ sessionId,
      update: { sessionUpdate: "tool_call", toolCallId: id + "-" + Date.now(), title: kind + " " + (path ?? ""), kind, status: "completed", ...(path && { locations: [{ path: join(session.cwd, path) }] }), ...(rawInput && { rawInput }) } });
    const ask = async (kind: "edit" | "execute" | "fetch", path?: string, command?: string) => {
      const { outcome } = await client.requestPermission({ sessionId, toolCall: { toolCallId: kind + Date.now(), kind, title: kind + " " + (command ?? path ?? ""),
        ...(path && { locations: [{ path: join(session.cwd, path) }] }), ...(command && { rawInput: { command } }) },
        options: [{ kind: "allow_once", name: "Allow", optionId: "yes" }, { kind: "allow_always", name: "Always", optionId: "always" }, { kind: "reject_once", name: "Deny", optionId: "no" }] });
      const choice = outcome.outcome === "selected" ? outcome.optionId : "cancelled";
      await record({ sessionId, permission: choice, kind, path, command });
      return choice === "yes";
    };
    const s = session.scenario;
    if (s === "crash" || (s === "crash-dsh" && process.argv.includes("--patch") && !text.includes("<handoff>"))) process.exit(3);
    if (s === "crash-dsh") { await say(answer({ summary: text.includes("<handoff>") ? "接手完成" : "完成" })); return { stopReason: "end_turn" as const }; }
    if (message) {
      await say(answer({ summary: "收到补充：" + message + "；模型 " + session.model }));
      return { stopReason: "end_turn" as const };
    }
    if (text.includes("继续完成任务。") && !goal) {
      await say(answer({ summary: "继续，模型 " + session.model }));
      return { stopReason: "end_turn" as const };
    }
    await tool("read", "read", "src/a.ts", { file_path: "src/a.ts" });
    if (s === "quotes") {
      await ask("fetch");
      await delay(Number(process.env.RYMOUX_WORKER_DELAY ?? 300));
      await say(answer({ summary: "读了 a.ts", observations: [
        { file: "src/a.ts", lines: "2", quote: "const answer = 42;" }, { file: "src/a.ts", lines: "3", quote: "const answer = 43;" }],
        sources: [{ url: "http://127.0.0.1/not-public", title: "local", quote: "x" }],
        hypotheses: [{ claim: "constant", support: "line 2", counter: "none", how_to_falsify: "grep" }] }));
      return { stopReason: "end_turn" as const };
    }
    if (s === "edit") {
      const [inside, outside] = session.args;
      if (await ask("edit", inside)) { await writeFile(join(session.cwd, inside), "edited by " + sessionId + "\n"); await tool("edit", "edit", inside); }
      if (outside) { await writeFile(join(session.cwd, outside), "stray\n"); if (session.args[2] === "own") await tool("stray", "edit", outside); }
      await delay(Number(process.env.RYMOUX_WORKER_DELAY ?? 300));
      await say(answer({ summary: "改了 " + inside }));
      return { stopReason: "end_turn" as const };
    }
    if (s === "edit2") {
      const [first, second] = session.args;
      if (await ask("edit", first)) { await writeFile(join(session.cwd, first), "edited by " + sessionId + "\n"); await tool("edit", "edit", first); }
      await delay(Number(process.env.RYMOUX_WORKER_DELAY ?? 300));
      const allowed = await ask("edit", second);
      if (allowed) { await writeFile(join(session.cwd, second), "edited by " + sessionId + "\n"); await tool("edit", "edit", second); }
      await say(answer({ summary: allowed ? "两处都改了" : "第二处被拒绝" }));
      return { stopReason: "end_turn" as const };
    }
    if (s === "run") {
      const command = session.args.join(" ");
      const allowed = await ask("execute", undefined, command);
      if (allowed) await promisify(execFile)("sh", ["-c", command], { cwd: session.cwd }).catch(() => {});
      await say(answer({ status: allowed ? "done" : "failed", summary: allowed ? "运行了 " + command : "命令被拒绝" }));
      return { stopReason: "end_turn" as const };
    }
    if (s === "check") {
      await writeFile(join(session.cwd, "src", "a.ts"), "// checked\nconst answer = 42;\nexport { answer };\n");
      await tool("edit", "edit", "src/a.ts");
      if (session.args[0] !== "skip") {
        await delay(20);
        await promisify(execFile)(rx[0], [...rx.slice(1), "sh", "-c", session.args.slice(session.args[0] === "then-edit" ? 1 : 0).join(" ")], { cwd: session.cwd }).catch(() => {});
        if (session.args[0] === "then-edit") { await delay(20); await writeFile(join(session.cwd, "src", "a.ts"), "// changed after the check\n"); await tool("edit", "edit", "src/a.ts"); }
      }
      await say(answer({ summary: "改好了并跑了检查" }));
      return { stopReason: "end_turn" as const };
    }
    if (s === "ask") {
      await say(answer({ status: "needs_input", question: "用 tabs 还是 spaces？", summary: "需要决定缩进" }));
      return { stopReason: "end_turn" as const };
    }
    if (s === "slow") {
      await say("partial work");
      await new Promise<void>((resolve) => cancelled.set(sessionId, resolve));
      return { stopReason: "cancelled" as const };
    }
    if (s === "busy") {
      for (let i = 0; i < 200 && !cancelled.has(sessionId + ":done"); i++) { await tool("search-" + i, "search"); await delay(5); }
      await new Promise<void>((resolve) => cancelled.set(sessionId, resolve));
      return { stopReason: "cancelled" as const };
    }
    await say(answer({ summary: "nothing to do" }));
    return { stopReason: "end_turn" as const, usage: { inputTokens: 100, outputTokens: 20, cachedReadTokens: 900, totalTokens: 1020 } };
  },
  async cancel({ sessionId }) { cancelled.get(sessionId)?.(); cancelled.set(sessionId + ":done", () => {}); },
}), stream);
