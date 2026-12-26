import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { chromium, webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { Store } from "../src/server/store.js";
import { remove } from "./here.js";

// Exercise the first live reply with and without a project, using a simulated agent.
const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await realpath(await mkdtemp(join(tmpdir(), "rx-first-turn-")));
process.env.CODEX_HOME = join(root, "catalog");
const cwd = join(root, "测量记录");
await mkdir(cwd);
await writeFile(join(cwd, "notes.txt"), "示例");
const store = new Store(join(root, "data"));
await store.init();
const settings = await store.settings();
settings.runtimes = settings.runtimes.filter(r => r.id === "codex");
settings.activeRuntimeId = "codex";
await store.saveSettings(settings);

const { app, runner } = await createApp({
  store, port, token: "fixture", factory: (config, emit) => ({
    alive: true, async start() { return config.id; }, async restore() { return true; }, async cancel() { }, respond() { }, kill() { },
    async prompt() { emit({ type: "text", text: "这是第一条回复。" }); return "end_turn"; }
  })
});
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });

const edge = process.argv.includes("--edge");
const browser = edge ? await chromium.launch({ channel: "msedge", timeout: 12000 }) : await webkit.launch();
try {
  for (const project of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1667, height: 922 }, ...(!edge && { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/605.1.15" }) });
    const errors: string[] = [];
    page.on("pageerror", e => { if (!/ResizeObserver loop/.test(e.message)) errors.push(e.message); });
    page.setDefaultTimeout(6000);
    await page.addInitScript(`
      localStorage.setItem("rymoux.appearance","dark");
      localStorage.setItem("rymoux.density","compact");
      localStorage.setItem("rymoux.leftWidth","238");
      localStorage.setItem("rymoux.language","zh");
      window.__TAURI_INTERNALS__={invoke:async name=>name==="choose_workspace"?${JSON.stringify(cwd)}:undefined};
 `+ await readFile("desktop/windows/shell/page.js", "utf8"));
    await page.goto(`http://127.0.0.1:${port}/?token=fixture`);
    await page.locator(".nav-row.new-chat").click();
    if (project) await page.locator(".welcome-card[title='选择工作目录']").click();
    const draft = page.locator(".pane-slot:not([hidden]) .composer textarea");
    const input = page.locator(".composer textarea:visible").first();
    await input.fill("你好");
    await input.press("Enter");
    await page.locator(".pane-slot:not([hidden])").getByText("这是第一条回复。", { exact: true }).waitFor();
    await page.getByRole("button", { name: "代码", exact: true }).click();
    await page.locator(".code-pane .code-start").waitFor();
    if (project) await page.locator(".code-tree button", { hasText: "notes.txt" }).waitFor();
    await draft.fill("草稿");
    await page.keyboard.press("Control+j");
    await page.locator(".code-pane").waitFor({ state: "hidden" });
    assert.equal(await draft.inputValue(), "草稿");
    assert.deepEqual(errors, []);
    console.log("sent first turn, opened and closed, project=" + project);
    await page.close();
  }
} finally {
  await browser.close();
  runner.close();
  server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await runner.settle();
  await remove(root);
}
