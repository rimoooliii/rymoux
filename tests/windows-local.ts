// Exercise a built x64 shell and its bundled service without running the installer.
// node --import tsx tests/windows-local.ts [extracted installer folder]   (close other Rymoux instances first).
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, type Browser, type Page } from "playwright";
import { record, Store } from "../src/server/store.js";
import { remove, repository } from "./here.js";

const release = process.argv[2] ? resolve(process.argv[2]) : repository("desktop/windows/target/release");
const program = join(release, "Rymoux.exe");
assert.equal(process.platform, "win32");
assert.ok(existsSync(program) && existsSync(join(release, "app/src/server/index.mjs")), "Build the Windows bundle first");
function onlyTestWindow() {
  const inUse = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "if (Get-Process -Name Rymoux -ErrorAction SilentlyContinue) { Write-Output 'busy' }"], { windowsHide: true, encoding: "utf8" });
  assert.equal(inUse.trim(), "", "Another Rymoux is already open. Its window must be left alone.");
}
async function port(requested = 0) {
  const socket = createServer();
  await new Promise<void>((ready, reject) => socket.once("error", reject).listen(requested, "127.0.0.1", ready));
  const address = socket.address() as AddressInfo;
  await new Promise<void>(ready => socket.close(() => ready()));
  return address.port;
}
async function until<T>(label: string, read: () => Promise<T | undefined>) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const result = await read();
    if (result !== undefined) return result;
    await delay(150);
  }
  throw new Error("Timed out waiting for " + label);
}
onlyTestWindow();
// The shell grants window commands only to the two origins in capabilities/page.json.
const service = await port(4337);
const root = await realpath(await mkdtemp(join(tmpdir(), "rymoux-local-window-")));
const data = join(root, "fixture"), cwd = join(root, "光学样本");
const origin = "http://127.0.0.1:" + service;
const draftText = "核对新读数";
const sideText = "记录镜片编号";
const file = join(cwd, "lens.js");
async function exercise(verify: (page: Page) => Promise<void>, close: "button" | "system" = "button") {
  onlyTestWindow();
  const debug = await port();
  const child = spawn(program, [], { cwd: release, windowsHide: true, stdio: "ignore", env: {
    ...process.env, RYMOUX_SHELL_DATA: data, RYMOUX_SHELL_PORT: String(service), CODEX_HOME: join(root, "catalog"),
    WEBVIEW2_USER_DATA_FOLDER: join(data, "webview"),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=" + debug,
  } });
  let browser: Browser | undefined;
  try {
    const endpoint = "http://127.0.0.1:" + debug;
    await until("the isolated WebView2", async () => {
      assert.equal(child.exitCode, null, "test shell exited at startup");
      const pages = await fetch(endpoint + "/json/list").then(response => response.json() as Promise<{ url: string }[]>).catch(() => []);
      if (pages.some(target => target.url.startsWith(origin + "/"))) return true;
    });
    // WebView2 lists the target while it is still navigating from the shell's start page.
    const attached = browser = await chromium.connectOverCDP(endpoint, { timeout: 10_000, noDefaults: true });
    const page = await until("the attached Rymoux page", async () =>
      attached.contexts().flatMap(context => context.pages()).find(tab => tab.url().startsWith(origin + "/")));
    page.setDefaultTimeout(12_000);
    await page.locator(".window-buttons").waitFor();
    assert.equal(attached.contexts().flatMap(context => context.pages()).length, 1, "legacy settings must only open the main WebView");
    assert.deepEqual(await page.evaluate(() => {
      const bridge = (window as typeof window & { webkit: { messageHandlers: object } }).webkit;
      return Object.keys(bridge.messageHandlers).sort();
    }), ["chooseWorkspace", "droppedFiles", "language"]);
    assert.equal((await fetch(origin)).status, 200);
    assert.equal((await fetch(origin + "/api/sessions")).status, 401);
    await verify(page);
    assert.equal(child.exitCode, null);
    if (close === "button") await page.locator(".window-buttons button").last().click({ noWaitAfter: true });
    else {
      // WM_CLOSE to this fixture's own HWND, without sending keys to the user's focused window.
      assert.ok(child.pid);
      execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
        "$p = Get-Process -Id $env:RYMOUX_FIXTURE_PID -ErrorAction Stop; if ($p.Path -ne $env:RYMOUX_FIXTURE_EXE -or !$p.CloseMainWindow()) { exit 1 }"],
        { windowsHide: true, env: { ...process.env, RYMOUX_FIXTURE_PID: String(child.pid), RYMOUX_FIXTURE_EXE: program } });
    }
    await until("normal shell exit", async () => child.exitCode ?? undefined);
    assert.equal(child.exitCode, 0);
    await until("the service to stop", async () => await fetch(origin).then(() => undefined, () => true));
    await until("the test WebView2 to stop", async () => await fetch(endpoint + "/json/version").then(() => undefined, () => true));
    assert.ok(existsSync(join(data, ".window-state.json")), "the test layout must be stored with the fixture");
  } finally {
    await browser?.close().catch(() => {});
    if (child.exitCode === null && child.pid) {
      child.kill();
      await until("test cleanup", async () => child.exitCode !== null || child.signalCode !== null ? true : undefined);
    }
  }
}
try {
  await mkdir(cwd);
  await writeFile(file, "let focus = 1");
  const store = new Store(data);
  await store.init();
  const settings = await store.settings();
  for (const runtime of settings.runtimes) runtime.command = "rymoux-fixture-missing";
  await store.saveSettings(settings);
  // Upgrade from a profile that previously opened a second WebView on startup.
  await writeFile(join(data, "shell.json"), JSON.stringify({ language: "zh", mya_visible: true }));
  const session = await store.create({ cwd, title: "镜片焦距" }, "claude");
  await store.append(session.id, record("user", "记录焦距。"));
  await store.append(session.id, record("assistant", "请核对读数。", { status: "complete", runtimeId: "claude", files: ["lens.js"] }));
  const other = await store.create({ cwd, title: "校准记录" }, "claude");
  await store.append(other.id, record("user", "稍后复核。"));
  const draft = (page: Page) => page.locator(".pane-slot:not([hidden]) .composer textarea");
  const line = (page: Page) => page.locator(".code-pane .cm-content .cm-line").first();
  await exercise(async page => {
    await page.locator('.nav-main[title="镜片焦距"]').click();
    await page.evaluate(() => {
      localStorage.setItem("rymoux.appearance", "dark");
      localStorage.setItem("rymoux.density", "compact");
      localStorage.setItem("rymoux.leftWidth", "238");
    });
    await draft(page).fill(draftText);
    await page.getByRole("button", { name: "代码", exact: true }).click();
    await page.locator(".code-tree button", { hasText: "lens.js" }).waitFor();
    await page.waitForFunction(key => JSON.parse(localStorage.getItem(key) ?? "{}").code?.open, "rymoux.place." + session.id);
  });
  await exercise(async page => {
    await page.locator(".code-pane .code-start").waitFor();
    assert.equal(await draft(page).inputValue(), draftText);
    await mkdir("tasks/evidence/WIN8", { recursive: true });
    await page.screenshot({ path: "tasks/evidence/WIN8/restored-empty.png", animations: "disabled" });
    await page.keyboard.press("Control+j");
    await page.locator(".code-pane").waitFor({ state: "hidden" });
    await page.locator(".file-row", { hasText: "lens.js" }).click();
    await line(page).click();
    await page.keyboard.press("End");
    await page.keyboard.insertText("5");
    await draft(page).fill(draftText);
  });
  assert.equal(await readFile(file, "utf8"), "let focus = 15");
  await exercise(async page => {
    await page.waitForFunction(text => document.querySelector<HTMLTextAreaElement>(".pane-slot:not([hidden]) .composer textarea")?.value === text, draftText);
    await line(page).waitFor();
    assert.equal(await line(page).textContent(), "let focus = 15");
    await page.screenshot({ path: "tasks/evidence/WIN6/window-reopen.png", animations: "disabled" });
    await writeFile(file, "let focus = 16");
    await line(page).click();
    await page.keyboard.press("End");
    await page.keyboard.insertText("0");
    await page.locator(".code-status.conflict").waitFor();
    await page.locator(".window-buttons button").last().click();
    await page.locator(".toast.error", { hasText: "lens.js" }).waitFor();
    assert.equal(await readFile(file, "utf8"), "let focus = 16");
    assert.equal(await draft(page).inputValue(), draftText);
    await page.screenshot({ path: "tasks/evidence/WIN6/window-conflict.png", animations: "disabled" });
    await page.locator(".code-notice button", { hasText: "用别处的" }).click();
    await page.locator(".code-status.saved").waitFor();
    await page.keyboard.press("Control+Semicolon");
    await page.locator(".side-pane.open .side-tab-pane:not([hidden]) .composer textarea").fill(sideText);
  }, "system");
  await exercise(async page => {
    await page.waitForFunction(text => document.querySelector<HTMLTextAreaElement>(".side-pane.open .side-tab-pane:not([hidden]) .composer textarea")?.value === text, sideText);
    assert.equal(await draft(page).inputValue(), draftText);
    assert.equal(await line(page).textContent(), "let focus = 16");
    await page.screenshot({ path: "tasks/evidence/WIN6/window-drafts.png", animations: "disabled" });
  });
  assert.equal(await readFile(file, "utf8"), "let focus = 16");
  console.log("Windows local shell: 200/401, edit, main and side drafts, close button, WM_CLOSE, restore, conflict check and clean shutdown OK");
} finally {
  await remove(root);
}
