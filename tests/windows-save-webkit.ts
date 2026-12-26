// After npm run build: node --import tsx tests/windows-save-webkit.ts
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import { system } from "../src/system/index.js";
import { remove } from "./here.js";

const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await realpath(await mkdtemp(join(tmpdir(), "rymoux-save-page-")));
const first = join(root, "实验甲"), second = join(root, "实验乙"), file = "mass.js";
process.env.CODEX_HOME = join(root, "catalog");
system.turnReview = true;
await mkdir(first);
await mkdir(second);
await writeFile(join(first, file), "let mass = 2");
await writeFile(join(second, file), "let mass = 4");
const store = new Store(join(root, "data"));
const { app, runner } = await createApp({ store, port, token: "fixture", factory: () => { throw new Error("no agent expected"); } });
const { id } = await store.create({ cwd: first, title: "质量测量" }, "claude");
await store.append(id, record("user", "写一个示例"));
await store.append(id, record("assistant", "读取实验数据前，先设置质量。", { runtimeId: "claude", status: "complete", files: [file] }));
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
let release = () => {};
let browser: Awaited<ReturnType<typeof webkit.launch>> | undefined;
try {
  browser = await webkit.launch();
  // A missing editor chunk used to take the React root (including the conversation) down.
  const recovery = await browser.newPage({ viewport: { width: 1440, height: 860 }, userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/605.1.15" });
  recovery.setDefaultTimeout(7000);
  await recovery.addInitScript(() => {
    localStorage.setItem("rymoux.language", "zh");
    localStorage.setItem("rymoux.appearance", "dark");
    localStorage.setItem("rymoux.density", "compact");
    localStorage.setItem("rymoux.leftWidth", "238");
  });
  await recovery.route(/\/assets\/(CodePane|codeDocs|TerminalView)-.*\.js$/, route => route.abort());
  await recovery.goto(`http://127.0.0.1:${port}/?token=fixture`);
  await recovery.locator('.nav-main[title="质量测量"]').click();
  const unsent = recovery.locator(".pane-slot:not([hidden]) .composer textarea");
  await unsent.fill("还没发出的测量结果");
  await recovery.locator('button[title^="打开代码栏"]').click();
  await recovery.locator(".code-tree").waitFor();
  await mkdir("tasks/evidence/WIN8", { recursive: true });
  const capture = (name: string) => recovery.screenshot({ path: "tasks/evidence/WIN8/" + name + ".png", animations: "disabled" });
  await capture("open");
  await recovery.waitForFunction(key => JSON.parse(localStorage.getItem(key) ?? "{}").code?.open, "rymoux.place." + id);
  await recovery.reload();
  await recovery.locator(".code-tree").waitFor();
  await unsent.fill("还没发出的测量结果");
  await recovery.locator(".code-tree button", { hasText: file }).click();
  await recovery.locator(".code-pane .cm-line", { hasText: "let mass = 2" }).waitFor();
  await recovery.locator('.code-pane button[aria-label="终端"]').click();
  await recovery.locator('.code-pane [role="alert"]').waitFor();
  await capture("failure");
  assert.equal(await unsent.inputValue(), "还没发出的测量结果");
  await recovery.locator('.code-pane [role="alert"] button').click();
  await recovery.locator(".code-pane .cm-line", { hasText: "let mass = 2" }).waitFor();
  await capture("reopen");
  await recovery.keyboard.press("Control+j");
  await recovery.locator(".code-pane").waitFor({ state: "hidden" });
  assert.equal(await unsent.inputValue(), "还没发出的测量结果");
  await recovery.close();
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/605.1.15" });
  page.setDefaultTimeout(10000);
  const problems: string[] = [], actions: string[] = [];
  page.on("pageerror", error => { if (!/ResizeObserver loop/.test(error.message)) problems.push(error.message); });
  page.on("request", request => {
    if (request.method() === "PATCH" || /\/(run|turns|revise|trash)$/.test(request.url())) actions.push(request.method());
  });
  await page.addInitScript(`
    localStorage.setItem("rymoux.language", "zh");
    window.answers = [];
    window.__TAURI_INTERNALS__ = { invoke: async (name, args) => {
      if (name === "choose_workspace") return ${JSON.stringify(second)};
      if (name === "window_button" && args.request) window.answers.push(args);
    }};
  ` + await readFile("desktop/windows/shell/page.js", "utf8"));
  await page.goto(`http://127.0.0.1:${port}/?token=fixture`);
  await page.locator('.nav-main[title="质量测量"]').click();
  const main = page.locator(".pane-slot:not([hidden]) > .main"), code = page.locator(".code-pane");
  const editor = code.locator(".cm-content"), draft = main.locator(".composer textarea");
  const warning = main.locator(".notice.error", { hasText: file });
  const canLeave = () => page.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
  const quit = (request: number) => page.evaluate(async id => {
    const host = window as typeof window & { __rymouxQuit(n: number): Promise<void>; answers: { request: number; button: string }[] };
    await host.__rymouxQuit(id);
    return host.answers.at(-1);
  }, request);
  const open = () => main.locator(".file-row", { hasText: file }).click();
  const promptTrash = async () => {
    await code.locator(".code-tabs .side-tab", { hasText: file }).click({ button: "right" });
    await page.locator(".menu .menu-item", { hasText: "移到回收站" }).click();
    return page.locator('.dialog button[type="submit"]', { hasText: "移到回收站" });
  };
  const edit = async (value: string) => {
    await editor.locator(".cm-line", { hasText: "let mass" }).click();
    await page.keyboard.press("End");
    await page.keyboard.insertText(value);
  };
  const move = () => main.locator(".folder-chip").click();
  const pauseMove = async (fail: boolean) => {
    const hold = new Promise<void>(done => { release = done; });
    await page.route("**/api/sessions/" + id, async route => {
      await hold;
      if (fail) await route.fulfill({ status: 409, json: { error: file + " 正在使用" } });
      else await route.continue();
    }, { times: 1 });
  };
  const moving = () => page.waitForRequest(request => request.method() === "PATCH" && request.url().endsWith("/sessions/" + id));
  const shot = (name: string) => page.screenshot({ path: "tasks/evidence/WIN6/" + name + ".png", animations: "disabled", caret: "hide" });
  assert.deepEqual(await quit(1), { button: "saved", request: 1 });
  await open();
  await editor.locator(".cm-line", { hasText: "let mass = 2" }).waitFor();
  assert.equal(await canLeave(), true);
  await writeFile(join(first, file), "let mass = 4");
  await edit("0");
  await code.locator(".code-status.conflict").waitFor();
  assert.equal(await canLeave(), false);
  await code.locator(".file-run").click();
  await page.locator(".toast.error", { hasText: file }).click();
  assert.equal(await page.locator(".dialog").count(), 0);
  await draft.fill("检查数值");
  await main.locator(".send").click();
  await warning.waitFor();
  assert.equal(await draft.inputValue(), "检查数值");
  await shot("save-conflict");
  await warning.locator("button").click();
  await move();
  await warning.waitFor();
  assert.deepEqual(actions, []);
  assert.equal((await store.get(id))!.cwd, first);
  assert.equal(await readFile(join(first, file), "utf8"), "let mass = 4");
  await warning.locator("button").click();
  // The application may be closed from the tray after the editor has been put away.
  await code.locator('[aria-label="合上代码栏"]').click();
  await code.waitFor({ state: "detached" });
  assert.deepEqual(await quit(2), { button: "unsaved", request: 2 });
  await code.locator(".code-status.conflict").waitFor();
  await page.locator(".toast.error", { hasText: file }).click();
  await shot("save-quit-blocked");
  await code.locator(".code-notice button", { hasText: "用别处的" }).click();
  await code.locator(".code-status.saved").waitFor();
  assert.deepEqual(await quit(3), { button: "saved", request: 3 });

  // Closing during a folder change must wait. Cancelling that close leaves the change in progress.
  await pauseMove(true);
  const refusing = moving();
  await move();
  await refusing;
  const cancelled = quit(7);
  await page.locator("#root[inert]").waitFor({ state: "attached" });
  await page.evaluate(() => (window as typeof window & { __rymouxCancelQuit(): void }).__rymouxCancelQuit());
  await page.locator("#root[inert]").waitFor({ state: "detached" });
  const refusedQuit = quit(8);
  await page.locator("#root[inert]").waitFor({ state: "attached" });
  release();
  await cancelled;
  assert.deepEqual(await refusedQuit, { button: "unsaved", request: 8 });
  assert.equal(await page.evaluate(() => (window as typeof window & { answers: { request: number }[] }).answers.some(reply => reply.request === 7)), false);
  await warning.locator("button").click();
  assert.equal((await store.get(id))!.cwd, first);
  assert.equal(await editor.textContent(), "let mass = 4");
  assert.deepEqual(await quit(9), { button: "saved", request: 9 });
  assert.deepEqual(actions, ["PATCH"]);

  // Pause the actual PUT. The folder must remain unchanged until that save has completed.
  const paused = new Promise<void>(done => { release = done; });
  await page.route("**/code", async route => { await paused; await route.continue(); }, { times: 1 });
  const saving = page.waitForRequest(request => request.method() === "PUT" && request.url().endsWith("/code"));
  await edit("0");
  await move();
  assert.equal((await saving).postDataJSON().cwd, first);
  assert.equal(await canLeave(), false);
  assert.deepEqual(actions, ["PATCH"]);
  const resumeSave = release;
  await pauseMove(false);
  const changing = moving();
  resumeSave();
  await changing;
  const afterChange = quit(10);
  await page.locator("#root[inert]").waitFor({ state: "attached" });
  release();
  assert.deepEqual(await afterChange, { button: "saved", request: 10 });
  assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem("rymoux.place." + key) ?? "{}").code?.files ?? [], id), []);
  await main.locator(".folder-chip", { hasText: "实验乙" }).waitFor();
  await code.locator(".code-tabs .side-tab").waitFor({ state: "detached" });
  assert.equal(await readFile(join(first, file), "utf8"), "let mass = 40");
  assert.equal(await readFile(join(second, file), "utf8"), "let mass = 4");
  assert.deepEqual(actions, ["PATCH", "PATCH"]);
  assert.equal(await canLeave(), true);
  await page.reload();
  await main.locator(".folder-chip", { hasText: "实验乙" }).waitFor();
  assert.equal(await code.locator(".code-tabs .side-tab").count(), 0);
  await open();
  await editor.locator(".cm-line").first().waitFor();
  assert.equal(await editor.textContent(), "let mass = 4");
  await shot("save-new-folder");

  // Failed saves also block actions. A user-triggered retry can finish the edit.
  await page.route("**/code", route => route.fulfill({ status: 500, json: { error: "保存失败" } }), { times: 1 });
  await edit("5");
  await code.locator(".code-notice.error").waitFor();
  assert.equal(await canLeave(), false);
  await (await promptTrash()).click();
  await page.locator(".toast.error", { hasText: file }).click();
  assert.equal(await editor.textContent(), "let mass = 45");
  assert.equal(await readFile(join(second, file), "utf8"), "let mass = 4");
  await code.locator(".file-run").click();
  await page.locator(".toast.error", { hasText: file }).click();
  await draft.fill("再次检查");
  await main.locator(".send").click();
  await warning.waitFor();
  assert.deepEqual(actions, ["PATCH", "PATCH"]);
  assert.deepEqual(await quit(4), { button: "unsaved", request: 4 });
  await page.locator(".toast.error", { hasText: file }).click();
  await code.locator(".code-notice.error button").click();
  await code.locator(".code-status.saved").waitFor();
  assert.equal(await canLeave(), true);
  assert.equal(await readFile(join(second, file), "utf8"), "let mass = 45");
  // Another window changes the folder while this one is confirming a file by its relative name.
  const confirmTrash = await promptTrash();
  const moveElsewhere = async (cwd: string) => {
    const response = await page.request.patch(`http://127.0.0.1:${port}/api/sessions/${id}`, { data: { cwd } });
    assert.equal(response.status(), 200);
  };
  await moveElsewhere(first);
  const refused = page.waitForResponse(response => response.url().endsWith("/trash"));
  await confirmTrash.click();
  const response = await refused;
  assert.equal(response.request().postDataJSON().cwd, second);
  assert.equal(response.status(), 409);
  await page.locator(".toast.error", { hasText: "项目目录已变化" }).click();
  assert.equal(await readFile(join(first, file), "utf8"), "let mass = 40");
  assert.equal(await readFile(join(second, file), "utf8"), "let mass = 45");
  await moveElsewhere(second);
  // Quit during a PUT. Neither another edit nor a late draft write can slip past the reply.
  const delayed = new Promise<void>(done => { release = done; });
  await page.route("**/code", async route => { await delayed; await route.continue(); }, { times: 1 });
  const last = page.waitForRequest(request => request.method() === "PUT" && request.url().endsWith("/code"));
  await edit("6");
  await draft.fill("最后输入的草稿");
  await page.keyboard.press("Control+Semicolon");
  const side = page.locator(".side-pane.open .side-tab-pane:not([hidden]) .composer textarea");
  await side.fill("新侧栏里的草稿");
  const closing = quit(5);
  await last;
  await page.locator("#root[inert]").waitFor({ state: "attached" });
  assert.equal(await page.locator(".window-buttons button").last().evaluate(button => Boolean(button.closest("[inert]"))), false);
  release();
  assert.deepEqual(await closing, { button: "saved", request: 5 });
  assert.equal(await page.locator("#root[inert]").count(), 0);
  assert.equal(await readFile(join(second, file), "utf8"), "let mass = 456");
  const stored = (draftKey = id) => page.evaluate(key => new Promise<string | undefined>((resolve, reject) => {
    const opened = indexedDB.open("rymoux-drafts");
    opened.onsuccess = () => {
      const db = opened.result, read = db.transaction("drafts").objectStore("drafts").get(key);
      read.onsuccess = () => { db.close(); resolve(read.result?.text); };
      read.onerror = () => reject(read.error);
    };
    opened.onerror = () => reject(opened.error);
  }), draftKey);
  assert.equal(await stored(), "最后输入的草稿");
  const tab = await page.evaluate(id => JSON.parse(localStorage.getItem("rymoux.place." + id)!).side.active as number, id);
  assert.equal(await stored("side:" + id + ":" + tab), "新侧栏里的草稿");

  // Close on the composer's first paint, before it can restore the previous draft.
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector(".composer textarea")) return;
      observer.disconnect();
      void (window as typeof window & { __rymouxQuit(n: number): Promise<void> }).__rymouxQuit(6);
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  await page.waitForFunction(() => (window as typeof window & { answers: { request: number; button: string }[] })
    .answers.some(reply => reply.request === 6 && reply.button === "saved"));
  await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>(".pane-slot:not([hidden]) .composer textarea")?.value === "最后输入的草稿");
  await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>(".side-pane.open .side-tab-pane:not([hidden]) .composer textarea")?.value === "新侧栏里的草稿");
  assert.equal(await stored(), "最后输入的草稿");
  // A window without working storage must not accept a close with new unsaved text.
  await page.addInitScript(() => Object.defineProperty(window, "indexedDB", { value: undefined }));
  await page.reload();
  await draft.waitFor();
  await draft.fill("仅在输入框中的文字");
  assert.deepEqual(await quit(11), { button: "unsaved", request: 11 });
  await main.locator(".notice.error", { hasText: "草稿未能保存" }).waitFor();
  assert.equal(await draft.inputValue(), "仅在输入框中的文字");
  await shot("draft-save-blocked");
  await draft.fill("");
  assert.deepEqual(await quit(12), { button: "saved", request: 12 });
  assert.deepEqual(problems, []);
  console.log("Windows editor: conflict, failed save, move, reload and close OK");
} finally {
  release();
  await browser?.close();
  runner.close();
  server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await runner.settle();
  await remove(root);
}
