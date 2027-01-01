// FIX1 in a real page. Run after npm run build with node --import tsx tests/fix1-webkit.ts.
// A long draft (text, a quoted passage, an attachment) survives switching through more than four conversations and a
// restart; the advanced settings save from what the page read; a new conversation picks its project's role before the
// first message; a delegation report shows as a compact card the reading rail skips.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { webkit, type BrowserContext } from "playwright";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";

const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await mkdtemp(join(tmpdir(), "rymoux-fix1-webkit-"));
const store = new Store(join(root, "data"));
await store.init();
const settings = await store.settings();
settings.runtimes = settings.runtimes.filter(r => ["google", "claude"].includes(r.id));
settings.activeRuntimeId = "google";
for (const runtime of settings.runtimes) {
  runtime.command = process.execPath;
  runtime.args = ["--import", import.meta.resolve("tsx"), resolve("tests/fake-agent.ts")];
}
await store.saveSettings(settings);
const names = ["会话一", "会话二", "会话三", "会话四", "会话五", "会话六"];
const ids: string[] = [];
for (const name of names) {
  const meta = await store.create({ title: name }, "google");
  await store.append(meta.id, record("user", name + "的问题"));
  await store.append(meta.id, record("assistant", name + "的回答，这里有一段可以引用的文字。", { runtimeId: "google", status: "complete" }));
  ids.push(meta.id);
}
const reported = await store.create({ title: "有报告的会话" }, "google");
await store.append(reported.id, record("user", "查一下第三章"));
await store.append(reported.id, record("assistant", "我派人去查。", { runtimeId: "google", status: "complete" }));
await store.append(reported.id, record("user", "【Rymoux · 下派结果】#d1 已结束（自动续第 1 轮，最多 5 轮）。\n```json\n{\"done\":[{\"id\":\"d1\",\"status\":\"done\",\"summary\":\"找到了出错的那一行\"}],\"pending\":[]}\n```\n全部下派项都已结束。", { origin: "delegation" }));
await store.append(reported.id, record("assistant", "是符号写反了。", { runtimeId: "google", status: "complete" }));
await store.append(reported.id, record("user", "再看第四章"));
await store.append(reported.id, record("assistant", "第四章没问题。", { runtimeId: "google", status: "complete" }));
const project = join(root, "book");
await mkdir(join(project, ".aiclient"), { recursive: true });
await writeFile(join(project, ".aiclient", "roles.json"), JSON.stringify([{ id: "reviewer", name: "审稿人", instructions: "只挑错" }]));
const attachment = join(root, "notes.txt");
await writeFile(attachment, "附件内容\n");

const token = randomBytes(32).toString("hex");
const start = async () => {
  const data = new Store(join(root, "data"));
  const created = await createApp({ store: data, port, token });
  return { ...created, store: data, server: serve({ fetch: created.app.fetch, port, hostname: "127.0.0.1" }) };
};
let running = await start();
const stop = async () => {
  running.runner.close();
  await new Promise<void>((done) => { running.server.close(() => done()); if ("closeAllConnections" in running.server) running.server.closeAllConnections(); });
};
const profile = join(root, "profile");
let context: BrowserContext = await webkit.launchPersistentContext(profile, { viewport: { width: 1160, height: 780 } });
try {
  let page = context.pages()[0] ?? await context.newPage();
  page.setDefaultTimeout(8000);
  const select = (name: string) => page.locator(`.nav-main[title="${name}"]`).click();
  const main = () => page.locator(".pane-slot:not([hidden]) > .main");
  await page.goto(`http://127.0.0.1:${port}/?token=${token}`);

  // ---- a long draft: text, a quoted passage and an attachment
  await select("会话一");
  const long = Array.from({ length: 40 }, (_, i) => `第 ${i + 1} 行：这是一段还没发出去的长草稿。`).join("\n");
  await main().locator("textarea").fill(long);
  await main().locator('input[type="file"]').setInputFiles(attachment);
  const paragraph = main().locator("article.assistant .markdown p").last();
  const box = (await paragraph.boundingBox())!;
  await page.mouse.move(box.x + 1, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 4, box.y + 10, { steps: 12 });
  await page.mouse.up();
  await page.locator('.selection-quote button', { hasText: /^引用$/ }).click();
  await main().locator(".draft-quote").waitFor();
  for (const name of names.slice(1)) await select(name);
  assert.equal(await page.locator(`.scroller[data-session-id="${ids[0]}"]`).count(), 0, "the first conversation was unmounted");
  await select("会话一");
  await page.waitForFunction((text) => document.querySelector<HTMLTextAreaElement>(".pane-slot:not([hidden]) textarea")?.value === text, long);
  assert.match(await main().locator(".attachments").innerText(), /notes\.txt/);
  assert.equal(await main().locator(".draft-quote").count(), 1);
  // Restart: the server and the page both go away.
  await page.waitForTimeout(600);
  await context.close();
  await stop();
  running = await start();
  context = await webkit.launchPersistentContext(profile, { viewport: { width: 1160, height: 780 } });
  page = context.pages()[0] ?? await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(`http://127.0.0.1:${port}/?token=${token}`);
  await select("会话一");
  await page.waitForFunction((text) => document.querySelector<HTMLTextAreaElement>(".pane-slot:not([hidden]) textarea")?.value === text, long);
  assert.match(await main().locator(".attachments").innerText(), /notes\.txt/);
  assert.equal(await main().locator(".draft-quote").count(), 1);
  // As plain data: a stored file is gone once its record is written again, and took the text with it. One that an older
  // version stored still comes back.
  const drafts = <T,>(work: "getAll" | "put", ...given: unknown[]) => page.evaluate(([work, text, key]) => new Promise<T>((resolve, reject) => {
    const open = indexedDB.open("rymoux-drafts");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const store = open.result.transaction("drafts", "readwrite").objectStore("drafts");
      const asked = work === "put" ? store.put({ text, files: [new File(["旧附件"], "old.txt", { type: "text/plain" })], quotes: [] }, key as string) : store.getAll();
      asked.onerror = () => reject(asked.error);
      asked.onsuccess = () => { resolve((work === "put" ? undefined : (asked.result as { files: { name: string; data?: unknown }[] }[]).flatMap((draft) => draft.files.map(({ name, data }) => [name, data instanceof ArrayBuffer]))) as T); open.result.close(); };
    };
  }), [work, ...given]);
  assert.deepEqual(await drafts("getAll"), [["notes.txt", true]]);
  await drafts("put", "旧版存下的草稿", ids.at(-1)!);
  await select(names.at(-1)!);
  await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>(".pane-slot:not([hidden]) textarea")?.value === "旧版存下的草稿");
  assert.match(await main().locator(".attachments").innerText(), /old\.txt/);
  await select("会话一");
  // Written on, and saved again: the file that came back is still there to be sent.
  await main().locator("textarea").press("Meta+ArrowDown");
  await main().locator("textarea").pressSequentially("再加一句。");
  await page.waitForTimeout(700);
  // Sending clears it, also for the next start.
  page.on("requestfailed", (request) => console.log("request failed:", request.method(), request.url().replace(/^.*\/api/, "/api"), request.failure()?.errorText));
  await main().locator("button.send:not([disabled])").click();
  for (let i = 0; i < 50 && (await running.store.messages(ids[0])).length < 4; i++) await page.waitForTimeout(200);
  await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>(".pane-slot:not([hidden]) textarea")?.value === "", undefined, { timeout: 20_000 })
    .catch(async (error) => { console.log("notice:", await page.locator("[role=alert], .notice, .error").allInnerTexts()); throw error; });
  const sent = (await running.store.messages(ids[0])).at(-2)!;
  assert.match(sent.content, /^> .*可以引用的文字/);
  assert.ok(sent.content.endsWith(long + "再加一句。"));
  assert.equal(sent.attachments?.[0]?.name, "notes.txt");
  assert.equal(await main().locator("textarea").inputValue(), "");
  await page.waitForTimeout(600);
  await page.reload();
  await select("会话一");
  await page.waitForTimeout(800);
  assert.equal(await main().locator("textarea").inputValue(), "");
  assert.equal(await main().locator(".draft-quote").count(), 0);
  console.log("drafts: kept across 5 switches and a restart, cleared after sending");

  // ---- the advanced settings, read whole and saved
  await page.locator(".nav-row", { hasText: "设置" }).click();
  await page.locator(".settings-tabs button", { hasText: "高级" }).click();
  const turns = page.locator(".advanced-settings label", { hasText: "最近完整轮次" }).locator("input");
  await turns.fill("4");
  await page.locator(".advanced-settings button[type=submit]").click();
  await page.waitForFunction(() => !document.querySelector(".advanced-settings"));
  assert.equal((await running.store.settings()).handoff.recentTurns, 4);
  assert.equal(await page.locator(".error, [role=alert]").filter({ hasText: "分开保存" }).count(), 0);
  console.log("settings: the advanced form saved");

  // ---- a project's own role before the first message
  await page.locator(".nav-row", { hasText: "新会话" }).click();
  // The new conversation's own pane: conversations opened before stay mounted, hidden.
  const draft = page.locator("main.main").filter({ visible: true }).filter({ has: page.locator('textarea[placeholder="今天写点什么？"]') });
  await draft.waitFor();
  await draft.locator(".folder-chip").click();
  const dialog = page.locator('form[role="dialog"]');
  await dialog.locator("input").fill(project);
  await dialog.locator("button[type=submit]").click();
  await draft.locator(".role-pill").click();
  await page.locator(".role-menu .menu-item", { hasText: "审稿人" }).click();
  await draft.locator("textarea").fill("看看第一章");
  await draft.locator("textarea").press("Enter");
  await page.waitForFunction(async () => true);
  let created;
  for (let i = 0; i < 40 && !created; i++) {
    created = (await running.store.list()).find((meta) => meta.cwd === project);
    if (!created) await page.waitForTimeout(200);
  }
  assert.ok(created && !ids.includes(created.id), "a new conversation was created");
  assert.equal(created.roleId, "reviewer");
  assert.equal((await running.store.get(ids[0]))?.cwd, undefined, "other conversations kept their folders");
  console.log("project role: chosen before the first message");

  // ---- a delegation report as a compact card; the reading rail skips it
  await select("有报告的会话");
  const card = main().locator("article.report");
  await card.waitFor();
  // Messages off screen skip layout (content-visibility), so read their text, not their rendering.
  assert.match(await card.locator(".meta").textContent() ?? "", /后台任务报告/);
  assert.match(await card.locator(".activity li").textContent() ?? "", /#d1 · 找到了出错的那一行/);
  assert.equal(await card.locator("details").getAttribute("open"), null);
  assert.equal(await main().locator("article.user").count(), 2);
  assert.equal(await main().locator(".turn-marks button").count(), 2);
  await page.screenshot({ path: resolve("tasks/evidence/FIX1-report-card.png") });
  console.log("report card: compact, folded, skipped by the rail");
  console.log("FIX1 WebKit passed");
} finally {
  await context.close();
  await stop();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
