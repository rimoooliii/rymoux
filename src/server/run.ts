// The run button: the user's own command for a file, run in the working folder as a terminal would, its output streamed to
// the code column. Rymoux only suggests a command (the agent's last one that worked); it runs what the user confirmed.
import { spawn, type ChildProcess } from "node:child_process";
import { codeFile } from "./codeFiles.js";
import { agentEnv } from "./acp.js";
import type { Message } from "./types.js";
import { walk } from "./workspace.js";
import { existsSync } from "node:fs";
import { join } from "node:path";

export type RunLine = { out: string } | { exit: number | null; stopped: boolean; ms: number; files: string[] };
const quote = (path: string) => /^[\w@%+=:,./-]+$/.test(path) ? path : "'" + path.replaceAll("'", "'\\''") + "'";
const programs: Record<string, string> = { js: "node", mjs: "node", cjs: "node", sh: "bash", bash: "bash", zsh: "zsh", jl: "julia", r: "Rscript", rb: "ruby", pl: "perl", lua: "lua", php: "php", go: "go run", swift: "swift", m: "octave", wl: "wolframscript -file", gp: "gnuplot" };

/** An agent's command as the user would type it: without its shell wrapper, the change into this folder, and rx. */
export function plainCommand(command: string, root: string) {
  let line = command.trim();
  const wrapped = /^(?:\/\S+\/)?(?:ba|z)?sh -l?i?c (['"])([\s\S]*)\1$/.exec(line);
  if (wrapped && !wrapped[2].includes(wrapped[1])) line = wrapped[2].trim();
  const cd = /^cd (['"]?)([^'"]+?)\1 *&& *([\s\S]+)$/.exec(line);
  if (cd && cd[2].replace(/\/+$/, "") === root) line = cd[3];
  return line.replace(/^(?:\S*\/)?rx +/, "").replaceAll(root + "/", "").trim();
}
/** The latest command an agent of this conversation ran successfully on the file, else the usual one for its kind. */
export function suggestCommand(messages: Message[], root: string, path: string) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  for (const { tools } of messages.toReversed()) for (const { command, status } of tools?.toReversed() ?? []) {
    if (!command || status !== "completed") continue;
    const line = plainCommand(command, root);
    if (!line.includes("\n") && line.split(/[\s'"=]/).some((word) => word === path || word === name || word.endsWith("/" + name)) && !/^(?:cat|sed|head|tail|less|grep|rg|ls|wc|git|diff|chmod|touch|rm|mv|cp)\b/.test(line)) return line;
  }
  const extension = (/\.(\w+)$/.exec(name)?.[1] ?? "").toLowerCase();
  if (extension === "py") return (["env", ".venv", "venv"].map((folder) => folder + "/bin/python").find((python) => existsSync(join(root, python))) ?? "python3") + " " + quote(path);
  return programs[extension] ? programs[extension] + " " + quote(path) : undefined;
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
  start(session: string, root: string, command: string, ignore: (path: string) => boolean, finished: (files: string[], before: Map<string, number>) => Promise<unknown>) {
    const started = Date.now(), encoder = new TextEncoder();
    const run: { child?: ChildProcess; stopped: boolean } = { stopped: false };
    // Taken at once: a second click finds it running.
    this.active.set(session, run);
    return new ReadableStream<Uint8Array>({
      start: async (controller) => {
        const send = (line: RunLine) => { try { controller.enqueue(encoder.encode(JSON.stringify(line) + "\n")); } catch { /* the page is gone; cancel() stops the run */ } };
        const before = await outputs(root, ignore);
        // A login shell, for the PATH of the user's terminal. A process group of its own, so that stopping reaches what it started.
        if (run.stopped) { this.active.delete(session); send({ exit: null, stopped: true, ms: 0, files: [] }); try { controller.close(); } catch { /* cancelled */ } return; }
        const child = run.child = spawn(process.env.SHELL ?? "/bin/zsh", ["-lc", command], { cwd: root, shell: false, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...agentEnv(), PYTHONUNBUFFERED: "1" } });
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
        this.active.delete(session);
        const files = [...await outputs(root, ignore)].filter(([path, mtime]) => before.get(path) !== mtime).sort((a, b) => b[1] - a[1]).map(([path]) => path).slice(0, 50);
        if (exit === 0) await finished(files, before);
        send({ exit, stopped: run.stopped, ms: Date.now() - started, files });
        try { controller.close(); } catch { /* cancelled */ }
      },
      cancel: () => { this.stop(session); },
    });
  }
  stop(session: string) {
    const run = this.active.get(session);
    if (!run) return;
    // Asked a second time: a program that ignored the first request is ended.
    if (run.child?.pid) try { process.kill(-run.child.pid, run.stopped ? "SIGKILL" : "SIGTERM"); } catch { /* it just ended */ }
    run.stopped = true;
  }
  close() { for (const session of this.active.keys()) this.stop(session); }
}
