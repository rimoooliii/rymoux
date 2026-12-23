// The Windows part of the system layer on Windows itself: starting and ending programs, the user's shell, line ends in a
// repository that converts them, names, archives and pictures. On the Mac there is nothing here to try.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { snapshotTree } from "../src/git/changes.js";
import { textPatch } from "../src/server/folders.js";
import { checkQuote } from "../src/server/delegate.js";
import { switchTo } from "../src/server/versions.js";
import { normalizePath, restore, takeSnapshot, within } from "../src/server/workspace.js";
import { windows } from "../src/system/windows.js";
import { onWindows, remove } from "./here.js";

describe.runIf(onWindows)("on Windows", () => {
  let root: string;
  beforeEach(async () => { root = await realpath(await mkdtemp(join(tmpdir(), "rymoux 系统 "))); });
  afterEach(async () => { vi.unstubAllEnvs(); await remove(root); });
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

  test("explicit CLI paths take precedence over the desktop installations", async () => {
    vi.stubEnv("PATH", root);
    for (const command of ["codex", "agy"]) {
      const file = join(root, command + ".exe");
      await writeFile(file, "");
      expect(windows.find(command)).toBe(file);
    }
  });

  test("an npm command starts its program with the arguments untouched, without a shell", async () => {
    await mkdir(join(root, "node_modules", "echo"), { recursive: true });
    await writeFile(join(root, "node_modules", "echo", "cli.js"), "console.log(JSON.stringify(process.argv.slice(2)))");
    await writeFile(join(root, "echoes.cmd"), '@ECHO off\r\nSET dp0=%~dp0\r\n"%_prog%"  "%dp0%\\node_modules\\echo\\cli.js" %*\r\n');
    await writeFile(join(root, "echoes"), "#!/bin/sh\n");
    await writeFile(join(root, "own.cmd"), "@echo off\r\necho own\r\n");
    vi.stubEnv("PATH", root + ";" + process.env.PATH);
    expect(windows.find("echoes")).toBe(join(root, "echoes.cmd"));
    expect(windows.find("own")).toBeUndefined();
    const given = ["a b", "c&calc", "%PATH%", "\"q\"", "^", "中文", ""];
    const { file, args } = windows.launch("echoes", given);
    expect(basename(file).toLowerCase()).toBe("node.exe");
    expect(JSON.parse(execFileSync(file, args, { encoding: "utf8" }))).toEqual(given);
    expect(basename(windows.launch("npm", ["--version"]).args[0])).toBe("npm-cli.js");
    expect(windows.launch("no-such-command-rymoux", ["x"])).toEqual({ file: "no-such-command-rymoux", args: ["x"] });
  });

  test("a file of the project never stands in for a program", async () => {
    await writeFile(join(root, "git.exe"), "not a program");
    const { stdout } = await new Promise<{ stdout: string }>((resolve, reject) => { const child = spawn("git", ["--version"], { cwd: root }); let stdout = ""; child.stdout.on("data", (text) => { stdout += text; }); child.once("error", reject); child.once("close", () => resolve({ stdout })); });
    expect(stdout).toMatch(/^git version/);
  });

  test("ending an agent ends everything it started", async () => {
    const script = "const { spawn } = require('node:child_process'); const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); console.log(child.pid); setInterval(() => {}, 1000)";
    const parent = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "ignore"] });
    const [line] = await once(parent.stdout!, "data"), pid = Number(String(line).trim());
    expect([alive(parent.pid!), alive(pid)]).toEqual([true, true]);
    windows.end(parent);
    await vi.waitFor(() => expect([alive(parent.pid!), alive(pid)]).toEqual([false, false]));
  });

  test("the run button's shell: UTF-8, the exit code of the last command, Chinese and spaces in a path", async () => {
    await writeFile(join(root, "脚 本.mjs"), "console.log('完成 ' + process.argv[2]); process.exitCode = Number(process.argv[3])");
    const run = (line: string) => new Promise<{ out: string; code: number | null }>((resolve) => {
      const { file, args, options } = windows.run(line), child = spawn(file, args, { ...options, cwd: root });
      let out = "";
      child.stdout!.setEncoding("utf8").on("data", (text) => { out += text; });
      child.once("close", (code) => resolve({ out, code }));
    });
    expect(await run(`node ${windows.quote("脚 本.mjs")} 好 3`)).toEqual({ out: "完成 好\n", code: 3 });
    expect(await run("node -e 0; Write-Output 中文")).toEqual({ out: "中文\r\n", code: 0 });
    expect((await run("Get-Item no-such-file")).code).toBe(1);
  });

  test("the terminal is PowerShell in the folder", async () => {
    const { file, args } = windows.terminal(), pty = windows.loadPty(join(root, "none"), root).spawn(file, args, { cols: 80, rows: 24, cwd: root, env: windows.environment() as Record<string, string> });
    let out = "";
    pty.onData((text) => { out += text; });
    pty.write("Write-Output ((40+2).ToString() + '完成'); exit\r");
    await new Promise((resolve) => pty.onExit(resolve));
    await vi.waitFor(() => expect(out).toContain("42完成"));
  });

  test("a repository that converts line ends: what is put back keeps the ends each file has", async () => {
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@x", ...args], { cwd: root, encoding: "utf8", stdio: "pipe" });
    git("init", "-q"); git("config", "core.autocrlf", "true");
    await writeFile(join(root, "lf.txt"), "one\ntwo\n"); await writeFile(join(root, "crlf.txt"), "one\r\ntwo\r\n");
    git("add", "-A"); git("commit", "-qm", "init");
    const before = await snapshotTree(root), snapshot = await takeSnapshot(root, join(root, ".git", "store"));
    const change = async () => { await writeFile(join(root, "lf.txt"), "one\nthree\n"); await writeFile(join(root, "crlf.txt"), "one\r\nthree\r\n"); };
    const now = async () => [await readFile(join(root, "lf.txt"), "utf8"), await readFile(join(root, "crlf.txt"), "utf8")];
    await change();
    // Only the changed line counts as changed, whatever the line ends.
    expect(git("diff", "--numstat", before, await snapshotTree(root)).trim().split("\n")).toEqual(["1\t1\tcrlf.txt", "1\t1\tlf.txt"]);
    await switchTo({ root }, before, ["lf.txt", "crlf.txt"]);
    expect(await now()).toEqual(["one\ntwo\n", "one\r\ntwo\r\n"]);
    await change();
    expect(await restore(snapshot, ["lf.txt", "crlf.txt"])).toEqual([]);
    expect(await now()).toEqual(["one\ntwo\n", "one\r\ntwo\r\n"]);
  });

  test("quotes and diffs of a file with CRLF", async () => {
    await writeFile(join(root, "a.txt"), "first line\r\nsecond  line\r\nthird\r\n");
    expect(await checkQuote(root, "a.txt", "2", "first line\nsecond line")).toBe(true);
    const patch = await textPatch("one\r\ntwo\r\n", "one\r\nthree\r\n");
    expect(patch.split("\n").filter((line) => /^[-+]/.test(line)).map((line) => line.trimEnd())).toEqual(["-two", "+three"]);
  });

  test("one file, however its path is spelled; and what is not in the folder", async () => {
    await mkdir(join(root, "Src")); await writeFile(join(root, "Src", "读 我.TXT"), "x");
    for (const path of ["src/读 我.txt", "SRC\\读 我.TXT", join(root, "src", "读 我.txt"), join(root, "Src", "读 我.TXT").replaceAll("\\", "/"), join(root, "x", "..", "src", "读 我.txt").toUpperCase()]) expect(normalizePath(root, path), path).toBe("Src/读 我.TXT");
    expect(normalizePath(root, "src/new.txt")).toBe("Src/new.txt");
    for (const path of ["..\\x", dirname(root), "D:\\elsewhere\\a.txt", "\\\\server\\share\\a.txt", "Src/读 我.TXT:hidden", "Src/nul", "Src./x"]) expect(normalizePath(root, path), path).toBeUndefined();
    expect(within("src/A.ts", ["SRC"])).toBe(true);
    expect(within("srcs/a.ts", ["src"])).toBe(false);
  });

  test("a path longer than 260 characters", async () => {
    const folder = join(root, ...Array.from({ length: 12 }, (_, i) => "很长的文件夹名字-" + String(i).padStart(12, "0")));
    await mkdir(folder, { recursive: true });
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@x", "-c", "core.longpaths=true", ...args], { cwd: root, encoding: "utf8", stdio: "pipe" });
    git("init", "-q"); git("config", "core.autocrlf", "false"); await writeFile(join(folder, "a.txt"), "1\n"); git("add", "-A"); git("commit", "-qm", "init");
    expect(join(folder, "a.txt").length).toBeGreaterThan(260);
    const before = await snapshotTree(root), inside = join(folder, "a.txt").slice(root.length + 1).replaceAll("\\", "/");
    await writeFile(join(folder, "a.txt"), "2\n");
    await switchTo({ root }, before, [inside]);
    expect(await readFile(join(folder, "a.txt"), "utf8")).toBe("1\n");
  });

  test("a picture for print: SVG becomes PDF, WebP or GIF becomes PNG", async () => {
    const svg = join(root, "图 1.svg");
    await writeFile(svg, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100" fill="#4f78b8"/><text x="10" y="50">中文</text></svg>');
    const printed = await windows.printSvg(svg, root);
    expect(printed?.ext).toBe(".pdf");
    const pdf = (await readFile(printed!.file)).toString("latin1");
    expect(pdf.startsWith("%PDF")).toBe(true);
    expect(pdf.match(/\/Type\s*\/Page\b/g)?.length).toBe(1);
    const gif = join(root, "a.gif"), png = join(root, "a.png");
    await writeFile(gif, Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"));
    expect(await windows.toPng(gif, png)).toBe(true);
    expect((await readFile(png)).subarray(1, 4).toString()).toBe("PNG");
  }, 60_000);

  test("folders that must never go to the Recycle Bin", () => {
    const home = "C:\\Users\\me";
    for (const path of ["C:\\", "D:\\", "C:\\Windows", "C:\\Program Files\\x", "C:\\Users", home, home + "\\Desktop", home + "\\documents", home + "\\OneDrive", home + "\\OneDrive\\Desktop", home + "\\AppData\\Local\\x", home + "\\.ssh", "C:\\data", "\\\\server\\share\\x"]) expect(windows.protectedFolder(path, home), path).toBe(true);
    for (const path of [home + "\\book", home + "\\Documents\\book", "D:\\book"]) expect(windows.protectedFolder(path, home), path).toBe(false);
  });
});
