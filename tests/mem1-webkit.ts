// MEM1 in a real page. Run after npm run build with node --import tsx tests/mem1-webkit.ts.
// An SVG drawn outside its viewBox is fitted; delivered files are listed under the reply; a :remember line becomes a
// tag that writes to and takes out of AGENTS.md; the settings come in tabs. Screenshots go to tasks/evidence/.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
const root = await mkdtemp(join(tmpdir(), "rymoux-mem1-webkit-"));
const project = join(root, "book");
await mkdir(join(project, "figures", "out"), { recursive: true });
// Drawn from y = -110 to 0, but its viewBox starts at -72 (what a wrong dvisvgm bounding box looks like).
await writeFile(join(project, "figures", "out", "bad.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="300pt" height="134pt" viewBox="-72 -72 300 134">
<rect x="-60" y="-110" width="280" height="110" fill="none" stroke="#0a7" stroke-width="3"/><text x="80" y="-90" font-size="14">top label</text></svg>`);
await writeFile(join(project, "report.pdf"), "%PDF-1.4\n");
await writeFile(join(project, "figures", "out", "second.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><circle cx="100" cy="50" r="40" fill="#c55"/></svg>`);
await writeFile(join(project, "AGENTS.md"), "# 项目\n");
const store = new Store(join(root, "data"));
await store.init();
const meta = await store.create({ cwd: project, title: "交付与约定" }, "claude");
await store.append(meta.id, record("user", "画图并写报告，以后公式编号用 (章.式)"));
await store.append(meta.id, record("assistant", "图如下：\n\n![坏边界的图](figures/out/bad.svg)\n\n报告已生成。\n\n![第二张图](figures/out/second.svg)\n\n:remember[公式编号一律用 (章.式)]",
  { runtimeId: "claude", status: "complete", files: ["report.pdf", "data/results.xlsx", "slides.pptx", "notes/summary.md", "source.zip"] }));
const { app, runner } = await createApp({ store: new Store(join(root, "data")), port, token: "t" });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1160, height: 860 } });
  page.setDefaultTimeout(8000);
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  await page.locator('.nav-main[title="交付与约定"]').click();
  const main = page.locator(".pane-slot:not([hidden]) > .main");
  const figure = main.locator(".image-figure img").first();
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>(".image-figure img")?.src.startsWith("blob:"));
  const ratio = await figure.evaluate((img: HTMLImageElement) => img.naturalWidth / img.naturalHeight);
  assert.ok(ratio > 2.2 && ratio < 2.8, "fitted to what is drawn (280 × 110), not the viewBox (300 × 134): " + ratio);
  // Under the reply: only what it delivered (no figures, no scratch output), three rows and the rest on request.
  const delivered = main.locator(".deliverables");
  assert.match(await delivered.locator(".deliverables-head").innerText(), /交付的文件 · 5/);
  assert.equal(await delivered.locator(".file-row").count(), 3);
  await delivered.locator(".file-more").click();
  assert.equal(await delivered.locator(".file-row").count(), 5);
  assert.doesNotMatch(await delivered.innerText(), /\.svg|tmp\//);
  await page.screenshot({ path: resolve("tasks/evidence/UX17-deliverables.png") });
  await delivered.locator(".file-row", { hasText: "report.pdf" }).click({ button: "right" });
  assert.match(await page.locator(".context-menu, [role=menu]").last().innerText(), /book\/report\.pdf[\s\S]*在代码栏打开[\s\S]*在访达中显示[\s\S]*用其他软件打开/);
  await page.keyboard.press("Escape");
  // The workspace: files and figures of the conversation, apart.
  await main.locator('button[aria-label="下派活动"]').click();
  const panel = page.locator(".activity-panel");
  await panel.locator(".workspace-tabs button", { hasText: "文件" }).click();
  await panel.locator(".file-row").first().waitFor();
  assert.match(await panel.innerText(), /report\.pdf/);
  await page.screenshot({ path: resolve("tasks/evidence/UX17-workspace-files.png") });
  await panel.locator(".workspace-tabs button", { hasText: "图片" }).click();
  await panel.locator(".figure-grid .file-preview").first().waitFor();
  assert.equal(await panel.locator(".figure-grid .file-preview").count(), 2);
  await main.locator('button[aria-label="下派活动"]').click();
  // Specs: picked for this message, this conversation or the project.
  await page.evaluate("fetch('/api/specs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '写作规范', text: '短句。' }) }).then(() => window.dispatchEvent(new Event('rymoux:specs')))");
  await main.locator(".spec-pill").click();
  const row = page.locator(".spec-menu .spec-row", { hasText: "写作规范" });
  if (await row.locator(".spec-row-head").getAttribute("aria-expanded") === "false") await row.locator(".spec-row-head").click();
  await row.locator(".segmented button", { hasText: "本会话" }).click();
  await page.waitForFunction(() => /规范 · 1/.test(document.querySelector(".pane-slot:not([hidden]) .spec-pill")?.textContent ?? ""));
  await page.screenshot({ path: resolve("tasks/evidence/UX17-specs.png") });
  await page.keyboard.press("Escape");
  // The viewer zooms freely and steps through the conversation's figures.
  await main.locator('button[aria-label="放大图形：figures/out/bad.svg"]').click();
  const viewer = page.locator("dialog.figure-dialog");
  assert.match(await viewer.locator(".figure-title").innerText(), /1 \/ 2/);
  await viewer.locator('button[aria-label="放大"]').click();
  assert.equal(await viewer.locator('button[aria-label="适合窗口"]').innerText(), "125%");
  await viewer.press("ArrowRight");
  assert.match(await viewer.locator(".figure-title").innerText(), /第二张图 · 2 \/ 2/);
  assert.equal(await viewer.locator('button[aria-label="适合窗口"]').innerText(), "100%");
  // Fitted or zoomed out, the figure still moves.
  await viewer.locator('button[aria-label="适合窗口"]').click();
  await viewer.locator('button[aria-label="缩小"]').click();
  const stage = viewer.locator(".figure-stage");
  const box = (await stage.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 40, { steps: 6 });
  await page.mouse.up();
  assert.match(await stage.locator("img").getAttribute("style") ?? "", /translate\(80px, 40px\) scale\(0\.8\)/);
  await page.screenshot({ path: resolve("tasks/evidence/UX14-viewer.png") });
  await viewer.locator('button[aria-label="关闭图形"]').click();
  const tag = main.locator(".remember-tag");
  assert.match(await tag.innerText(), /约定：公式编号一律用 \(章\.式\)/);
  assert.doesNotMatch(await main.locator("article.assistant .markdown").innerText(), /:remember/);
  await tag.locator("button", { hasText: /^记下$/ }).click();
  await tag.locator("button", { hasText: "已记下 · 撤销" }).waitFor();
  assert.equal(await readFile(join(project, "AGENTS.md"), "utf8"), "# 项目\n\n## 约定\n\n- 公式编号一律用 (章.式)\n");
  await page.screenshot({ path: resolve("tasks/evidence/MEM1-reply.png") });
  await tag.locator("button", { hasText: "撤销" }).click();
  await tag.locator("button:not([disabled])", { hasText: /^记下$/ }).waitFor();
  assert.equal(await readFile(join(project, "AGENTS.md"), "utf8"), "# 项目\n\n## 约定\n\n");
  await page.locator(".nav-row", { hasText: "设置" }).click();
  await page.locator(".settings-tabs").waitFor();
  for (const tab of ["常规", "回复", "下派", "运行时", "高级"]) assert.equal(await page.locator(".settings-tabs button", { hasText: tab }).count(), 1);
  await page.locator(".settings-tabs button", { hasText: "下派" }).click();
  await page.locator(".tier-summary").first().waitFor();
  await page.screenshot({ path: resolve("tasks/evidence/MEM1-settings.png") });
  console.log("MEM1 WebKit passed");
} finally {
  await browser.close();
  runner.close();
  server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
