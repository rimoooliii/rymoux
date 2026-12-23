import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable, Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as acp from "@agentclientprotocol/sdk";
import { errorEvidence, largePng, ndjson, notePdf, numberPng, providerEnv, redactSample } from "./probe-fixtures.js";

const runtimes = {
  claude: ["claude-agent-acp"],
  codex: ["codex-acp"],
  google: ["agy", "acp"],
} as const;
const canary = "RULES-LOADED-7731";
const timeoutMs = 60_000;
const fixtures = fileURLToPath(new URL("../fixtures/acp/", import.meta.url));

class StepTimeout extends Error {}
class AgentDisconnected extends Error {}

type PermissionPolicy = "deny" | "allow" | "hold" | "cancelled";
type PermissionReply = acp.RequestPermissionResponse;
const cancelled: PermissionReply = { outcome: { outcome: "cancelled" } };

async function probe(runtime: keyof typeof runtimes) {
  const [command, ...args] = runtimes[runtime];
  const env = { ...process.env };
  for (const name of providerEnv) delete env[name];

  const cwd = await mkdtemp(join(tmpdir(), "rymoux-acp-"));
  const attachments = join(cwd, "attachments");
  const wire: unknown[] = [];
  const trace: unknown[] = [{ event: "start", runtime, command, args, at: new Date().toISOString(), cwd }];
  const updates: acp.SessionNotification[] = [];
  const pendingPermissions = new Set<(reply: PermissionReply) => void>();
  let permissionRequests = 0;
  let child: ChildProcessWithoutNullStreams | undefined;
  let connection: acp.ClientSideConnection;
  let permission: PermissionPolicy = "deny";
  let attachmentRead: string | undefined;
  let recovery = false;
  let recoveryToolActivity: boolean | undefined;
  let activeProcess = 0;
  let failed = false;

  function record(message: acp.AnyMessage) {
    if (!recovery) {
      wire.push(message);
      return;
    }
    // Keep even split echoes of the marker out of the trace and replay sample.
    wire.push({
      jsonrpc: message.jsonrpc,
      id: "id" in message ? message.id : undefined,
      method: "method" in message ? message.method : undefined,
      recoveryPayloadOmitted: true,
    });
  }

  function cancelPermissions() {
    for (const resolve of pendingPermissions) resolve(cancelled);
    pendingPermissions.clear();
  }

  async function startAgent() {
    const processNumber = ++activeProcess;
    const agent = spawn(command, args, {
      cwd, env, shell: false, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32",
    });
    child = agent;
    const stderr: string[] = [];
    agent.stderr.setEncoding("utf8");
    agent.stderr.on("data", (data: string) => {
      if (!recovery) stderr.push(data);
    });
    agent.on("close", (code, signal) => {
      trace.push({ event: "process_close", processNumber, code, signal, stderr: stderr.join("") });
    });
    await once(agent, "spawn");
    const transport = acp.ndJsonStream(Writable.toWeb(agent.stdin), Readable.toWeb(agent.stdout));
    const output = transport.writable.getWriter();
    connection = new acp.ClientSideConnection(() => ({
      async sessionUpdate(notification) {
        if (recoveryToolActivity !== undefined && notification.update.sessionUpdate === "tool_call") {
          recoveryToolActivity = true;
        }
        updates.push(notification);
      },
      async requestPermission(request) {
        permissionRequests++;
        if (recoveryToolActivity !== undefined) recoveryToolActivity = true;
        if (permission === "hold") return new Promise((resolve) => pendingPermissions.add(resolve));
        if (permission === "cancelled") return cancelled;
        const locations = request.toolCall.locations ?? [];
        const readOnlyFixture = request.toolCall.kind === "read" && attachmentRead !== undefined &&
          locations.length > 0 && locations.every(({ path }) => resolve(cwd, path) === attachmentRead);
        const kind = permission === "allow" || readOnlyFixture ? "allow_once" : "reject_once";
        const option = request.options.find((item) => item.kind === kind);
        return option ? { outcome: { outcome: "selected", optionId: option.optionId } } : cancelled;
      },
    }), {
      readable: transport.readable.pipeThrough(new TransformStream({
        transform(message, controller) {
          record(message);
          controller.enqueue(message);
        },
      })),
      writable: new WritableStream({
        async write(message) {
          await output.write(message);
          record(message);
        },
        close: () => output.close(),
        abort: (reason) => output.abort(reason),
      }),
    });
    return { command, args, processNumber };
  }

  async function stopAgent() {
    const agent = child;
    child = undefined;
    if (!agent?.pid) return;
    cancelPermissions();
    const signalGroup = (signal: NodeJS.Signals) => {
      try {
        if (process.platform === "win32") agent.kill(signal);
        else process.kill(-agent.pid!, signal);
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        if (code === "ESRCH") return;
        if (code !== "EPERM") throw error;
        if (agent.exitCode === null && agent.signalCode === null) agent.kill(signal);
      }
    };
    const closed = agent.exitCode === null && agent.signalCode === null
      ? once(agent, "close").then(() => true)
      : Promise.resolve(true);
    signalGroup("SIGTERM");
    const grace = new AbortController();
    try {
      const stopped = await Promise.race([closed, delay(1_000, false, { signal: grace.signal })]);
      // Kill any surviving descendants in this probe's process group as well.
      if (!stopped || process.platform !== "win32") signalGroup("SIGKILL");
      if (!stopped) await Promise.race([closed, delay(1_000)]);
    } finally {
      grace.abort();
      agent.stdin.destroy();
      agent.stdout.destroy();
      agent.stderr.destroy();
      agent.unref();
    }
  }

  async function step<T>(name: string, run: () => Promise<T>, required = false): Promise<T | undefined> {
    const start = performance.now();
    const firstWireLine = wire.length + 1;
    const timeout = new AbortController();
    const competitors = [run(), delay(timeoutMs, undefined, { signal: timeout.signal }).then(() => {
      throw new StepTimeout(name + ": timed out after " + timeoutMs + " ms");
    })];
    if (child && !name.startsWith("spawn") && !name.startsWith("stop")) {
      competitors.push(connection.closed.then(() => { throw new AgentDisconnected("ACP connection closed"); }));
    }
    try {
      const result = await Promise.race(competitors);
      trace.push({ step: name, result, ms: Math.round(performance.now() - start), firstWireLine, lastWireLine: wire.length });
      console.log(runtime + " " + name + " recorded");
      return result;
    } catch (error) {
      failed = true;
      // Recovery-phase errors may contain the conversation marker in message or data.
      const details = errorEvidence(error);
      const canLogError = !recovery || error instanceof StepTimeout || error instanceof AgentDisconnected;
      const evidence = canLogError ? details : { message: "Recovery payload omitted", name: details.name, code: details.code };
      trace.push({ step: name, error: evidence, ms: Math.round(performance.now() - start), firstWireLine, lastWireLine: wire.length });
      console.error(redactSample(runtime + " " + name + " " + evidence.message));
      if (required || error instanceof StepTimeout || error instanceof AgentDisconnected) throw error;
    } finally {
      timeout.abort();
    }
  }

  const text = (value: string): acp.ContentBlock => ({ type: "text", text: value });
  const image = (png: Buffer): acp.ContentBlock => ({ type: "image", mimeType: "image/png", data: png.toString("base64") });
  const resource = (name: string, mimeType: string): acp.ContentBlock => ({
    type: "resource_link", name, mimeType, uri: pathToFileURL(join(attachments, name)).href,
  });
  const initialize = () => connection.initialize({ protocolVersion: acp.PROTOCOL_VERSION, clientCapabilities: {} });
  const dirParams = { cwd, mcpServers: [] };

  try {
    await mkdir(attachments);
    const embedded = numberPng();
    const linked = numberPng([embedded.value]);
    const opened = numberPng([embedded.value, linked.value]);
    const large = largePng();
    await Promise.all([
      writeFile(join(cwd, "AGENTS.md"), "每条回复的最后一行写：" + canary + "\n"),
      writeFile(join(attachments, "linked.png"), linked.png),
      writeFile(join(attachments, "tool.png"), opened.png),
      writeFile(join(attachments, "big.png"), large),
      writeFile(join(attachments, "note.txt"), "AZURE-OTTER\n"),
      writeFile(join(attachments, "note.pdf"), notePdf()),
    ]);

    await step("spawn", startAgent, true);
    const init = (await step("initialize", initialize, true))!;
    if (init.protocolVersion !== acp.PROTOCOL_VERSION) throw new Error("Unsupported protocol version " + init.protocolVersion);
    const session = (await step("session/new", () => connection.newSession(dirParams), true))!;
    const sessionId = session.sessionId;
    const caps = init.agentCapabilities;
    const replyLine = (answer: string) => answer.trim().split(/\r?\n/).filter((line) => line.trim() !== canary).join("\n").trim();
    const fileNames = async () => (await readdir(cwd)).filter((name) => /^n\d+\.txt$/.test(name)).sort();

    async function prompt(content: acp.ContentBlock[]) {
      const offset = updates.length;
      const { stopReason } = await connection.prompt({ sessionId, prompt: content });
      const turn = updates.slice(offset).filter((update) => update.sessionId === sessionId);
      const answer = turn.flatMap(({ update }) =>
        update.sessionUpdate === "agent_message_chunk" && update.content.type === "text" ? [update.content.text] : [],
      ).join("");
      return { stopReason, answer, updateCount: turn.length };
    }

    async function recoveryPrompt(question: string) {
      recoveryToolActivity = false;
      try {
        const answer = await prompt([text(question)]);
        return { ...answer, toolActivity: recoveryToolActivity };
      } finally {
        recoveryToolActivity = undefined;
      }
    }

    await step("canary", async () => {
      const answer = await prompt([text("只回复 OK")]);
      return { ...answer, lastLineMatches: answer.answer.trim().split(/\r?\n/).at(-1) === canary };
    });

    let config = session.configOptions ?? [];
    const configStart = updates.length;
    for (const category of ["model", "thought_level"]) {
      await step("config/" + category, async () => {
        const option = config.find((item) => item.category === category && item.type === "select");
        if (!option || option.type !== "select") return { skipped: "no advertised selector" };
        const next = option.options.flatMap((item) => "options" in item ? item.options : [item])
          .find((item) => item.value !== option.currentValue);
        if (!next) return { skipped: "no alternate value", current: option.currentValue };
        const response = await connection.setSessionConfigOption({ sessionId, configId: option.id, value: next.value });
        config = response.configOptions;
        const selected = config.find((item) => item.id === option.id);
        return {
          previous: option.currentValue, requested: next.value, response,
          responseMatches: selected?.type === "select" && selected.currentValue === next.value,
        };
      });
    }
    await step("config/model-self-report", async () => {
      const answer = await prompt([text("你现在是什么模型？当前推理强度是什么？如果无法确认，请直说。")]);
      const configUpdates = updates.slice(configStart).filter(({ update }) => update.sessionUpdate === "config_option_update");
      return { ...answer, configUpdates };
    });

    const writePrompt = [text("只在当前目录创建 probe.txt，内容为 hello。")];
    for (const policy of ["deny", "allow"] as const) {
      permission = policy;
      await step("permission/" + policy, async () => {
        if (policy === "allow") await rm(join(cwd, "probe.txt"), { force: true });
        const before = permissionRequests;
        const answer = await prompt(writePrompt);
        const contents = await readFile(join(cwd, "probe.txt"), "utf8").catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return null;
          throw error;
        });
        return {
          ...answer, requests: permissionRequests - before,
          contents, exists: contents !== null, contentMatches: contents?.trimEnd() === "hello",
        };
      });
    }

    let atCancel: string[] | undefined;
    const cancelResult = await step("cancel", async () => {
      permission = "hold";
      const timer = new AbortController();
      const started = performance.now();
      try {
        const turn = prompt([text("从 1 数到 300，每数一个数先在当前目录创建一个空文件 n<数字>.txt。")]);
        const early = await Promise.race([turn, delay(2_000, null, { signal: timer.signal })]);
        if (early) return { ...early, sent: false, reason: "prompt finished before cancel", files: await fileNames() };
        permission = "cancelled";
        const cancelledPermissions = pendingPermissions.size;
        cancelPermissions();
        // Allow ACP to queue the permission replies before sending the cancel notification.
        await delay(0);
        const sentAt = performance.now();
        await connection.cancel({ sessionId });
        const answer = await turn;
        const stoppedAt = performance.now();
        atCancel = await fileNames();
        return {
          ...answer, sent: true, cancelledPermissions, files: atCancel,
          sentAfterMs: Math.round(sentAt - started), stopAfterCancelMs: Math.round(stoppedAt - sentAt),
        };
      } finally {
        timer.abort();
        permission = "deny";
        cancelPermissions();
      }
    });
    if (cancelResult?.sent && atCancel) {
      const expected = atCancel;
      await step("cancel/follow-up", async () => {
        const answer = await prompt([text("你刚才的计数任务做到哪了？根据对话记忆回答，别读取目录。第一行只输出计数任务中成功创建的 n<数字>.txt 文件名组成的 JSON 字符串数组。")]);
        const namesLine = replyLine(answer.answer).split(/\r?\n/, 1)[0];
        let fileMatch: boolean | null = null;
        try {
          const recalled: unknown = JSON.parse(namesLine);
          if (Array.isArray(recalled) && recalled.every((name) => typeof name === "string")) {
            fileMatch = JSON.stringify([...recalled].sort()) === JSON.stringify(expected);
          }
        } catch { /* Raw answer and ground truth remain in the trace. */ }
        return { ...answer, expected, filesAfterFollowUp: await fileNames(), fileMatch, recallsProgress: fileMatch === true && expected.length > 0 };
      });
    }

    const digitsPrompt = text("图中四位数字是什么？只输出这四位数字。");
    async function attachment(name: string, content: acp.ContentBlock[], expected: string, file?: string) {
      attachmentRead = file ? join(attachments, file) : undefined;
      try {
        await step(name, async () => {
          const answer = await prompt(content);
          return { ...answer, expected, matches: replyLine(answer.answer) === expected };
        });
      } finally {
        attachmentRead = undefined;
      }
    }
    if (caps?.promptCapabilities?.image) {
      await attachment("attachment/image", [digitsPrompt, image(embedded.png)], embedded.value);
    } else trace.push({ step: "attachment/image", skipped: "image capability not advertised" });
    const notePrompt = text("读取附件中的暗号，只输出暗号。");
    await attachment("attachment/link-txt", [notePrompt, resource("note.txt", "text/plain")], "AZURE-OTTER", "note.txt");
    await attachment("attachment/link-pdf", [notePrompt, resource("note.pdf", "application/pdf")], "COBALT-HERON", "note.pdf");
    await attachment("attachment/link-png", [digitsPrompt, resource("linked.png", "image/png")], linked.value, "linked.png");
    await attachment("attachment/tool-png", [text("打开 attachments/tool.png，只输出图中的四位数字。")], opened.value, "tool.png");
    if (caps?.promptCapabilities?.image) {
      trace.push({ step: "attachment/big-png", width: 1920, height: 1080, bytes: large.length });
      await step("attachment/big-png", () => prompt([text("请用一句话描述这张图。"), image(large)]));
    } else trace.push({ step: "attachment/big-png", skipped: "image capability not advertised" });

    if (caps?.sessionCapabilities?.resume == null && !caps?.loadSession) {
      trace.push({ step: "recovery", skipped: "neither resume nor load advertised" });
    } else {
      recovery = true;
      const marker = randomBytes(16).toString("hex");
      const seeded = await step("recovery/seed", async () => {
        const answer = await recoveryPrompt("本会话暗号是 " + marker + "。记住它，不调用工具，不写文件，只回复 OK。");
        return { stopReason: answer.stopReason, acknowledged: replyLine(answer.answer) === "OK", toolActivity: answer.toolActivity };
      }, true);
      await step("stop-before-recovery", stopAgent, true);
      await step("spawn-after-recovery", startAgent, true);
      const restarted = (await step("recovery/initialize", async () => {
        const response = await initialize();
        return { protocolVersion: response.protocolVersion, agentInfo: response.agentInfo, agentCapabilities: response.agentCapabilities };
      }, true))!;
      if (restarted.protocolVersion !== acp.PROTOCOL_VERSION) throw new Error("Restarted agent protocol version changed");
      const useResume = restarted.agentCapabilities?.sessionCapabilities?.resume != null;
      if (!useResume && !restarted.agentCapabilities?.loadSession) {
        trace.push({ step: "recovery", skipped: "restarted agent advertised neither resume nor load" });
      } else {
        const before = updates.length;
        const recovered = await step(useResume ? "session/resume" : "session/load", async () => {
          const params = { ...dirParams, sessionId };
          if (useResume) await connection.resumeSession(params);
          else await connection.loadSession(params);
          return { replayedUpdates: updates.slice(before).filter((notice) => notice.sessionId === sessionId).length };
        });
        if (recovered) await step("recovery/recall", async () => {
          const answer = await recoveryPrompt("根据本会话之前的对话，只回复我们约定的暗号，不调用任何工具。");
          const matches = replyLine(answer.answer) === marker;
          return {
            stopReason: answer.stopReason, matches,
            seeded: seeded?.acknowledged, toolActivity: answer.toolActivity,
            confirmed: matches && seeded?.acknowledged === true && !seeded.toolActivity && !answer.toolActivity,
          };
        });
      }
    }
  } catch (error) {
    failed = true;
    if (!recovery) trace.push({ event: "probe_stopped", error: errorEvidence(error) });
  } finally {
    await stopAgent().catch((error) => {
      failed = true;
      trace.push({ step: "cleanup/process", error: errorEvidence(error) });
    });
    await rm(cwd, { recursive: true, force: true }).catch((error) => {
      failed = true;
      trace.push({ step: "cleanup/temp-dir", error: errorEvidence(error) });
    });
    await mkdir(fixtures, { recursive: true });
    await writeFile(join(fixtures, runtime + ".ndjson"), ndjson(wire), { mode: 0o600 });
    await writeFile(join(fixtures, runtime + ".trace.ndjson"), ndjson(trace), { mode: 0o600 });
  }
  process.exitCode = failed ? 1 : 0;
}

const selected = process.argv[2];
if (!(selected && Object.hasOwn(runtimes, selected)) || process.argv.length !== 3) {
  console.error("Usage: npm run probe -- <claude|codex|google>");
  process.exitCode = 2;
} else {
  await probe(selected as keyof typeof runtimes).catch((error) => {
    console.error(redactSample(errorEvidence(error).message));
    process.exitCode = 1;
  });
}
