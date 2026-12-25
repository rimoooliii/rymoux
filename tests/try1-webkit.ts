// TRY1 in a real page, from using Rymoux for a small project: a zoomed plot (curves cut off by its frame) shows without a
// blank half; the changes of a turn open at the code, not at a picture's source; the names of open files can be read; and
// something added while a reply is running goes out when that has ended, wherever the user is by then. Run after npm run
// build with node --import tsx tests/try1-webkit.ts. The content is made up.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import type { Runtime } from "../src/server/types.js";

const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await mkdtemp(join(tmpdir(), "rymoux-try1-")), project = join(root, "tunnel");
await mkdir(project); await mkdir("tasks/evidence", { recursive: true });
const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="684pt" height="540pt" viewBox="0 0 684 540"><rect width="684" height="540" fill="#fff"/>${body}</svg>\n`;
const curve = Array.from({ length: 6000 }, (_, i) => `L ${72 + i * 0.1} ${Math.round(320 + 1500 * Math.exp(-i / 300))}`).join("\n");
const pictures = {
  // As Matplotlib draws a zoomed plot: the curve starts far below the page and is cut by the frame.
  "scan.svg": svg(`<g clip-path="url(#frame)"><path d="M 72 1820\n${curve}" fill="none" stroke="#08696b" stroke-width="3"/></g><path d="M72 40H680V500H72Z" fill="none" stroke="#333"/><text x="300" y="30" font-size="20">共振附近</text><defs><clipPath id="frame"><rect x="72" y="40" width="608" height="460"/></clipPath></defs>`),
  // Drawn past its page with nothing to cut it, or cut only further out: that part must still show.
  "low.svg": svg(`<path d="M 72 40 L 600 1000" stroke="#a33" stroke-width="4"/>`),
  "wide.svg": svg(`<g clip-path="url(#far)"><path d="M 72 40 L 2000 400" stroke="#a33" stroke-width="4"/></g><defs><clipPath id="far"><rect x="0" y="0" width="1000" height="540"/></clipPath></defs>`),
};
const store = new Store(join(root, "data"));
await store.init();
const main = await store.create({ cwd: project, title: "势垒透射" }, "claude");
await store.append(main.id, record("user", "先说说思路")); await store.append(main.id, record("assistant", "分步傅里叶法。", { runtimeId: "claude", status: "complete" }));
const others: string[] = [];
for (const title of ["菜园", "池塘", "书架", "灯塔", "风车"]) { const { id } = await store.create({ title }, "claude"); others.push(title); await store.append(id, record("user", title)); await store.append(id, record("assistant", "好。", { runtimeId: "claude", status: "complete" })); }

const asked: string[] = [], slow: ((how: "end_turn" | "cancelled" | Error) => void)[] = [];
const { app, runner } = await createApp({ store, port, token: "t", factory: (config, emit): Runtime => ({
  alive: true, async start() { return config.id; }, async restore() { return true; }, async cancel() { slow.shift()?.("cancelled"); }, respond() {}, kill() {},
  async prompt(_id, input) {
    const request = input.text.split("<request>\n").at(-1)!.split("\n</request>")[0];
    asked.push(request);
    if (request.startsWith("慢慢")) { const how = await new Promise<"end_turn" | "cancelled" | Error>((done) => slow.push(done)); if (how instanceof Error) throw how; if (how === "end_turn") emit({ type: "text", text: "想好了。" }); return how; }
    if (request === "写脚本") {
      await writeFile(join(project, "barrier.py"), "V0, a = 1.0, 1.2\nprint(V0 * a)\n"); await writeFile(join(project, "scan.py"), "from barrier import V0\n");
      await writeFile(join(project, "2026-12-24-transmission-against-energy.md"), "# 透射率\n");
      for (const [name, text] of Object.entries(pictures)) await writeFile(join(project, name), text);
      emit({ type: "text", text: "写好了。\n\n" + Object.keys(pictures).map((name) => `![${name}](${name})`).join("\n\n") });
    } else emit({ type: "text", text: "明白了：" + request });
    return "end_turn";
  },
}) });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1420, height: 860 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(8000);
  const problems: string[] = [];
  page.on("pageerror", (error) => { if (!/ResizeObserver loop completed/.test(String(error))) problems.push(String(error)); });
  const shot = async (name: string) => { await page.waitForTimeout(400); await page.screenshot({ path: `tasks/evidence/TRY1-${name}.jpg`, type: "jpeg", quality: 80 }); };
  const go = async (title: string) => { await page.locator(`.nav-main[title="${title}"]`).click(); await page.locator(`.nav-row.selected .nav-main[title="${title}"]`).waitFor(); await box.waitFor(); };
  const pane = page.locator(".pane-slot:not([hidden]) > .main"), box = pane.locator("textarea"), code = page.locator(".code-pane"), side = page.locator(".side-pane.open");
  const note = pane.locator(".editing-message", { hasText: "这一轮结束后发送" });
  const until = async (what: string, done: () => boolean) => { for (let i = 0; i < 160 && !done(); i++) await page.waitForTimeout(50); assert.ok(done(), what + ": " + JSON.stringify(asked)); };
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  await go("势垒透射");

  // ---- the pictures
  await box.fill("写脚本"); await page.keyboard.press("Enter");
  await pane.locator("img.figure-preview").nth(2).waitFor(); await page.waitForTimeout(600);
  const shape = (name: string) => page.locator(`.pane-slot:not([hidden]) img.figure-preview[alt="${name}"]`).evaluate((img: HTMLImageElement) => img.naturalWidth / img.naturalHeight);
  assert.ok(Math.abs(await shape("scan.svg") - 684 / 540) < 0.01, "as large as its page: " + await shape("scan.svg"));
  assert.ok(await shape("low.svg") < 0.8, "grown downwards: " + await shape("low.svg"));
  assert.ok(Math.abs(await shape("wide.svg") - 1000 / 540) < 0.1, "grown as far as it is cut: " + await shape("wide.svg"));
  await pane.locator('img[alt="scan.svg"]').scrollIntoViewIfNeeded(); await shot("picture");

  // ---- what the turn changed
  await pane.locator(".turn-changes", { hasText: /^改动$/ }).click();
  const row = (name: string) => side.locator(".change-row", { hasText: name });
  await side.locator(".diff-line", { hasText: "V0, a = 1.0, 1.2" }).waitFor();
  assert.deepEqual(await Promise.all(["barrier.py", "scan.py", "scan.svg", "low.svg"].map((name) => row(name).getAttribute("aria-expanded"))), ["true", "true", "false", "false"]);
  assert.equal(await side.locator(".diff-line", { hasText: "<svg" }).count(), 0);
  await shot("changes");
  await row("scan.svg").click(); await side.locator(".diff-line", { hasText: "<svg" }).first().waitFor();
  await page.keyboard.press("Meta+.");

  // ---- the names of the open files
  await page.keyboard.press("Meta+j");
  const file = (name: string) => code.locator(".code-tree .tree-row", { hasText: name });
  await file("barrier.py").waitFor();
  for (const name of ["barrier.py", "scan.py", "scan.svg", "2026-12-24-transmission-against-energy.md"]) { if (!await file(name).count()) await page.keyboard.press("Meta+o"); await file(name).click(); await code.locator('[role=tab][aria-selected="true"]', { hasText: name }).waitFor(); }
  await page.waitForTimeout(300);
  const tabs = await code.locator("[role=tab]").evaluateAll((nodes) => { const strip = nodes[0].parentElement!.getBoundingClientRect(); return nodes.map((node) => { const at = node.getBoundingClientRect(), stem = node.querySelector(".tab-stem")!;
    return { name: node.querySelector<HTMLElement>(".side-tab-label")!.innerText, cut: stem.scrollWidth > stem.clientWidth, at: [at.left, at.right, strip.left, strip.right].map(Math.round), inside: at.left >= strip.left && at.right <= strip.right + 1 }; }); });
  assert.deepEqual(tabs.map(({ name, cut }) => [name, cut]), [["barrier.py", false], ["scan.py", false], ["scan.svg", false], ["2026-12-24-transmission-against-energy.md", true]]);
  await shot("tabs-long");
  assert.ok(tabs[3].inside, "the one in front is in view: " + JSON.stringify(tabs));
  await code.locator("[role=tab]", { hasText: "scan.svg" }).evaluate((node: HTMLElement) => node.click()); await code.locator(".pdf-page img, .picture img").first().waitFor();
  await shot("tabs");
  await page.keyboard.press("Meta+j"); await code.waitFor({ state: "detached" });

  // ---- a word added during a reply
  const send = async (text: string) => { await box.fill(text); await page.keyboard.press("Enter"); await pane.locator(".send.stop").waitFor(); await until("the agent is at it", () => slow.length > 0 && asked.at(-1) === text); };
  await send("慢慢想");
  assert.equal(await pane.locator('button[aria-label="这一轮结束后发送"]').count(), 0, "nothing written yet");
  await box.fill("图里的字大一点"); await pane.locator('button[aria-label="这一轮结束后发送"]').waitFor();
  await page.keyboard.press("Enter"); await note.waitFor(); await shot("queued");
  assert.equal(await box.inputValue(), "图里的字大一点");
  // Changed or called off, it waits for another Enter.
  await box.press("End"); await page.keyboard.type("些"); await note.waitFor({ state: "detached" });
  await pane.locator('button[aria-label="这一轮结束后发送"]').click(); await note.waitFor();
  await note.locator("button", { hasText: "取消" }).click(); await note.waitFor({ state: "detached" });
  await box.press("Enter"); await note.waitFor();
  assert.ok(!asked.includes("图里的字大一点些"));
  slow.shift()!("end_turn");
  await until("sent once the reply had ended", () => asked.at(-1) === "图里的字大一点些");
  await pane.locator("article.assistant", { hasText: "明白了：图里的字大一点些" }).waitFor();
  assert.deepEqual([await box.inputValue(), await note.count()], ["", 0]);
  // Stopped or failed: not sent, and still there.
  for (const end of ["stop", "fail"]) {
    await send("慢慢想" + end); await box.fill("留在这里" + end); await page.keyboard.press("Enter"); await note.waitFor();
    if (end === "stop") await pane.locator(".send.stop").click(); else slow.shift()!(new Error("虚构的错误"));
    await pane.locator(".send.stop").waitFor({ state: "detached" }); await note.waitFor({ state: "detached" }); await page.waitForTimeout(300);
    assert.deepEqual([await box.inputValue(), asked.some((text) => text.startsWith("留在这里"))], ["留在这里" + end, false]);
  }
  // Out of sight, and long enough that its pane is gone; from a side conversation too.
  await send("慢慢想远处"); await box.fill("我去看别的了"); await page.keyboard.press("Enter"); await note.waitFor();
  await page.keyboard.press("Meta+;"); const aside = side.locator("textarea").filter({ visible: true }); await aside.waitFor(); await aside.fill("慢慢看"); await page.keyboard.press("Enter"); await side.locator(".send.stop").filter({ visible: true }).waitFor();
  await until("both are running", () => slow.length === 2);
  await aside.fill("侧栏也补一句"); await page.keyboard.press("Enter"); await side.locator(".editing-message", { hasText: "这一轮结束后发送" }).filter({ visible: true }).waitFor();
  for (const title of others) await go(title);
  for (const done of slow.splice(0)) done("end_turn");
  await until("both went out", () => asked.some((text) => text.startsWith("我去看别的了")) && asked.some((text) => text.startsWith("侧栏也补一句")));
  await page.waitForTimeout(600);
  await go("势垒透射"); await pane.locator("article.user", { hasText: "我去看别的了" }).waitFor(); await page.waitForTimeout(500);
  assert.equal(await box.inputValue(), "", "sent, so no longer a draft");
  assert.equal(asked.filter((text) => text.startsWith("我去看别的了")).length, 1);
  // Gone and back again before it went out: the pane that is there then sends it, once.
  await send("慢慢想回来"); await box.fill("我回来了"); await page.keyboard.press("Enter"); await note.waitFor();
  for (const title of others) await go(title);
  await go("势垒透射"); await note.waitFor(); await page.waitForTimeout(500);
  assert.equal(await box.inputValue(), "我回来了");
  slow.shift()!("end_turn");
  await pane.locator("article.assistant", { hasText: "明白了：我回来了" }).waitFor();
  assert.deepEqual([await box.inputValue(), asked.filter((text) => text === "我回来了").length], ["", 1]);
  assert.deepEqual(problems, []);
  console.log("TRY1 WebKit: ok");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
  for (const done of slow.splice(0)) done("cancelled");
  server.close();
  runner.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await runner.settle();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
