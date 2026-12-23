// NEB1 in a real page. Run after npm run build with node --import tsx tests/neb1-webkit.ts.
// The nebula behind a new conversation: it covers the main column only and takes no clicks, names its source, rests
// when the window is not in front or motion is reduced, fades after the first message and is let go when leaving.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { webkit, type Page } from "playwright";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import { nebulae } from "../src/web/nebulae/list.js";

const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await mkdtemp(join(tmpdir(), "rymoux-neb1-"));
const store = new Store(join(root, "data"));
await store.init();
const settings = await store.settings();
settings.runtimes = settings.runtimes.filter(r => r.id === "claude");
settings.activeRuntimeId = "claude";
for (const runtime of settings.runtimes) { runtime.command = process.execPath; runtime.args = ["--import", import.meta.resolve("tsx"), resolve("tests/fake-agent.ts")]; }
await store.saveSettings(settings);
const old = await store.create({ title: "群论入门" }, "claude");
await store.append(old.id, record("user", "特征标是什么"));
await store.append(old.id, record("assistant", "表示矩阵的迹。", { runtimeId: "claude", status: "complete" }));
const { app, runner } = await createApp({ store: new Store(join(root, "data")), port, token: "t" });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
// Counts the drawing contexts that are still held.
const count = () => {
  const made: WebGL2RenderingContext[] = [], original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: Parameters<typeof original>) {
    const context = original.apply(this, args);
    if (args[0] === "webgl2" && context) made.push(context as WebGL2RenderingContext);
    return context;
  } as typeof original;
  Object.assign(window, { held: () => made.filter((context) => !context.isContextLost()).length, made: () => made.length });
};
const held = (page: Page) => page.evaluate(() => (window as unknown as { held: () => number }).held());
async function open(how: { reducedMotion?: "reduce"; plain?: boolean } = {}) {
  const page = await browser.newPage({ viewport: { width: 1160, height: 820 }, reducedMotion: how.reducedMotion });
  page.setDefaultTimeout(10000);
  await page.addInitScript("globalThis.__name = (value) => value");
  await page.addInitScript(count);
  if (how.plain) await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = (() => null) as never; });
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  await page.locator('.nav-main[title="群论入门"]').waitFor();
  return page;
}
const moving = '.nebula canvas[data-state="moving"]', resting = '.nebula canvas[data-state="still"]';
try {
  await Promise.all([
    (async () => {
      const page = await open();
      await page.locator("article.assistant").first().waitFor();
      assert.equal(await page.locator(".nebula").count(), 0, "a conversation has none");
      await page.locator(".new-chat").click();
      await page.locator(moving).waitFor();
      // The main column only, under everything, and no clicks.
      const box = (await page.locator(".nebula").boundingBox())!, main = (await page.locator("main.main").filter({ visible: true }).boundingBox())!;
      assert.deepEqual(box, main);
      assert.ok(box.x >= 200, "not under the sidebar");
      assert.equal(await page.evaluate(() => { const box = document.querySelector(".nebula")!.getBoundingClientRect(); return document.elementFromPoint(box.x + 60, box.y + 200)?.closest(".nebula") === null; }), true);
      assert.equal(await page.locator(".welcome img").count(), 0);
      // The credit, word for word, always in sight and leading to the official page.
      const now = await page.evaluate(() => localStorage.getItem("rymoux.nebula")), nebula = nebulae.find((item) => item.id === now)!;
      const credit = page.locator(".nebula-credit");
      for (const part of [nebula.name.zh, nebula.credit, nebula.licence, "由 Rymoux 做粒子化处理"]) assert.ok((await credit.innerText()).includes(part), part);
      assert.equal(await credit.locator("a").first().getAttribute("href"), nebula.source);
      // Rests in the background, goes on in front.
      await page.evaluate(() => { Object.defineProperty(document, "hasFocus", { configurable: true, value: () => false }); window.dispatchEvent(new Event("blur")); });
      await page.locator(resting).waitFor();
      await page.evaluate(() => { delete (document as { hasFocus?: unknown }).hasFocus; window.dispatchEvent(new Event("focus")); });
      await page.locator(moving).waitFor();
      // Another one each time.
      await page.locator(".new-chat").click();
      await page.waitForFunction((last) => localStorage.getItem("rymoux.nebula") !== last, now);
      await page.locator(moving).waitFor();
      assert.equal(await held(page), 1);
      // To another conversation: gone at once, and the graphics memory with it.
      await page.locator('.nav-main[title="群论入门"]').click();
      await page.locator(".nebula").waitFor({ state: "detached" });
      assert.equal(await held(page), 0);
      // A side conversation has none.
      await page.locator('button[aria-label="打开协作侧栏"]').filter({ visible: true }).click();
      await page.locator(".side-session").waitFor();
      assert.equal(await page.locator(".nebula").count(), 0);
      // The first message: it fades behind the conversation, then goes.
      await page.locator(".new-chat").click();
      await page.locator(moving).waitFor();
      const input = page.locator("main.main").filter({ visible: true }).locator('textarea[aria-label="消息"]').first();
      await input.fill("你好");
      await input.press("Enter");
      await page.locator("article.user", { hasText: "你好" }).waitFor();
      assert.equal(await page.locator(".nebula").count(), 1, "still fading");
      await page.locator(".nebula").waitFor({ state: "detached" });
      assert.equal(await held(page), 0);
      // In and out thirty times: never more than one held.
      for (let round = 0; round < 30; round++) {
        await page.locator(".new-chat").click();
        await page.locator(moving).waitFor();
        assert.ok(await held(page) <= 1);
        await page.locator('.nav-main[title="群论入门"]').click();
        await page.locator(".nebula").waitFor({ state: "detached" });
      }
      assert.equal(await held(page), 0);
      await page.close();
    })(),
    (async () => {
      const page = await open({ reducedMotion: "reduce" });
      await page.locator(".new-chat").click();
      await page.locator(resting).waitFor();
      await page.close();
    })(),
    (async () => {
      const page = await open({ plain: true });
      await page.locator(".new-chat").click();
      await page.locator(".welcome h1").waitFor();
      await page.locator(".nebula").waitFor({ state: "detached" });
      assert.equal(await page.locator('[role="alert"]').count(), 0);
      await page.close();
    })(),
  ]);
  console.log("NEB1 WebKit passed");
} finally {
  await browser.close();
  runner.close();
  server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await runner.settle();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
