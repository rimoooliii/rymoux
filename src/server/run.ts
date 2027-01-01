// The run button: the user's own command for a file, run in the working folder as a terminal would, its output streamed to
// the code column. Rymoux only suggests a command (the agent's last one that worked); it runs what the user confirmed.
import { spawn, type ChildProcess, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { codeFile } from "./codeFiles.js";
import { agentEnv } from "./acp.js";
import type { Message } from "./types.js";
import { sep } from "node:path";
import { walk } from "./workspace.js";
import { system } from "../system/index.js";

export type RunLine = { out: string } | { exit: number | null; stopped: boolean; ms: number; files: string[] };

/** An agent's command as the user would type it: without its shell wrapper, the change into this folder, and rx. */
export function plainCommand(command: string, root: string) {
  let line = system.unwrap(command.trim());
  const cd = /^cd (['"]?)([^'"]+?)\1 *&& *([\s\S]+)$/.exec(line);
  if (cd && system.key(cd[2].replace(/[\\/]+$/, "")) === system.key(root)) line = cd[3];
  return line.replace(/^(?:\S*\/)?rx +/, "").replaceAll(root + sep, "").trim();
}
/** The latest command an agent of this conversation ran successfully on the file, else the usual one for its kind. */
export function suggestCommand(messages: Message[], root: string, path: string) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  for (const { tools } of messages.toReversed()) for (const { command, status } of tools?.toReversed() ?? []) {
    if (!command || status !== "completed") continue;
    const line = plainCommand(command, root);
    if (!line.includes("\n") && line.replaceAll(sep, "/").split(/[\s'"=]/).some((word) => word === path || word === name || word.endsWith("/" + name)) && !/^(?:cat|sed|head|tail|less|grep|rg|ls|wc|git|diff|chmod|touch|rm|mv|cp)\b/.test(line)) return line;
  }
  const extension = (/\.(\w+)$/.exec(name)?.[1] ?? "").toLowerCase();
  const runner = extension === "py" ? system.python(root) : system.runners[extension];
  return runner && runner + " " + system.quote(path);
}

/** Every file with when it changed; the result files of a run are those that are new or changed after it. */
export async function outputs(root: string, ignore: (path: string) => boolean = () => false) {
  const files = new Map<string, number>();
  await walk(root, async (path, _size, _mode, mtime) => {
    if (!codeFile.test(path) && !path.split("/").some((part) => part.startsWith(".")) && !ignore(path)) files.set(path, mtime);
    return files.size < 30_000;
  });
  return files;
}

export class Runs {
  private active = new Map<string, { child?: ChildProcess; stopped: boolean }>();
  running(session: string) { return this.active.has(session); }
  /** Runs `command` and streams its output as JSON lines, ending with how it went. A page that goes away stops it. */
  start(session: string, root: string, command: string, ignore: (path: string) => boolean, finished: (files: string[], before: Map<string, number>) => Promise<unknown>, watch: { accept(path: string): boolean; close(): void }) {
    const started = Date.now(), encoder = new TextEncoder();
    const run: { child?: ChildProcess; stopped: boolean } = { stopped: false };
    // Taken at once: a second click finds it running.
    this.active.set(session, run);
    return new ReadableStream<Uint8Array>({
      start: async (controller) => {
        try {
          const send = (line: RunLine) => { try { controller.enqueue(encoder.encode(JSON.stringify(line) + "\n")); } catch { /* the page is gone; cancel() stops the run */ } };
          const before = await outputs(root, ignore);
          if (run.stopped) { send({ exit: null, stopped: true, ms: 0, files: [] }); try { controller.close(); } catch { /* cancelled */ } return; }
          const { file, args, options, env } = system.run(command);
          const child = run.child = spawn(file, args, { ...options, cwd: root, shell: false, stdio: ["ignore", "pipe", "pipe"], env: { ...agentEnv(), PYTHONUNBUFFERED: "1", ...env } }) as ChildProcessByStdio<null, Readable, Readable>;
          let waiting = "", timer: ReturnType<typeof setTimeout> | undefined;
          const flush = () => { clearTimeout(timer); timer = undefined; if (waiting) send({ out: waiting }); waiting = ""; };
          for (const stream of [child.stdout, child.stderr]) {
            stream.setEncoding("utf8");
            // A program that prints without end must not fill the page: between two sends only the last part counts.
            stream.on("data", (text: string) => { waiting = (waiting + text).slice(-100_000); timer ??= setTimeout(flush, 80); });
          }
          const exit = await new Promise<number | null>((resolve) => {
            child.once("error", (error) => { waiting += error.message + "\n"; resolve(127); });
            child.once("close", (code) => resolve(code));
          });
          flush();
          const files = [...await outputs(root, ignore)].filter(([path, mtime]) => before.get(path) !== mtime && watch.accept(path)).sort((a, b) => b[1] - a[1]).map(([path]) => path).slice(0, 50);
          if (exit === 0) await finished(files, before);
          send({ exit, stopped: run.stopped, ms: Date.now() - started, files });
          try { controller.close(); } catch { /* cancelled */ }
        } finally { watch.close(); this.active.delete(session); }
      },
      cancel: () => { this.stop(session); },
    });
  }
  stop(session: string) {
    const run = this.active.get(session);
    if (!run) return;
    if (run.child) system.stopRun(run.child, run.stopped);
    run.stopped = true;
  }
  close() { for (const session of this.active.keys()) this.stop(session); }
}
