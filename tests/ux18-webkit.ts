// UX18 in a real page. Run after npm run build with node --import tsx tests/ux18-webkit.ts.
// The side conversation's workspace opens under its button; the spec library lists specs, takes dropped Markdown files
// and restores the text before an update; a tableau is drawn as boxes. Screenshots go to tasks/evidence/.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { listSpecs, saveSpecTool } from "../src/server/specs.js";
import { record, Store } from "../src/server/store.js";

const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await mkdtemp(join(tmpdir(), "rymoux-ux18-webkit-"));
const project = join(root, "group");
await mkdir(project, { recursive: true });
await writeFile(join(project, "notes.pdf"), "%PDF-1.4\n");
const store = new Store(join(root, "data"));
await store.init();
const meta = await store.create({ cwd: project, title: "群论入门" }, "codex");
await store.append(meta.id, record("user", "标准表示的不可约基难吗"));
await store.append(meta.id, record("assistant", "例如 $[2,1]$ 的两个标准杨表：\n\n$$t_1=\\begin{array}{|c|c|}\\hline\n1&2\\\\\\hline3\\\\\\cline{1-1}\n\\end{array}\\qquad t_2=\\begin{array}{|c|c|}\\hline\n1&3\\\\\\hline2\\\\\\cline{1-1}\n\\end{array}$$\n\n形状 $\\yng(3,2,1)$ 也能画。最根本的原因是: key[运算结果必须仍在群里。]",
  { runtimeId: "codex", status: "complete" }));
const side = await store.create({ cwd: project, title: "群论例题讲解", parentId: meta.id }, "codex");
await store.append(side.id, record("user", "写份详解"));
await store.append(side.id, record("assistant", "写好了。", { runtimeId: "codex", status: "complete", files: ["notes.pdf"] }));
await saveSpecTool(store, { name: "论文写作规范", text: "# 论文写作规范\n\n## 句子\n\n- 一句话只说一件事，长短句交替。\n- 先讲现象，再给术语。\n\n## 内容\n\n- 写具体数字，说明近似条件和误差 $\\delta E/E$。\n- 只在真不确定处对冲。" });
// Sent with that spec: named under the message, its text one click away.
const [style] = await listSpecs(store);
await store.append(meta.id, record("user", "按规范改写第二章的引言。", { specs: [style.id] }));
const { app, runner } = await createApp({ store: new Store(join(root, "data")), port, token: "t" });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(8000);
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  await page.locator('.nav-main[title="群论入门"]').click();
  const main = page.locator(".pane-slot:not([hidden]) > .main");
  await main.locator(".katex .fbox").first().waitFor();
  assert.equal(await main.locator(".katex .fbox").count(), 12);
  const note = main.locator(".spec-note");
  assert.equal(await note.locator("summary").innerText(), "论文写作规范");
  assert.equal(await note.locator(".spec-note-body").isVisible(), false);
  await note.locator("summary").click();
  await note.locator("li", { hasText: "先讲现象" }).waitFor();
  await page.waitForTimeout(200);
  await page.screenshot({ path: resolve("tasks/evidence/UX18-message-spec.png") });
  await note.locator("summary").click();
  assert.doesNotMatch(await main.locator("article.assistant").innerText(), /key\[|cline/);
  assert.equal(await main.locator(".ink-key").innerText(), "运算结果必须仍在群里。");

  // The side conversation's workspace.
  await page.keyboard.press("Meta+Shift+A");
  const button = page.locator('button[aria-label="工作空间"]').locator("visible=true");
  await button.click();
  const panel = page.locator(".activity-panel");
  await panel.waitFor();
  const place = (await panel.boundingBox())!, anchor = (await button.boundingBox())!;
  assert.ok(place.y >= anchor.y + anchor.height && place.y < anchor.y + anchor.height + 20 && place.x > 640, "under its button: " + JSON.stringify(place));
  await page.waitForTimeout(200);
  await page.screenshot({ path: resolve("tasks/evidence/UX18-side-workspace.png") });
  await button.click();
  // The main one, opened on the files tab the first time (nothing else loads then).
  const open = main.locator('button[aria-label="下派活动"]');
  await open.click();
  await panel.locator(".workspace-tabs button", { hasText: "文件" }).click();
  await open.click(); await open.click();
  await panel.waitFor();
  await open.click();

  // The library.
  await page.locator(".sidebar .nav-row", { hasText: "规范" }).click();
  const library = page.locator(".spec-library");
  await library.locator(".spec-body h2").first().waitFor();
  assert.match(await library.locator(".spec-list li:not(.spec-group)").first().innerText(), /论文写作规范[\s\S]*由 Agent 保存/);
  await page.waitForTimeout(200);
  await page.screenshot({ path: resolve("tasks/evidence/UX18-specs.png") });
  const drop = (files: [string, string][], event = "drop") => page.evaluate(`(() => {
    const data = new DataTransfer();
    for (const [name, text] of ${JSON.stringify(files)}) data.items.add(new File([text], name, { type: "text/markdown" }));
    document.querySelector(".spec-library").dispatchEvent(new DragEvent(${JSON.stringify(event)}, { bubbles: true, cancelable: true, dataTransfer: data }));
  })()`);
  await drop([["a.md", "x"]], "dragover");
  await library.locator(".spec-drop").waitFor();
  await page.waitForTimeout(200);
  await page.screenshot({ path: resolve("tasks/evidence/UX18-specs-drop.png") });
  await drop([["审稿清单.md", "- 先查单位和量纲\n- 再查边界情形"], ["SKILL.md", "---\nname: 引用格式\n---\n用作者-年份。"], ["photo.png", "x"]]);
  await library.locator("footer", { hasText: "photo.png" }).waitFor();
  // The three of the user, and the three polishes Rymoux comes with.
  assert.equal(await library.locator(".spec-list li:not(.spec-group)").count(), 3 + 3);
  assert.equal(await library.locator(".spec-count").innerText(), "6");
  // The same name again: updated after asking, and the text before can be brought back.
  await drop([["论文写作规范.md", "只留一句。"]]);
  await page.locator(".dialog button", { hasText: "更新" }).click();
  await library.locator(".spec-body", { hasText: "只留一句。" }).waitFor();
  await library.locator("footer button", { hasText: "恢复上一版" }).click();
  await library.locator(".spec-body", { hasText: "先讲现象" }).waitFor();
  // Reading, editing, saving; an agent's save shows up without reopening.
  await library.locator("footer button", { hasText: "编辑" }).click();
  await library.locator("textarea").fill("改过的正文");
  await page.waitForTimeout(200);
  await page.screenshot({ path: resolve("tasks/evidence/UX18-specs-edit.png") });
  await library.locator("footer button", { hasText: "保存" }).click();
  await library.locator(".spec-body", { hasText: "改过的正文" }).waitFor();
  await saveSpecTool(store, { name: "答辩提纲", text: "三段：问题、方法、结论。" });
  runner.announce("", { type: "specs" });
  await library.locator(".spec-list li", { hasText: "答辩提纲" }).waitFor();
  await page.keyboard.press("Escape");
  await library.waitFor({ state: "detached" });
  await main.locator(".spec-pill").click();
  const row = page.locator(".spec-menu .spec-row", { hasText: "论文写作规范" });
  await row.locator(".spec-row-head").click();
  await row.locator(".segmented button", { hasText: "这条消息" }).click();
  await row.locator(".spec-scope", { hasText: "这条消息" }).waitFor();
  assert.equal(await page.locator(".spec-menu .segmented").count(), 1);
  await page.waitForTimeout(200);
  await page.screenshot({ path: resolve("tasks/evidence/UX18-spec-menu.png") });
  console.log("UX18 WebKit: ok");
} finally {
  await browser.close();
  server.close();
  runner.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
