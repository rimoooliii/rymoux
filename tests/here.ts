// What the tests need from the system they run on.
import { execFileSync } from "node:child_process";
import { chmod, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Runner } from "../src/server/runner.js";

// A cold Agent process on Windows can take longer than vi.waitFor's polling budget.
// Wait for its actual event, bounded by the test deadline. The fixture stays paused
// until the test answers or cancels, so its snapshot also covers events already sent.
export async function waitForAgent(runner: Runner, id: string, type: "permission" | "text") {
  const current = runner.snapshot(id);
  if (!current) throw new Error("Turn ended before " + type);
  if (type === "text" ? current.text : current.permissions.length) return;
  await new Promise<void>((resolve, reject) => {
    const stop = runner.subscribe(id, event => {
      if (event.type !== type && event.type !== "turn_ended") return;
      stop();
      if (event.type === type) resolve();
      else reject(new Error("Turn ended before " + type));
    });
  });
}

export const onWindows = process.platform === "win32";
/** A file of the repository, by its path from the root. */
export const repository = (path: string) => fileURLToPath(new URL("../" + path, import.meta.url));
/** rx in development: the program and its first arguments. */
export const rx: [string, ...string[]] = onWindows
  ? [process.execPath, "--disable-warning=DEP0205", "--import", import.meta.resolve("tsx"), repository("src/server/rx.ts")] : [repository("bin/rx")];

/** A program that stands in for the desktop app: `script` is a Node module and gets the app's arguments in process.argv
 * from the third on. A real program on both systems, since the server starts it without a shell. */
export async function desktopApp(folder: string, script: string) {
  const module = join(folder, "app.mjs");
  await writeFile(module, script);
  if (!onWindows) {
    const app = join(folder, "app");
    await writeFile(app, `#!/bin/sh\nexec "${process.execPath}" "${module}" "$@"\n`);
    await chmod(app, 0o755);
    return app;
  }
  const app = join(folder, "app.exe");
  const source = `using System; using System.Diagnostics; class App { static int Main(string[] a) {
    var line = "\\"" + ${JSON.stringify(module)} + "\\""; foreach (var one in a) line += " \\"" + one + "\\"";
    var start = new ProcessStartInfo(${JSON.stringify(process.execPath)}, line) { UseShellExecute = false };
    using (var p = Process.Start(start)) { p.WaitForExit(); return p.ExitCode; } } }`;
  execFileSync(join(process.env.SystemRoot!, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-Command", "Add-Type -TypeDefinition $env:RYMOUX_SOURCE -OutputAssembly $env:RYMOUX_APP -OutputType ConsoleApplication"],
    { env: { ...process.env, RYMOUX_SOURCE: source, RYMOUX_APP: app }, stdio: "pipe" });
  return app;
}

/** Removes a test's folder; on Windows a program that has just ended may hold it for a moment. */
export const remove = (path: string) => rm(path, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
