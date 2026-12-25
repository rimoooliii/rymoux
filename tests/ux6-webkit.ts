// Run after npm run build with node --import tsx tests/ux6-webkit.ts.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";

const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await mkdtemp(join(tmpdir(), "rymoux-ux6-"));
const store = new Store(root);
await store.init();
const settings = await store.settings();
settings.runtimes = settings.runtimes.filter(r => ["google", "claude"].includes(r.id));
settings.activeRuntimeId = "google";
for (const runtime of settings.runtimes) {
  runtime.command = process.execPath;
  runtime.args = ["--import", import.meta.resolve("tsx"), resolve("tests/fake-agent.ts")];
}
await store.saveSettings(settings);
const example = String.raw`第一步，证明核正规。任取 $k\in K$、$g\in G$，则 $\varphi(gkg^{-1})=e$。`;
for (let i = 0; i < 5; i++) {
  const other = await store.create({ title: "其他会话" + i }, "google");
  await store.append(other.id, record("user", "其他问题"));
}
const session = await store.create({ title: "群表示" }, "google");
for (let i = 1; i <= 24; i++) {
  await store.append(session.id, record("user", "问题 " + i));
  await store.append(session.id, record("assistant", example, { runtimeId: "google", status: "complete" }));
}
const token = randomBytes(32).toString("hex");
const { app, runner } = await createApp({ store, port, token });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1160, height: 780 } });
  page.setDefaultTimeout(8000);
  const select = (name: string) => page.locator(`.nav-main[title="${name}"]`).click();
  const main = page.locator(".pane-slot:not([hidden]) > .main");
  const flow = main.locator(".scroller");
  await page.goto(`http://127.0.0.1:${port}/?token=${token}`);
  await select("群表示");
  const mark = main.locator(".turn-marks button").nth(8);
  await mark.hover();
  assert.match(await main.locator(".turn-preview").innerText(), /问题 9/);
  await page.mouse.move(600, 300);
  await main.locator(".turn-preview").waitFor({ state: "hidden" });
  await mark.click();
  await main.locator(".turn-marks button:nth-child(9)[aria-current]").waitFor();
  const top = await flow.evaluate(el => el.scrollTop);
  assert.ok(top > 0);
  for (let i = 0; i < 5; i++) await select("其他会话" + i);
  assert.equal(await page.locator(`.scroller[data-session-id="${session.id}"]`).count(), 0);
  await select("群表示");
  await mark.waitFor();
  assert.ok(Math.abs(await flow.evaluate(el => el.scrollTop) - top) < 2);
  const input = main.locator("textarea");
  const railHeight = () => main.locator(".turn-marks").evaluate(el => el.clientHeight);
  const expanded = await railHeight();
  assert.ok(expanded <= 240);
  await input.fill("长草稿\n".repeat(30));
  const height = () => input.evaluate(el => el.clientHeight);
  const original = await height();
  assert.ok(await railHeight() < expanded);
  const handle = main.locator(".composer-resize");
  await handle.press("ArrowDown");
  assert.ok(await height() < original);
  await handle.dblclick();
  assert.equal(await height(), original);
  // It can be pulled higher than its text, empty too (UX22), and is small again once the text is gone.
  const pull = async (up: number) => { const box = (await handle.boundingBox())!, x = box.x + box.width / 2, y = box.y + 7; await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - up, { steps: 4 }); await page.mouse.up(); };
  await input.fill("短");
  const one = await height();
  await pull(200);
  assert.ok(Math.abs(await height() - one - 200) < 2, "pulled higher than the text");
  await pull(5000);
  assert.ok(Math.abs(await height() - await page.evaluate(() => innerHeight * 0.75)) < 2, "at most three quarters of the window");
  await input.fill("");
  assert.equal(await height(), one);
  const paragraph = main.locator("article.assistant .markdown p").last();
  await flow.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await main.locator(".turn-marks button:last-child[aria-current]").waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const rect = (await paragraph.boundingBox())!;
  await page.mouse.move(rect.x + 1, rect.y + 12);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width - 5, rect.y + 12, { steps: 15 });
  assert.equal(await main.locator(".selection-quote").count(), 0);
  await page.mouse.up();
  await main.locator(".selection-quote button", { hasText: "问侧栏" }).click();
  const side = page.locator(".side-tab-pane:not([hidden])");
  assert.equal(await side.locator(".draft-quote span").textContent(), example);
  const question = side.locator("textarea");
  assert.equal(await question.inputValue(), "");
  await question.fill("为什么？");
  await question.press("Enter");
  await side.locator("article.assistant:not(.streaming)").waitFor();
  const child = (await store.list()).find(meta => meta.parentId === session.id)!;
  const turns = await store.messages(child.id);
  assert.equal(turns[0].content, "> " + example + "\n\n为什么？");
  assert.match(turns[1].content, /done/);
  console.log("UX6 WebKit passed");
} finally {
  await browser.close();
  runner.close();
  server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
