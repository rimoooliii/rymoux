// UX19 in a real page. Run after npm run build with node --import tsx tests/ux19-webkit.ts. Search with several words,
// grouped results with typeset formulas and cards, the short note after 收藏 with 查看 and 撤销, settings whose tabs
// stay put, and the shortcuts. Screenshots go to tasks/evidence/.
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { library } from "../src/server/knowledge.js";
import { seed } from "./ux19-seed.js";

const socket = createServer();
await new Promise<void>((done) => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>((done) => socket.close(() => done()));
const root = await realpath(await mkdtemp(join(tmpdir(), "rymoux-ux19-webkit-")));
const { store, main } = await seed(root);
let finish = () => {};
const { app, runner } = await createApp({ store, port, token: "t", factory: (_, emit) => ({
  alive: true, start: async () => "native", respond() {}, kill() {}, cancel: async () => finish(),
  prompt: () => new Promise((done) => { emit({ type: "text", text: "正在想" }); finish = () => done("cancelled"); }),
}) });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
const shot = (name: string) => resolve("tasks/evidence/UX19-" + name + ".png");
try {
  const page = await browser.newPage({ viewport: { width: 1160, height: 860 } });
  page.setDefaultTimeout(8000);
  // Panels fade in: a screenshot waits until they have.
  const capture = async (name: string) => {
    await page.evaluate(() => Promise.all(document.getAnimations().filter((item) => item.effect?.getComputedTiming().iterations !== Infinity).map((item) => item.finished.catch(() => {}))));
    await page.screenshot({ path: shot(name) });
  };
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  await page.locator('.nav-main[title="群论入门"]').click();
  const pane = page.locator(".pane-slot:not([hidden]) > .main");
  await pane.locator("article.assistant").last().waitFor();

  // Search: words apart, results by conversation, three at first.
  const field = page.locator('input[aria-label="搜索会话"]');
  await page.keyboard.press("Meta+k");
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "搜索会话");
  await field.fill("群论 特征标");
  const group = page.locator(".result-group", { has: page.locator(".result-head", { hasText: "群论入门" }) });
  await group.waitFor();
  const results = page.locator('nav[aria-label="搜索结果"]');
  assert.equal(await page.locator(".result-group").count(), 1, "only the conversation about 群论");
  assert.equal(await group.locator(".result-row").count(), 3);
  assert.deepEqual((await results.locator(".result-card small b").allInnerTexts()).sort(), ["卡片 · 已核对", "卡片 · 未核对"].sort());
  const seen = await results.evaluate((node) => { const copy = node.cloneNode(true) as HTMLElement; copy.querySelectorAll(".katex").forEach((math) => math.remove()); return copy.textContent ?? ""; });
  assert.doesNotMatch(seen, /[*#|$\\]|:::|detail/, "no Markdown or TeX source: " + seen);
  assert.ok(await results.locator(".katex").count() > 0, "formulas are typeset");
  await capture("search-after");
  await group.locator(".result-more").click();
  await page.waitForFunction(() => document.querySelectorAll(".result-group .result-row").length > 3);
  const total = Number(await group.locator(".result-head > small").innerText());
  assert.equal(await group.locator(".result-row").count(), total);
  await group.locator(".result-row", { hasText: "怎么用特征标分解表示" }).click();
  await pane.locator(".message.located", { hasText: "怎么用特征标分解表示" }).waitFor();
  await results.locator(".result-card", { hasText: "S₃ 特征标表" }).click();
  const panel = page.locator('[role="dialog"][aria-label="收藏"]');
  await panel.locator("h3", { hasText: "S₃ 特征标表" }).waitFor();
  await panel.locator('button[aria-label="关闭收藏"]').click();
  await field.fill("");

  // 收藏: a short note, no window; 撤销 takes the card back, 查看 opens it.
  const collect = async () => {
    await pane.locator("article.assistant .katex").last().click();
    await page.locator(".selection-quote button", { hasText: /^收藏$/ }).click();
    await page.locator(".toast", { hasText: "已收藏" }).waitFor();
  };
  await collect();
  assert.equal(await page.locator(".modal").count(), 0, "no window after collecting");
  assert.equal((await library(store)).cards.length, 3);
  await capture("collect-after");
  await page.locator(".toast button", { hasText: "撤销" }).click();
  for (let i = 0; i < 40 && (await library(store)).cards.length > 2; i++) await page.waitForTimeout(50);
  assert.equal((await library(store)).cards.length, 2);
  await collect();
  await page.locator(".toast button", { hasText: "查看" }).click();
  await panel.waitFor();
  assert.equal(await page.locator(".toast").count(), 0);
  await panel.locator('button[aria-label="关闭收藏"]').click();
  assert.doesNotMatch(await page.locator("body").innerText(), /知识库/);

  // Settings: one size, the tabs in one place.
  await page.locator(".sidebar-foot .nav-row", { hasText: "设置" }).click();
  const settings = page.locator(".settings-panel");
  const places = [];
  for (const tab of ["常规", "回复", "下派", "运行时", "高级"]) {
    await page.locator(".settings-tabs button", { hasText: tab }).click();
    if (tab === "下派") await page.locator(".tier-summary").first().waitFor();
    const [box, tabs] = [await settings.boundingBox(), await page.locator(".settings-tabs").boundingBox()];
    places.push(JSON.stringify([box, tabs]));
    if (tab === "常规" || tab === "下派") await capture("settings-" + (tab === "常规" ? "general" : "delegation") + "-after");
  }
  assert.equal(new Set(places).size, 1, "the same place on every tab: " + places.join("\n"));
  const body = page.locator(".settings-body");
  await page.locator(".settings-tabs button", { hasText: "下派" }).click();
  await page.locator(".tier-summary").first().waitFor();
  assert.ok(await body.evaluate((node) => { node.scrollTop = 9999; return node.scrollTop > 0; }), "long tabs scroll inside");
  // Under a panel the window's shortcuts do nothing.
  await page.keyboard.press("Meta+b");
  assert.equal(await page.locator(".app.sidebar-hidden").count(), 0);
  await settings.locator('button[aria-label="关闭"]').click();

  // Shortcuts: ⌘B left, ⌘. right, ⌘⇧] and ⌃Tab to the next conversation, ⌘⇧I the model menu, ⌘G the next match.
  await page.keyboard.press("Meta+b");
  await page.locator(".app.sidebar-hidden").waitFor();
  await page.keyboard.press("Meta+b");
  await page.locator(".app:not(.sidebar-hidden)").waitFor();
  await page.keyboard.press("Meta+.");
  await page.locator(".side-pane.open").waitFor();
  await page.keyboard.press("Meta+;");
  await page.waitForFunction(() => document.querySelectorAll(".side-tab-pane:not([hidden]) .side-tab").length === 2);
  await page.keyboard.press("Meta+.");
  await page.locator(".side-pane:not(.open)").waitFor({ state: "attached" });
  const selected = () => page.locator(".nav-row.session.selected .nav-main").getAttribute("title");
  const before = await selected();
  await page.keyboard.press("Meta+Shift+BracketRight");
  await page.waitForFunction((title) => document.querySelector(".nav-row.session.selected .nav-main")?.getAttribute("title") !== title, before);
  await page.keyboard.press("Control+Shift+Tab");
  await page.waitForFunction((title) => document.querySelector(".nav-row.session.selected .nav-main")?.getAttribute("title") === title, before);
  await page.keyboard.press("Meta+Shift+i");
  await page.locator(".menu.model-menu").waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+f");
  await pane.locator(".find-bar input").fill("特征标");
  await page.waitForFunction(() => /^1\/\d+/.test(document.querySelector(".find-count")?.textContent ?? ""));
  await page.keyboard.press("Meta+g");
  await page.waitForFunction(() => /^2\//.test(document.querySelector(".find-count")?.textContent ?? ""));
  await page.keyboard.press("Escape");
  // Esc: a menu closes first; then the reply stops.
  await pane.locator('textarea[aria-label="消息"]').fill("继续");
  await page.keyboard.press("Enter");
  await pane.locator(".send.stop").waitFor();
  await page.locator(".nav-row.session.selected").hover();
  await page.locator(".nav-row.session.selected .nav-more").click();
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });
  assert.ok(runner.isRunning(main.id), "Esc closed the menu only");
  await pane.locator('textarea[aria-label="消息"]').focus();
  await page.keyboard.press("Escape");
  await pane.locator(".send:not(.stop)").waitFor();
  assert.equal((await store.messages(main.id)).at(-1)?.status, "cancelled");
  console.log("UX19 WebKit passed");
} finally {
  await browser.close();
  runner.close();
  server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
