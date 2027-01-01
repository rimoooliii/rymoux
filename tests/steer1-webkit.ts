// STEER1 in a real page: something said while a reply is running reaches the agent at once. Writing and thinking break
// off; a tool at work is let finish, or broken off too on request; from another conversation, with a picture, and from
// the side panel as well. Run after npm run build with node --import tsx tests/steer1-webkit.ts. The content is made up.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import type { RunEvent, Runtime } from "../src/server/types.js";

const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await mkdtemp(join(tmpdir(), "rymoux-steer1-"));
await mkdir("tasks/evidence", { recursive: true });
const store = new Store(join(root, "data"));
await store.init();
const talk = async (title: string, parentId?: string) => { const meta = await store.create({ title, ...(parentId && { parentId }) }, "claude"); await store.append(meta.id, record("user", "先说说" + title)); await store.append(meta.id, record("assistant", "好。", { runtimeId: "claude", status: "complete" })); return meta; };
const weather = await talk("天气小程序"), others = ["菜园", "池塘", "书架", "灯塔", "风车"];
await talk("配色", weather.id);
for (const title of others) await talk(title);

/** What the agent was asked, and the turns it is at: each can be ended, or go on with an event. */
const asked: string[] = [], given: number[] = [];
type Turn = { request: string; emit: (event: RunEvent) => void; end: (how: string) => void; cut: boolean };
const turns: Turn[] = [];
const { app, runner } = await createApp({ store, port, token: "t", factory: (config, emit): Runtime => {
  let current: Turn | undefined;
  return { alive: true, async start() { return config.id; }, async restore() { return true; }, respond() {}, kill() {},
    async cancel() { if (current) { current.cut = true; current.end("cancelled"); } },
    async prompt(_id, input) {
      const request = input.text.split("<request>\n").at(-1)!.split("\n</request>")[0].split("\n").filter((line) => !/^\[(?:你的上一条回复|附件)/.test(line)).join("\n");
      asked.push(request); given.push(input.attachments.length);
      if (!/^(?:写|跑|想)/.test(request)) { emit({ type: "text", text: "收到：" + request }); return "end_turn"; }
      if (request.startsWith("写")) emit({ type: "text", text: "先搭页面的框架，再接数据。页面分三块：顶部是搜索框，中间是今天的天气，" });
      if (request.startsWith("跑")) emit({ type: "tool", id: "t" + asked.length, title: "npm test", status: "in_progress", command: "npm test" });
      const how = await new Promise<string>((end) => { turns.push(current = { request, emit, end, cut: false }); });
      current = undefined;
      return how;
    } };
} });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => { if (!/ResizeObserver loop completed/.test(String(error))) throw error; });
  const shot = async (name: string) => { await page.waitForTimeout(350); await page.screenshot({ path: `tasks/evidence/STEER1-${name}.jpg`, type: "jpeg", quality: 80 }); };
  const go = async (title: string) => { await page.locator(`.nav-main[title="${title}"]`).click(); await page.locator(`.nav-row.selected .nav-main[title="${title}"]`).waitFor(); await box.waitFor(); };
  const pane = page.locator(".pane-slot:not([hidden]) > .main"), box = pane.locator("textarea"), side = page.locator(".side-pane.open");
  const note = pane.locator(".editing-message", { hasText: "正在运行的工具一结束就送到" });
  const until = async (what: string, done: () => boolean) => { for (let i = 0; i < 160 && !done(); i++) await page.waitForTimeout(50); assert.ok(done(), what + ": " + JSON.stringify(asked)); };
  const answered = (text: string) => pane.locator("article.assistant", { hasText: "收到：" + text }).waitFor();
  /** Starts a turn that goes on until it is ended. */
  const begin = async (request: string) => { await box.fill(request); await page.keyboard.press("Enter"); await until(request, () => turns.at(-1)?.request === request); await pane.locator(".send.stop").waitFor(); await page.waitForTimeout(150); return turns.at(-1)!; };
  const tell = async (text: string) => { await box.fill(text); await page.keyboard.press("Enter"); };
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  await go("天气小程序");

  // While it writes: it stops in the middle and answers this.
  const writing = await begin("写七天天气页");
  assert.equal(await box.getAttribute("placeholder"), "正在回复，随时可以插话…");
  assert.equal(await pane.locator('button[aria-label="马上告诉它"]').count(), 0, "nothing written yet");
  await box.fill("图标用 SVG"); await pane.locator('button[aria-label="马上告诉它"]').waitFor(); await shot("writing");
  const from = Date.now(); await page.keyboard.press("Enter");
  await answered("图标用 SVG");
  assert.ok(Date.now() - from < 3000, "at once: " + (Date.now() - from));
  assert.ok(writing.cut);
  await pane.locator(".turn-status", { hasText: "停在这里，先看你的新消息" }).waitFor();
  assert.deepEqual([await box.inputValue(), await note.count()], ["", 0]);
  assert.deepEqual((await pane.locator("article").evaluateAll((all) => all.slice(-4).map((node) => node.classList.contains("user") ? "user" : "assistant"))), ["user", "assistant", "user", "assistant"]);
  await shot("answered");

  // While it thinks, with a picture.
  const thinking = await begin("想想配色");
  await box.fill("像这张图");
  await pane.locator('input[type="file"]').setInputFiles({ name: "sky.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
  await pane.locator(".composer .attachments .file").waitFor();
  await box.press("Enter"); await answered("像这张图");
  assert.deepEqual([thinking.cut, given.at(-1)], [true, 1]);

  // While a tool runs: when that has ended, and not before.
  const testing = await begin("跑一遍测试");
  await tell("跑完把失败的列出来"); await note.waitFor(); await shot("tool");
  await page.waitForTimeout(400);
  assert.deepEqual([testing.cut, await box.inputValue()], [false, "跑完把失败的列出来"]);
  testing.emit({ type: "tool", id: "t" + asked.length, title: "npm test", status: "completed" });
  // The request begins like those that go on, so it is ended here.
  await until("after the tool", () => asked.at(-1) === "跑完把失败的列出来"); turns.at(-1)!.end("end_turn");
  await pane.locator(".send.stop").waitFor({ state: "detached" });
  assert.ok(testing.cut);

  // Not waiting for it, calling it off, changing it, and stopping.
  const long = await begin("跑很久的任务");
  await tell("先停一下"); await note.waitFor();
  await note.locator("button", { hasText: "取消" }).click(); await note.waitFor({ state: "detached" });
  await box.press("Enter"); await note.waitFor(); await box.press("End"); await page.keyboard.type("吧"); await note.waitFor({ state: "detached" });
  assert.ok(!long.cut && !asked.includes("先停一下吧"));
  await box.press("Enter"); await note.locator("button", { hasText: "立刻打断" }).click(); await answered("先停一下吧");
  assert.ok(long.cut);
  await begin("跑另一个任务"); await tell("不用跑了"); await note.waitFor();
  await pane.locator(".send.stop").click(); await answered("不用跑了");

  // From another conversation by then, and after its pane has gone and come back: once.
  const away = await begin("跑后台任务"); await tell("我去看别的了"); await note.waitFor();
  for (const title of others) await go(title);
  await go("天气小程序"); await note.waitFor(); await page.waitForTimeout(300);
  for (const title of others) await go(title);
  away.emit({ type: "tool", id: "t" + asked.length, title: "npm test", status: "failed" });
  await until("sent out of sight", () => asked.includes("我去看别的了")); await page.waitForTimeout(500);
  assert.equal(asked.filter((text) => text === "我去看别的了").length, 1);
  await go("天气小程序"); await answered("我去看别的了"); await page.waitForTimeout(400);
  assert.equal(await box.inputValue(), "");

  // In the side panel too.
  await page.keyboard.press("Meta+."); const aside = side.locator("textarea").filter({ visible: true }); await aside.waitFor();
  await aside.fill("写配色说明"); await aside.press("Enter"); await until("the aside", () => turns.at(-1)!.request === "写配色说明"); await side.locator(".send.stop").waitFor();
  await aside.fill("只要两种颜色"); await aside.press("Enter");
  await side.locator("article.assistant", { hasText: "收到：只要两种颜色" }).waitFor();
  assert.ok(turns.at(-1)!.cut);
  console.log("STEER1 WebKit: ok");
} finally {
  await browser.close();
  for (const { end } of turns) end("cancelled");
  runner.close(); server.close();
  await rm(root, { recursive: true, force: true });
}
