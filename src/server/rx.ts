// rx <command…>: runs a command as usual, keeps its whole output in Rymoux's data folder and prints only a summary
// (exit status, distinct errors with file and line, the last lines, the log path). Exits with the command's status.
// `rx --claude-hook` is the same summary as a Claude Code PostToolUse hook for long Bash results.
import { spawn } from "node:child_process";
import { appendFileSync, createWriteStream, mkdirSync, openSync, realpathSync, type WriteStream } from "node:fs";
import { basename, join } from "node:path";
import { randomBytes } from "node:crypto";
import { system } from "../system/index.js";
import { longOutput, plain, report, summarize } from "./compress.js";

const directory = process.env.RYMOUX_RX_DIR || join(process.env.RYMOUX_DATA_DIR || system.dataFolder(), "rx");

function openLog(command: string): { path?: string; stream?: WriteStream; error?: string } {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const name = basename(command).replace(/[^\w.-]+/g, "").slice(0, 24) || "cmd";
  const path = join(directory, `${stamp}-${name}-${randomBytes(3).toString("hex")}.log`);
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    // Opened synchronously so that a sandbox that forbids the folder is known before the command runs.
    return { path, stream: createWriteStream(path, { fd: openSync(path, "wx", 0o600) }) };
  } catch (error) {
    return { error: (error as NodeJS.ErrnoException).code ?? String(error) };
  }
}

function finish(log: { stream?: WriteStream }, footer: string) {
  return new Promise<void>((resolve) => {
    if (!log.stream) return resolve();
    log.stream.on("error", () => resolve());
    log.stream.end(footer, () => resolve());
  });
}

async function run(argv: string[]) {
  const log = openLog(argv[0]);
  let failed: string | undefined;
  log.stream?.on("error", (error) => { failed = (error as NodeJS.ErrnoException).code ?? String(error); });
  log.stream?.write(`$ ${argv.join(" ")}\n# cwd ${process.cwd()}\n# started ${new Date().toISOString()}\n\n`);
  const chunks: string[] = [];
  const started = Date.now();
  const { file, args } = system.launch(argv[0], argv.slice(1));
  const child = spawn(file, args, { stdio: ["inherit", "pipe", "pipe"], shell: false });
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding("utf8");
    stream.on("data", (text: string) => { chunks.push(text); log.stream?.write(plain(text)); });
  }
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => child.kill(signal));
  const status = await new Promise<{ code: number; label: string }>((resolve) => {
    child.once("error", (error) => {
      const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
      chunks.push((missing ? "command not found: " : "cannot run: ") + argv[0] + "\n");
      resolve({ code: missing ? 127 : 126, label: missing ? "command not found" : "cannot run" });
    });
    child.once("close", (code, signal) => resolve(signal
      ? { code: 128 + (({ SIGINT: 2, SIGKILL: 9, SIGTERM: 15 } as Record<string, number>)[signal] ?? 1), label: "killed by " + signal }
      : { code: code ?? 1, label: "exit " + (code ?? 1) }));
  });
  const seconds = (Date.now() - started) / 1000;
  await finish(log, `\n# ${status.label} after ${seconds.toFixed(1)} s\n`);
  const error = log.error ?? failed;
  // The run index lets Rymoux reuse a worker's own check run instead of repeating it. `owner` names the worker.
  if (!error) {
    try {
      appendFileSync(join(directory, "runs.jsonl"), JSON.stringify({ owner: process.env.RYMOUX_RX_OWNER ?? null, argv, cwd: realpathSync.native(process.cwd()),
        started: new Date(started).toISOString(), ended: new Date().toISOString(), exit: status.code, log: log.path }) + "\n", { mode: 0o600 });
    } catch { /* the log exists; only reuse is lost */ }
  }
  process.stdout.write(report(summarize(chunks.join("")), { exit: status.label, seconds, log: error ? undefined : log.path, logError: error }));
  process.exitCode = status.code;
}

interface BashResponse { stdout?: string; stderr?: string; interrupted?: boolean; [key: string]: unknown }
async function claudeHook() {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  const event = JSON.parse(input) as { tool_name?: string; tool_input?: { command?: string }; tool_response?: BashResponse };
  const response = event.tool_response;
  const command = event.tool_input?.command ?? "";
  if (!system.shellTools.includes(event.tool_name ?? "") || !response || typeof response.stdout !== "string" || /^\s*rx\s/.test(command)) return;
  const output = [response.stdout, response.stderr].filter(Boolean).join("\n");
  if (!longOutput(output)) return;
  const log = openLog(command.trim().split(/\s+/)[0] ?? "bash");
  await finish(log, `$ ${command}\n# cwd ${process.cwd()}\n# ${new Date().toISOString()}\n\n` + plain(output));
  const text = report(summarize(output), { exit: response.interrupted ? "interrupted" : "exit 0", log: log.error ? undefined : log.path, logError: log.error });
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: { ...response, stdout: text, stderr: "" } } }));
}

const argv = process.argv.slice(2);
if (argv[0] === "--claude-hook") await claudeHook();
else if (!argv.length || argv[0] === "--help") {
  process.stderr.write("用法：rx <命令> [参数…]\n照常执行命令，完整输出存到 Rymoux 数据目录，只打印退出码、去重后的错误、末尾几行和日志路径。\n");
  process.exitCode = 2;
} else await run(argv);
