// The terminal under the code: the user's own shell in the working folder, one per conversation. It goes on while the
// column is closed or another conversation is on screen; a page that comes back gets the recent output again.
import { fileURLToPath } from "node:url";
import type * as Pty from "node-pty";
import { system } from "../system/index.js";
import { agentEnv } from "./acp.js";

/** Where the desktop app carries the few files of node-pty it needs. */
const packaged = fileURLToPath(new URL("../../node-pty/", import.meta.url));
const kept = 200_000;
interface Shell { pty: Pty.IPty; recent: string; readers: Set<ReadableStreamDefaultController<Uint8Array>> }
export class Terminals {
  private shells = new Map<string, Shell>();
  constructor(private data: string) {}
  /** The output of the conversation's shell, started when there is none. It ends when the shell does. */
  open(session: string, cwd: string, cols: number, rows: number) {
    const encoder = new TextEncoder();
    let shell = this.shells.get(session);
    if (shell) shell.pty.resize(cols, rows);
    else {
      const { file, args, env } = system.terminal();
      const pty = system.loadPty(packaged, this.data).spawn(file, args, { name: "xterm-256color", cols, rows, cwd, env: { ...agentEnv(), TERM_PROGRAM: "Rymoux", ...env } });
      const started: Shell = shell = { pty, recent: "", readers: new Set() };
      this.shells.set(session, started);
      pty.onData((text) => {
        started.recent = (started.recent + text).slice(-kept);
        for (const reader of started.readers) reader.enqueue(encoder.encode(text));
      });
      pty.onExit(() => {
        if (this.shells.get(session) === started) this.shells.delete(session);
        for (const reader of started.readers) reader.close();
        started.readers.clear();
      });
    }
    const { recent, readers } = shell;
    let mine: ReadableStreamDefaultController<Uint8Array>;
    return new ReadableStream<Uint8Array>({
      start(controller) { mine = controller; if (recent) controller.enqueue(encoder.encode(recent)); readers.add(controller); },
      cancel() { readers.delete(mine); },
    });
  }
  opened(session: string) { return this.shells.has(session); }
  write(session: string, text: string) { this.shells.get(session)?.pty.write(text); }
  resize(session: string, cols: number, rows: number) { this.shells.get(session)?.pty.resize(cols, rows); }
  close(session: string) { this.shells.get(session)?.pty.kill(); }
  closeAll() { for (const { pty } of this.shells.values()) pty.kill(); }
}
