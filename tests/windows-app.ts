// The installed Windows app, from the installer to the uninstaller. Runs on GitHub's Windows machine after the installer
// is built:  node --import tsx tests/windows-app.ts <installer.exe> <folder for screenshots>
// It looks from outside only: the program, its service, the screen and what is left running. Using the page is checked on
// a real computer (docs/windows.md). It installs and removes Rymoux and its data: never run it where Rymoux is in use.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const [installer, evidence] = process.argv.slice(2).map((path) => resolve(path));
assert.ok(process.platform === "win32" && process.env.GITHUB_ACTIONS && existsSync(installer), "only on GitHub's Windows machine, with the installer");
await mkdir(evidence, { recursive: true });
const local = process.env.LOCALAPPDATA!, programs = join(local, "Programs", "Rymoux"), app = join(programs, "Rymoux.exe"), data = join(local, "Rymoux");
const step = (text: string) => console.log(`· ${new Date().toISOString().slice(14, 19)} ${text}`);
async function until(what: string, look: () => boolean | Promise<boolean>, seconds = 40) {
  for (const end = Date.now() + seconds * 1000; !await look(); await new Promise((done) => setTimeout(done, 500))) if (Date.now() > end) { screen("failure"); throw new Error("not in time: " + what); }
}
// GitHub's machine has no graphics card: while the page is drawn by the processor everything else there is slow.
const powershell = (script: string, env = {}) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8; " + script], { encoding: "utf8", timeout: 60_000, env: { ...process.env, ...env } }).trim();
/** Programs from Rymoux's folder, and web views that use its data folder. */
const running = () => powershell("Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like ($env:RYMOUX_PROGRAMS + '\\*') -or ($_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -and $_.CommandLine.Contains($env:RYMOUX_DATA)) } | ForEach-Object { \"$($_.ProcessId) $($_.Name)\" }",
  { RYMOUX_PROGRAMS: programs, RYMOUX_DATA: data }).split(/\r?\n/).filter(Boolean);
function screen(name: string) { powershell("Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location,[Drawing.Point]::Empty,$b.Size); $i.Save($env:RYMOUX_TO)", { RYMOUX_TO: join(evidence, name + ".png") }); }
const status = (path: string) => fetch("http://127.0.0.1:4317" + path, { signal: AbortSignal.timeout(3000) }).then((response) => response.status, () => 0);
const shell = () => running().find((line) => / Rymoux\.exe$/i.test(line))!.split(" ")[0];
const start = async (...args: string[]) => { spawn(app, args, { detached: true, stdio: "ignore" }).unref(); await until("the service", async () => await status("/") === 200); };
const gone = async (how: string) => { await until(how + ": nothing of Rymoux runs", () => running().length === 0, 60); step(how + "：没有残留进程"); };

step("静默安装");
assert.ok(!existsSync(data), "a clean user");
execFileSync(installer, ["/S"], { stdio: "inherit", timeout: 110_000 });
await until("the installed program", () => existsSync(app));
assert.ok(!existsSync(data), "installing makes no data folder");
const version = JSON.parse(await readFile("package.json", "utf8")).version;
const installedVersion = () => powershell("(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Rymoux').DisplayVersion");
assert.equal(installedVersion(), version);
assert.match(powershell("(Get-ItemProperty 'HKCU:\\Software\\Classes\\rymoux\\shell\\open\\command').'(default)'"), /Rymoux\.exe" "%1"$/);
assert.ok(existsSync(join(process.env.APPDATA!, "Microsoft", "Windows", "Start Menu", "Programs", "Rymoux.lnk")));

step("启动");
await start();
assert.equal(await status("/api/status"), 401, "without the page's cookie");
await until("its data", () => existsSync(join(data, "settings.json")));
await new Promise((done) => setTimeout(done, 12_000));
console.log(powershell("$a=@{}; Get-Process | ForEach-Object { $a[$_.Id]=$_.CPU }; Start-Sleep 5; Get-Process | Where-Object { $a.ContainsKey($_.Id) } | Sort-Object { $a[$_.Id]-$_.CPU } | Select-Object -First 6 | ForEach-Object { '  processor: {0:p0} {1}' -f (($_.CPU-$a[$_.Id])/5/$env:NUMBER_OF_PROCESSORS), $_.Name }"));
screen("first-start");
assert.ok(running().some((line) => /node\.exe$/i.test(line)));
await start("rymoux://message/00000000-0000-0000-0000-000000000000/00000000-0000-0000-0000-000000000000");
await until("one instance", () => running().filter((line) => / Rymoux\.exe$/i.test(line)).length === 1);

step("回收站和打开方式");
const file = join(process.env.RUNNER_TEMP!, "旧 结果.txt");
await writeFile(file, "x\n");
execFileSync(app, ["--trash-files", file], { timeout: 30_000 });
assert.ok(!existsSync(file));
assert.match(powershell("(New-Object -ComObject Shell.Application).Namespace(10).Items() | ForEach-Object { $_.Name }"), /旧 结果/);
assert.ok(Array.isArray(JSON.parse(execFileSync(app, ["--apps-for", installer.replace(/[^\\]+$/, "a.txt")], { encoding: "utf8", timeout: 30_000 }))));

// Without /F Windows asks the window to close, as its button does.
execFileSync("taskkill", ["/PID", shell()], { stdio: "ignore", timeout: 10_000 });
await gone("关闭窗口后");
step("覆盖安装保留数据并清理旧版入口");
const oldEntry = join(programs, "app", "dist", "assets", "index-CpaIW3Lg.js");
const neighbor = join(programs, "app", "dist", "assets", "index-example.js");
const settings = join(data, "settings.json");
const original = await readFile(settings);
assert.ok(!existsSync(oldEntry));
await writeFile(oldEntry, "// previous entry", { flag: "wx" });
await writeFile(neighbor, "// unrelated", { flag: "wx" });
execFileSync(installer, ["/S"], { stdio: "inherit", timeout: 110_000 });
assert.equal(installedVersion(), version);
assert.ok(!existsSync(oldEntry));
assert.equal(await readFile(neighbor, "utf8"), "// unrelated");
await unlink(neighbor);
assert.deepEqual(await readFile(settings), original);
await start();
execFileSync("taskkill", ["/F", "/PID", shell()], { stdio: "ignore", timeout: 10_000 });
await gone("外壳崩溃后");

step("卸载");
execFileSync(join(programs, "uninstall.exe"), ["/S"], { stdio: "inherit", timeout: 60_000 });
await until("the program is gone", () => !existsSync(app), 60);
assert.ok(existsSync(join(data, "settings.json")), "the data stays");
console.log("windows-app: all passed");
process.exit(0);
