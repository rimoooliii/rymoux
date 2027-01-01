// CODE3 in a real page: the code column's blank tab: made with "+" or from ⌘/, one at a time; a file made, chosen or
// dropped takes its place; an existing file is opened, never written over; the agent hears of the new one.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import type { Runtime } from "../src/server/types.js";

const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await mkdtemp(join(tmpdir(), "rymoux-code3-")), project = join(root, "sorting"), outside = join(root, "helpers.py");
await mkdir(project);
await writeFile(join(project, "bubble_sort.py"), "def bubble_sort(items):\n    return sorted(items)\n");
await writeFile(outside, "def swap(a, i, j): ...\n");
const store = new Store(join(root, "data"));
await store.init();
const meta = await store.create({ cwd: project, title: "冒泡排序" }, "claude");
await store.append(meta.id, record("user", "写个冒泡排序"));
await store.append(meta.id, record("assistant", "写好了。", { runtimeId: "claude", status: "complete", files: ["bubble_sort.py"] }));
let finish = () => {};
const prompts: string[] = [];
const { app, runner } = await createApp({ store, port, token: "t", factory: (config, emit): Runtime => ({
  alive: true, async start() { return config.id; }, async restore() { return true; }, async cancel() { finish(); }, respond() {}, kill() {},
  async prompt(_id, input) {
    prompts.push(input.text);
    if (input.text.includes("慢慢改")) { emit({ type: "tool", id: "1", title: "Edit bubble_sort.py", status: "in_progress", kind: "edit", paths: [join(project, "bubble_sort.py")] }); await new Promise<void>((done) => { finish = done; }); }
    emit({ type: "text", text: "明白了。" });
    return "end_turn";
  },
}) });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
const shot = async (page: import("playwright").Page, name: string) => { await page.waitForTimeout(350); await page.screenshot({ path: resolve(`tasks/evidence/CODE3-${name}.png`) }); };
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(8000);
  const problems: string[] = [];
  page.on("pageerror", (error) => { if (!/ResizeObserver loop completed/.test(String(error))) problems.push(error.stack || String(error)); });
  await page.addInitScript(`window.webkit = { messageHandlers: { droppedFiles: { postMessage: async () => ${JSON.stringify([outside])} } } }`);
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  await page.locator('.nav-main[title="冒泡排序"]').click();
  const main = page.locator(".pane-slot:not([hidden]) > .main"), code = page.locator(".code-pane"), tabs = code.locator(".side-tab"), input = code.locator(".blank-path"), editor = code.locator(".cm-content");
  const labels = () => code.locator(".side-tab-label").allInnerTexts();
  await main.locator(".file-row", { hasText: "bubble_sort.py" }).click();
  await editor.waitFor();
  // "+" opens one and goes there; another click, or the command, finds the same one.
  await code.locator(".side-new").click();
  await input.waitFor();
  await page.waitForFunction(`document.activeElement?.classList.contains("blank-path")`);
  assert.deepEqual(await labels(), ["bubble_sort.py", "新标签"]);
  await tabs.first().click();
  await editor.waitFor();
  await page.keyboard.press("Meta+/");
  await page.locator(".commands-search input").fill("新标签");
  await shot(page, "command");
  await page.keyboard.press("Enter");
  await input.waitFor();
  assert.deepEqual(await labels(), ["bubble_sort.py", "新标签"]);
  await shot(page, "blank");
  // The shortcuts for the tabs work on it: to the next, back, and away.
  await page.keyboard.press("Alt+Meta+ArrowRight");
  await editor.waitFor();
  await page.keyboard.press("Alt+Meta+ArrowLeft");
  await input.waitFor();
  await page.keyboard.press("Meta+w");
  await editor.waitFor();
  assert.deepEqual(await labels(), ["bubble_sort.py"]);
  // A new file, folders and all; the tab becomes it, and typing goes there.
  await code.locator(".side-new").click();
  await input.fill("../外面.py");
  await page.keyboard.press("Enter");
  await code.locator(".blank-problem", { hasText: "请写工作目录里的文件路径" }).waitFor();
  assert.equal(existsSync(join(root, "外面.py")), false);
  await input.fill("tests/test_sort.py");
  await page.keyboard.press("Enter");
  await page.waitForFunction(`document.activeElement?.classList.contains("cm-content")`);
  assert.deepEqual(await labels(), ["bubble_sort.py", "test_sort.py"]);
  await page.keyboard.type("assert True");
  await code.locator(".code-status", { hasText: "已保存" }).waitFor();
  assert.equal(await readFile(join(project, "tests/test_sort.py"), "utf8"), "assert True");
  // A name that is taken is opened as it is.
  await code.locator(".side-new").click();
  await input.fill("bubble_sort.py");
  await page.keyboard.press("Enter");
  await editor.locator(".cm-line", { hasText: "def bubble_sort" }).waitFor();
  assert.deepEqual(await labels(), ["bubble_sort.py", "test_sort.py"]);
  assert.match(await readFile(join(project, "bubble_sort.py"), "utf8"), /return sorted/);
  // From the list, and from the Finder.
  await code.locator(".side-new").click();
  if (!await code.locator(".code-tree").count()) await code.locator(".blank-tab .button", { hasText: "打开文件" }).click();
  await code.locator(".tree-row", { hasText: "tests" }).waitFor();
  await page.evaluate(`(() => { const data = new DataTransfer(); data.items.add(new File(["x"], "helpers.py"));
    document.querySelector(".blank-tab").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data })); })()`);
  await editor.locator(".cm-line", { hasText: "def swap" }).waitFor();
  assert.deepEqual(await labels(), ["bubble_sort.py", "test_sort.py", "helpers.py"]);
  // The next message tells of the new file, with what was typed into it.
  await main.locator(".composer textarea").fill("补上测试");
  await page.keyboard.press("Enter");
  await main.locator(".edit-note", { hasText: "test_sort.py" }).waitFor();
  await main.locator(".message.assistant", { hasText: "明白了。" }).waitFor();
  assert.match(prompts.at(-1)!, /新建了 tests\/test_sort\.py：\n```diff\n[\s\S]*\+assert True/);
  // While the agent changes files none can be made, but one can be opened to read.
  await main.locator(".composer textarea").fill("慢慢改");
  await page.keyboard.press("Enter");
  await page.locator(".ai-editing").click();
  await code.locator(".side-new").click();
  await code.locator(".blank-tab", { hasText: "AI 正在改文件，先不能新建" }).waitFor();
  assert.equal(await input.isDisabled(), true);
  await shot(page, "locked");
  if (!await code.locator(".code-tree").count()) await code.locator(".blank-tab .button", { hasText: "打开文件" }).click();
  await code.locator(".tree-row", { hasText: "bubble_sort.py" }).click();
  await editor.locator(".cm-line", { hasText: "def bubble_sort" }).waitFor();
  finish();
  // A restart, here a new page, brings the column back as it was, the blank tab too (UX24).
  await code.locator(".side-new").click();
  await code.locator(".blank-tab").waitFor();
  const before = await labels();
  assert.ok(before.length > 2);
  await page.waitForTimeout(400);
  await page.reload();
  await code.locator(".blank-tab").waitFor();
  assert.deepEqual(await labels(), before);
  assert.deepEqual(problems, []);
  console.log("CODE3 page test passed");
} finally {
  await browser.close(); server.close(); runner.close(); await runner.settle();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
