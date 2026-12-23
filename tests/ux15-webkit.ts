// UX15 in a real page. Run after npm run build with node --import tsx tests/ux15-webkit.ts.
// A Mermaid diagram is an image in the common viewer, named after its content; a clicked formula gets the text
// selection's toolbar; Enter sends an edited message; a reply on its way shows the turning mark and a thinking word;
// the new conversation page. Screenshots go to tasks/evidence/.
import assert from "node:assert/strict";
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
const root = await mkdtemp(join(tmpdir(), "rymoux-ux15-"));
const store = new Store(join(root, "data"));
await store.init();
const settings = await store.settings();
settings.runtimes = settings.runtimes.filter(r => ["google", "claude"].includes(r.id));
settings.activeRuntimeId = "claude";
for (const runtime of settings.runtimes) { runtime.command = process.execPath; runtime.args = ["--import", import.meta.resolve("tsx"), resolve("tests/fake-agent.ts")]; }
await store.saveSettings(settings);
const project = join(root, "test");
await (await import("node:fs/promises")).mkdir(project, { recursive: true });
for (const title of ["单摆周期练习", "光的折射小结"]) {
  const other = await store.create({ title, cwd: project }, "claude");
  await store.append(other.id, record("user", title));
}
const meta = await store.create({ title: "群论入门" }, "claude");
await store.append(meta.id, record("user", "画一下解题路线"));
await store.append(meta.id, record("assistant", "路线如下：\n\n```mermaid\nflowchart TD\n  A[乘法表] --> B[提取生成元关系]\n  B --> C[共轭类]\n  C --> D[正规子群]\n  A2[坐标变换] --> B2[函数表示矩阵] --> C2[特征标] --> D2[约化公式]\n```\n\n其中 $\\chi(g)=\\operatorname{tr}D(g)$ 是特征标。", { runtimeId: "claude", status: "complete" }));
await store.append(meta.id, record("user", "再解释一下特征标"));
await store.append(meta.id, record("assistant", "native-1:done", { runtimeId: "claude", status: "cancelled" }));
const { app, runner } = await createApp({ store: new Store(join(root, "data")), port, token: "t" });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1160, height: 860 } });
  page.setDefaultTimeout(10000);
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  await page.locator('.nav-main[title="群论入门"]').waitFor();
  await page.locator(".nav-row", { hasText: "新会话" }).click();
  const welcome = page.locator("main.main").filter({ visible: true }).locator(".welcome");
  assert.match(await welcome.locator("h1").innerText(), /好|夜深了/);
  // The folder card picks the folder; then the folder's latest conversations are offered.
  await page.locator(".welcome-card", { hasText: "工作目录" }).click();
  await page.locator('form[role="dialog"] input').fill(project);
  await page.locator('form[role="dialog"] button[type=submit]').click();
  await page.locator(".welcome-card", { hasText: "光的折射小结" }).waitFor();
  assert.match(await welcome.locator(".welcome-line").innerText(), /在 test 里，今天写点什么？/);
  await page.waitForTimeout(600);
  await page.screenshot({ path: resolve("tasks/evidence/UX16-welcome.png") });
  await page.locator('.nav-main[title="群论入门"]').click();
  const main = page.locator(".pane-slot:not([hidden]) > .main");
  // Several mounted conversations each have the delegation button: one panel opens, under the visible one.
  await page.locator('.nav-main[title="单摆周期练习"]').click();
  await page.locator('.nav-main[title="群论入门"]').click();
  await main.locator('button[aria-label="下派活动"]').click();
  await page.locator(".activity-panel").first().waitFor();
  await page.waitForTimeout(200);
  assert.equal(await page.locator(".activity-panel").count(), 1);
  const anchor = (await main.locator('button[aria-label="下派活动"]').boundingBox())!;
  const panelBox = (await page.locator(".activity-panel").boundingBox())!;
  assert.ok(panelBox.y >= anchor.y + anchor.height && panelBox.x > 300, "under its button, not in the window's corner");
  await page.screenshot({ path: resolve("tasks/evidence/UX16-activity.png") });
  await main.locator('button[aria-label="下派活动"]').click();
  await page.locator(".activity-panel").waitFor({ state: "detached" });
  // The diagram is an image named after its first nodes, opened in the common viewer.
  const figure = main.locator(".image-figure").first();
  await figure.locator("img").waitFor();
  // Labels are SVG text, not HTML in foreignObject: an <img> draws them.
  const svgText = await figure.locator("img").evaluate((img: HTMLImageElement) => fetch(img.src).then((r) => r.text()));
  assert.equal((svgText.match(/<foreignObject/g) ?? []).length, 0);
  assert.match(await figure.getAttribute("aria-label") ?? "", /^流程图：乘法表 → 提取生成元关系/);
  await figure.locator('button[title="放大"]').click();
  const viewer = page.locator("dialog.figure-dialog");
  await viewer.locator('button[aria-label="放大"]').click();
  assert.equal(await viewer.locator('button[aria-label="适合窗口"]').innerText(), "125%");
  await page.screenshot({ path: resolve("tasks/evidence/UX15-diagram.png") });
  await viewer.locator('button[aria-label="关闭图形"]').click();
  // A formula: the same toolbar as selected text.
  await main.locator(".katex").first().click();
  const bar = page.locator('.selection-quote[aria-label="选中的公式"]');
  for (const name of ["引用", "问侧栏", "复制 TeX", "核对"]) assert.equal(await bar.locator("button", { hasText: name }).count(), 1, name);
  await bar.locator("button", { hasText: /^引用$/ }).click();
  assert.match(await main.locator(".draft-quote").innerText(), /\\chi\(g\)/);
  await main.locator('.draft-quote button, .quote-bar button').first().click().catch(() => undefined);
  // Edit the last question and send it with Enter.
  await main.locator("article.user").last().hover();
  await main.locator('article.user button[aria-label="编辑"]').last().click();
  // It goes back into the composer.
  const edit = main.locator('textarea[aria-label="消息"]');
  await main.locator(".editing-message").waitFor();
  await edit.fill("hang");
  await edit.press("Enter");
  await main.locator(".musing").first().waitFor();
  // First "正在启动 …", then a thinking word while the reply comes.
  await page.waitForFunction(() => [...document.querySelectorAll(".pane-slot:not([hidden]) .musing-word")].some((node) => /中…$/.test(node.textContent ?? "")));
  await page.screenshot({ path: resolve("tasks/evidence/UX15-musing.png") });
  const question = (await runner.snapshot(meta.id)) ? (await store.messages(meta.id)).filter(({ role, superseded }) => role === "user" && !superseded).at(-1) : undefined;
  assert.equal(question?.content, "hang");
  await runner.stop(meta.id);
  console.log("UX15 WebKit passed");
} finally {
  await browser.close();
  runner.close();
  server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await runner.settle();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
