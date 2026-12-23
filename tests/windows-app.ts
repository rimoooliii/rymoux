// The installed Windows app, from the installer to the uninstaller. Runs on GitHub's Windows machine after the installer
// is built:  node --import tsx tests/windows-app.ts <installer.exe> <folder for screenshots>
// It installs, starts and removes Rymoux and its data for the current user: never run it where Rymoux is in use.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { seed } from "./ux19-seed.js";
import { remove, repository } from "./here.js";

const [installer, evidence] = process.argv.slice(2).map((path) => resolve(path));
assert.ok(process.platform === "win32" && process.env.GITHUB_ACTIONS && existsSync(installer), "only on GitHub's Windows machine, with the installer");
await mkdir(evidence, { recursive: true });
const local = process.env.LOCALAPPDATA!, programs = join(local, "Programs", "Rymoux"), app = join(programs, "Rymoux.exe"), data = join(local, "Rymoux");
const delay = (ms: number) => new Promise((done) => setTimeout(done, ms));
// No step takes two minutes. One that does not come back (a page that stopped answering) ends the run and shows the screen.
let doing = "", watch: ReturnType<typeof setTimeout> | undefined;
const step = (text: string) => {
  console.log(`· ${new Date().toISOString().slice(14, 19)} ${text}`);
  doing = text;
  clearTimeout(watch);
  watch = setTimeout(() => { try { screen("stuck"); } catch { /* what follows says where */ } console.error(`stuck in: ${doing}\nstill running: ${running().join(", ")}`); process.exit(1); }, 120_000);
};
async function until<T>(what: string, look: () => T | Promise<T>, seconds = 30): Promise<NonNullable<Awaited<T>>> {
  for (const end = Date.now() + seconds * 1000; ;) {
    const found = await Promise.resolve().then(look).catch(() => undefined);
    if (found) return found as NonNullable<Awaited<T>>;
    if (Date.now() > end) throw new Error("not in time: " + what);
    await delay(250);
  }
}
const powershell = (script: string, env = {}) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8; " + script], { encoding: "utf8", timeout: 60_000, env: { ...process.env, ...env } }).trim();
/** What still runs of Rymoux: programs from its folder, and any that has its data folder on the command line (the web view). */
const running = () => powershell("Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and ($_.ExecutablePath -like ($env:RYMOUX_PROGRAMS + '\\*') -or ($_.CommandLine -and $_.CommandLine.Contains($env:RYMOUX_DATA) -and $_.Name -like 'msedgewebview2*') -or ($_.CommandLine -like '*fake-agent.ts*')) } | ForEach-Object { \"$($_.ProcessId) $($_.Name)\" }",
  { RYMOUX_PROGRAMS: programs, RYMOUX_DATA: data }).split(/\r?\n/).filter(Boolean);
const screen = (name: string) => powershell("Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location,[Drawing.Point]::Empty,$b.Size); $i.Save($env:RYMOUX_TO)", { RYMOUX_TO: join(evidence, name + ".png") });

let browser: Browser | undefined;
async function open(...args: string[]) {
  spawn(app, args, { detached: true, stdio: "ignore", env: { ...process.env, RYMOUX_SHELL_DEBUG_PORT: "9333" } }).unref();
  browser = await until("the web view", () => chromium.connectOverCDP("http://127.0.0.1:9333", { timeout: 2000 }), 60);
  const page = await until("Rymoux's page", () => browser!.contexts().flatMap((context) => context.pages()).find((one) => one.url().startsWith("http://127.0.0.1:4317/")), 60);
  page.setDefaultTimeout(15_000);
  console.log("  page: " + page.url());
  await page.locator(".app").waitFor();
  console.log("  the page is there");
  return page;
}
const gone = async (how: string) => { await browser?.close().catch(() => {}); await until(how + ": nothing of Rymoux runs", () => running().length === 0, 20).catch(() => { throw new Error(`${how}: still running: ${running().join(", ")}`); }); step(how + "：没有残留进程"); };
const shot = async (page: Page, name: string) => { await delay(1200); await page.screenshot({ path: join(evidence, name + ".png"), timeout: 15_000 }); console.log("  screenshot: " + name); };
/** No button of the page lies under the window's own buttons. */
async function clear(page: Page, where: string) {
  const under = await page.evaluate(() => {
    const bar = document.querySelector(".window-buttons")!.getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>(".pane-header button, .pane-header [role=tab], .sidebar-top button")].filter((one) => one.checkVisibility() && !one.closest("[inert]")).filter((one) => {
      const box = one.getBoundingClientRect();
      if (!box.width || box.right <= bar.left + 1 || box.left >= bar.right || box.top >= bar.bottom || box.bottom <= bar.top) return false;
      // One that lies behind another pane is not in the way.
      const top = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2).find((other) => !other.closest(".window-buttons"));
      return Boolean(top && one.contains(top));
    }).map((one) => one.getAttribute("aria-label") ?? one.textContent);
  });
  assert.deepEqual(under, [], "under the window's buttons: " + where);
}

try {
  step("静默安装");
  assert.ok(!existsSync(data), "a clean user");
  execFileSync(installer, ["/S"], { stdio: "inherit", timeout: 110_000 });
  await until("the installed program", () => existsSync(app));
  assert.ok(!existsSync(data), "installing makes no data folder");
  assert.match(powershell("(Get-ItemProperty 'HKCU:\\Software\\Classes\\rymoux\\shell\\open\\command').'(default)'"), /Rymoux\.exe" "%1"$/);
  assert.ok(existsSync(join(process.env.APPDATA!, "Microsoft", "Windows", "Start Menu", "Programs", "Rymoux.lnk")));

  step("首次启动：运行时检查给出各家的 Windows 安装命令");
  let page = await open();
  const checks = page.locator(".runtime-checks");
  await checks.filter({ hasText: "irm https://claude.ai/install.ps1 | iex" }).waitFor({ timeout: 60_000 });
  const guide = await checks.innerText();
  for (const command of ["npm install -g @agentclientprotocol/claude-agent-acp@", "irm https://chatgpt.com/codex/install.ps1 | iex", "irm https://antigravity.google/cli/install.ps1 | iex", "在这个系统上没有沙盒"]) assert.ok(guide.includes(command), command);
  await shot(page, "first-run");
  assert.ok(existsSync(join(data, "settings.json")), "the data is in %LOCALAPPDATA%\\Rymoux");
  await page.locator('.settings-panel button[aria-label="关闭"]').click();
  assert.equal(await page.evaluate(() => fetch("/api/status").then((response) => response.status)), 200);
  assert.equal((await fetch("http://127.0.0.1:4317/api/status")).status, 401, "without the page's cookie");
  await page.locator('.window-buttons button[aria-label="关闭"]').click();
  await gone("关闭窗口");

  step("放入虚构的会话和假 agent");
  const root = join(process.env.RUNNER_TEMP!, "rymoux 验收");
  await remove(root); await mkdir(root, { recursive: true });
  const { store, project, main } = await seed(root);
  const settings = await store.settings();
  settings.runtimes = settings.runtimes.filter(({ id }) => ["claude", "google", "deepseek"].includes(id));
  settings.activeRuntimeId = "claude";
  for (const runtime of settings.runtimes) if (runtime.command) { runtime.command = process.execPath; runtime.args = ["--import", import.meta.resolve("tsx"), repository("tests/fake-agent.ts")]; }
  await store.saveSettings(settings);
  await mkdir(join(project, "src"));
  await writeFile(join(project, "src", "levels.py"), "# 谐振子能级\r\ndef levels(n):\r\n    return [i + 0.5 for i in range(n)]\r\n\r\nprint(levels(6))\r\n");
  await writeFile(join(project, "旧 结果.txt"), "x\n");
  await remove(data);
  powershell("Copy-Item -Recurse $env:RYMOUX_FROM $env:RYMOUX_TO", { RYMOUX_FROM: join(root, "data"), RYMOUX_TO: data });

  step("新会话页、窗口按钮、字体、用词");
  page = await open();
  await page.locator('.nav-main[title="群论入门"]').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.desktop), "windows");
  await shot(page, "new-conversation");
  await clear(page, "new conversation");
  screen("screen");
  assert.equal(await page.locator(".search kbd").innerText(), "Ctrl+K");

  step("一轮对话");
  await page.locator('.nav-main[title="群论入门"]').click();
  const pane = page.locator(".pane-slot:not([hidden]) > .main");
  await pane.locator("article.assistant").last().waitFor();
  assert.ok(await page.evaluate(() => document.fonts.load('16px "Rymoux Serif"', "群论").then((fonts) => fonts.length > 0)), "Source Han Serif is there");
  const before = await pane.locator("article.assistant").count();
  await pane.locator("textarea").fill("在 Windows 上试一轮");
  await page.keyboard.press("Enter");
  await until("the reply", async () => await pane.locator("article.assistant").count() > before && (await pane.locator("article.assistant").last().innerText()).includes("done"), 60);
  await shot(page, "conversation");
  await clear(page, "conversation");
  assert.ok(running().some((line) => /node/i.test(line)), "the agent's process is seen while it runs");

  step("代码栏、运行按钮、终端");
  await page.keyboard.press("Control+j");
  await page.locator(".code-tree button", { hasText: "src" }).click();
  await page.locator(".code-tree button", { hasText: "levels.py" }).click();
  await page.locator(".cm-content").waitFor();
  await shot(page, "code-column");
  await clear(page, "code column");
  await page.keyboard.press("Control+Backquote");
  await page.locator(".terminal-view .xterm-helper-textarea").waitFor({ state: "attached" });
  await until("the prompt", async () => /PS /.test(await page.locator(".terminal-view .xterm-rows").innerText()), 30);
  await page.keyboard.type("Write-Output ((40+2).ToString() + '完成')\r");
  await until("the terminal's answer", async () => (await page.locator(".terminal-view .xterm-rows").innerText()).replace(/\s/g, "").includes("42完成"));
  await shot(page, "terminal");
  await page.locator('button[aria-label="打开协作侧栏"]').click();
  await page.locator(".side-pane.open").waitFor();
  await delay(400);
  await clear(page, "asides");
  await shot(page, "asides");

  step("设置、凭据管理器");
  await page.locator(".sidebar-foot .nav-row", { hasText: "设置" }).click({ timeout: 3000 }).catch(async () => { await page.keyboard.press("Control+b"); await page.locator(".sidebar-foot .nav-row", { hasText: "设置" }).click(); });
  await page.locator(".deepseek-settings input").fill("not-a-real-key-0123456789");
  await page.locator(".deepseek-settings button[type=submit]").click();
  await page.locator(".credential-actions", { hasText: "已存入 Windows 凭据管理器" }).waitFor();
  assert.match(powershell("cmdkey /list"), /local\.rymoux\.desktop\.deepseek/);
  await shot(page, "settings");
  await page.locator(".credential-actions button", { hasText: "清除密钥" }).click();
  await page.locator(".credential-actions", { hasText: "保存到 Windows 凭据管理器" }).waitFor();
  assert.doesNotMatch(powershell("cmdkey /list"), /local\.rymoux\.desktop\.deepseek/);
  await page.locator(".settings-tabs button", { hasText: "下派" }).click();
  await page.locator(".tier-settings").first().locator("summary").click();
  assert.ok((await page.locator(".settings-panel").innerText()).includes("在这个系统上没有沙盒"));
  await shot(page, "settings-delegation");
  await page.locator('.settings-panel button[aria-label="关闭"]').click();

  step("回收站、打开方式");
  const call = (path: string, body?: object) => page.evaluate(async ([path, body]) => { const response = await fetch(path!, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body } : undefined); return { status: response.status, body: await response.json() }; }, [`/api/sessions/${main.id}${path}`, body && JSON.stringify(body)] as [string, string | undefined]);
  assert.deepEqual((await call("/trash", { path: "旧 结果.txt" })), { status: 200, body: { ok: true } });
  assert.ok(!(await readdir(project)).includes("旧 结果.txt"));
  assert.match(powershell("(New-Object -ComObject Shell.Application).Namespace(10).Items() | ForEach-Object { $_.Name }"), /旧 结果/);
  const apps = (await call("/apps?path=" + encodeURIComponent("src/levels.py"))).body as unknown[];
  assert.ok(Array.isArray(apps));

  step("链接和单实例");
  const message = (await store.messages(main.id))[1].id;
  const instances = () => running().filter((line) => / Rymoux\.exe$/i.test(line)).length;
  await page.locator(".nav-row.new-chat").click();
  spawn(app, [`rymoux://message/${main.id}/${message}`], { stdio: "ignore" });
  await page.locator(`.pane-slot:not([hidden]) [data-message="${message}"]`).waitFor();
  await until("one instance", () => instances() === 1);

  step("Mya");
  const mya = await until("Mya's window", () => browser!.contexts().flatMap((context) => context.pages()).find((one) => one.url().includes("companion/desktop.html")));
  await mya.waitForFunction(() => document.querySelector<HTMLCanvasElement>("#mage")?.dataset.activity !== undefined);
  await mya.screenshot({ path: join(evidence, "mya.png"), omitBackground: true });
  screen("screen-with-mya");

  step("英文界面");
  await page.keyboard.press("Control+Comma");
  await page.locator(".appearance-controls select").first().selectOption("en");
  await page.locator(".settings-panel h2", { hasText: "Settings" }).waitFor();
  assert.ok((await page.locator(".settings-panel").innerText()).includes("Windows Credential Manager"));
  await shot(page, "settings-english");
  await page.locator('.settings-panel button[aria-label="Close"]').click();
  await page.locator('.window-buttons button[aria-label="Close"]').click();
  await gone("用过一轮后关闭");

  step("外壳崩溃");
  page = await open();
  await page.locator('.nav-main').first().waitFor();
  const shell = running().find((line) => / Rymoux\.exe$/i.test(line))!.split(" ")[0];
  execFileSync("taskkill", ["/F", "/PID", shell], { stdio: "ignore" });
  await gone("外壳崩溃后");

  step("卸载");
  execFileSync(join(programs, "uninstall.exe"), ["/S"], { stdio: "inherit" });
  await until("the program folder is gone", () => !existsSync(app), 60);
  assert.ok(existsSync(join(data, "settings.json")), "the data stays");
  console.log("windows-app: all passed");
} catch (error) {
  try { screen("failure"); } catch { /* the error says more */ }
  console.error("still running: " + running().join(", "));
  throw error;
} finally { await browser?.close().catch(() => {}); }
process.exit(0);
