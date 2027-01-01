// CODE2 in a real page: the column's shortcuts, stepping the conversation aside, pulling the terminal higher, a file
// dropped from the Finder, the code shared with a side conversation, and a message taken back into the composer.
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
const root = await mkdtemp(join(tmpdir(), "rymoux-more-webkit-"));
const project = join(root, "sorting"), outside = join(root, "helpers.py");
await mkdir(project, { recursive: true });
await writeFile(join(project, "bubble_sort.py"), "def bubble_sort(items):\n    nums = list(items)\n    for end in range(len(nums) - 1, 0, -1):\n        swapped = False\n        for i in range(end):\n            if nums[i] > nums[i + 1]:\n                nums[i], nums[i + 1] = nums[i + 1], nums[i]\n                swapped = True\n        if not swapped:\n            break\n    return nums\n");
await writeFile(join(project, "notes.md"), "# 冒泡排序\n");
await writeFile(outside, "def swap(a, i, j):\n    a[i], a[j] = a[j], a[i]\n");
// Stands in for the Mac app: which programs open a file.
await writeFile(join(root, "app"), `#!/bin/sh\necho '[{"name":"Xcode","path":"/Applications/Xcode.app"},{"name":"文本编辑","path":"/System/Applications/TextEdit.app"}]'\n`); await chmod(join(root, "app"), 0o755);
process.env.RYMOUX_EXECUTABLE = join(root, "app");
process.env.SHELL = "/bin/zsh"; process.env.ZDOTDIR = root;
await writeFile(join(root, ".zshrc"), "PS1='sorting %% '\n");
const store = new Store(join(root, "data"));
await store.init();
const meta = await store.create({ cwd: project, title: "冒泡排序" }, "claude");
await store.append(meta.id, record("user", "写个冒泡排序"));
await store.append(meta.id, record("assistant", "写好了，相邻元素两两比较，每轮把最大的移到末尾。", { runtimeId: "claude", status: "complete", files: ["bubble_sort.py", "notes.md"] }));
let finish = () => {};
const prompts: string[] = [];
const { app, runner } = await createApp({ store, port, token: "t", factory: (config, emit): Runtime => ({
  alive: true, async start() { return config.id; }, async restore() { return true; }, async cancel() { finish(); }, respond() {}, kill() {},
  async prompt(_id, input) {
    prompts.push(input.text);
    if (input.text.includes("慢慢想")) { await new Promise<void>((done) => { finish = done; }); return "cancelled"; }
    emit({ type: "text", text: "明白了。" });
    return "end_turn";
  },
}) });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
const shot = async (page: import("playwright").Page, name: string) => { await page.waitForTimeout(350); await page.screenshot({ path: resolve(`tasks/evidence/CODE2-${name}.png`) }); };
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(8000);
  const problems: string[] = [];
  page.on("pageerror", (error) => { if (!/ResizeObserver loop completed/.test(String(error))) problems.push(error.stack || String(error)); });
  await page.addInitScript(`window.webkit = { messageHandlers: { droppedFiles: { postMessage: async () => ${JSON.stringify([outside])} } } }`);
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  await page.locator('.nav-main[title="冒泡排序"]').click();
  const main = page.locator(".pane-slot:not([hidden]) > .main"), code = page.locator(".code-pane"), editor = code.locator(".cm-content"), side = page.locator(".side-pane");
  // ⌘J opens the column; empty, it takes a file from the Finder, and its text never lands in the code.
  await page.keyboard.press("Meta+j");
  await code.locator(".code-empty", { hasText: "从访达拖到这里" }).waitFor();
  const drag = (event: string, on: string) => page.evaluate(`(() => { const data = new DataTransfer(); data.items.add(new File(["不该出现的内容"], "helpers.py"));
    document.querySelector(${JSON.stringify(on)}).dispatchEvent(new DragEvent(${JSON.stringify(event)}, { bubbles: true, cancelable: true, dataTransfer: data })); })()`);
  await drag("dragover", ".code-view");
  await code.locator(".drop-zone").waitFor();
  await shot(page, "drop");
  await drag("drop", ".code-view");
  await editor.locator(".cm-line", { hasText: "def swap" }).waitFor();
  await drag("drop", ".cm-content");
  await page.waitForTimeout(900);
  assert.equal(await readFile(outside, "utf8"), "def swap(a, i, j):\n    a[i], a[j] = a[j], a[i]\n");
  // A delivered file, whatever its kind, opens here; the menu offers the Finder and other programs.
  await main.locator(".file-row", { hasText: "notes.md" }).click();
  // Markdown opens as it reads (UX20).
  await code.locator(".markdown-preview h1", { hasText: "冒泡排序" }).waitFor();
  await main.locator(".file-row", { hasText: "bubble_sort.py" }).click({ button: "right" });
  await page.locator(".menu .menu-item", { hasText: "Xcode（默认）" }).waitFor();
  await page.locator(".menu .menu-item", { hasText: "在访达中显示" }).waitFor();
  await shot(page, "file-menu");
  await page.locator(".menu .menu-item", { hasText: "在代码栏打开" }).click();
  await editor.locator(".cm-line", { hasText: "def bubble_sort" }).waitFor();
  // The terminal by its key, and pulled higher.
  await editor.click();
  await page.keyboard.press("Control+Backquote");
  const terminal = code.locator(".run-output.terminal");
  await terminal.locator(".xterm-rows div", { hasText: "sorting %" }).first().waitFor();
  const before = (await terminal.boundingBox())!, pull = (await terminal.locator(".below-resize").boundingBox())!;
  await page.mouse.move(pull.x + 200, pull.y + 5); await page.mouse.down(); await page.mouse.move(pull.x + 200, pull.y - 115, { steps: 6 }); await page.mouse.up();
  const after = (await terminal.boundingBox())!;
  assert.ok(Math.abs(after.height - before.height - 120) < 6, `pulled ${before.height} → ${after.height}`);
  // The conversation steps aside, with the terminal focused too, and comes back.
  await page.keyboard.press("Meta+Shift+j");
  await main.waitFor({ state: "hidden" });
  await shot(page, "folded");
  await code.locator('button[aria-label="展开主会话"]').click();
  await main.waitFor();
  await page.keyboard.press("Control+Backquote");
  await terminal.waitFor({ state: "detached" });
  // Shared with the side conversation by default; turned off, it is not sent.
  await page.keyboard.press("Meta+.");
  await side.locator(".shared-context", { hasText: "共享代码：bubble_sort.py" }).waitFor();
  // Three columns leave the code little room: the file list has made way for it.
  await code.locator(".code-tree").waitFor({ state: "detached" });
  await shot(page, "shared");
  await side.locator("textarea").fill("这段在做什么？");
  await page.keyboard.press("Enter");
  await side.locator("article.assistant", { hasText: "明白了" }).waitFor();
  assert.match(prompts.at(-1)!, /正在看 bubble_sort\.py[\s\S]*1 \| def bubble_sort\(items\):/);
  await side.locator(".view-note", { hasText: "bubble_sort.py" }).waitFor();
  await side.locator('button[aria-label="取消共享代码界面"]').click();
  await side.locator("textarea").fill("不看代码也能回答吗？");
  await page.keyboard.press("Enter");
  await side.locator("article.assistant", { hasText: "明白了" }).nth(1).waitFor();
  assert.doesNotMatch(prompts.at(-1)!.split("<request>").at(-1)!, /代码界面/);
  await side.locator(".shared-context.off").click();
  await side.locator(".shared-context", { hasText: "共享代码：bubble_sort.py" }).waitFor();
  // Interrupted, the message goes back into the composer with its quote; more quotes join it.
  const quote = async (line: string) => {
    await editor.locator(".cm-line", { hasText: line }).click({ clickCount: 3 });
    await page.locator('.selection-quote[aria-label="选中的代码"] button', { hasText: /^引用$/ }).click();
  };
  await quote("swapped = False");
  await main.locator("textarea").fill("慢慢想：这一行有什么用？");
  await main.locator('button[aria-label="发送"]').click();
  await main.locator('button[aria-label="停止"]').click();
  await main.locator('button[aria-label="停止"]').waitFor({ state: "detached" });
  await main.locator("article.user").last().hover();
  await main.locator('article.user button[aria-label="编辑"]').click();
  await main.locator(".editing-message").waitFor();
  assert.equal(await main.locator("textarea").inputValue(), "慢慢想：这一行有什么用？");
  await quote("if not swapped");
  assert.equal(await main.locator(".draft-quote").count(), 2);
  await shot(page, "edit");
  await main.locator("textarea").fill("这两行有什么用？");
  await main.locator('button[aria-label="发送"]').click();
  await main.locator("article.assistant", { hasText: "明白了" }).waitFor();
  const kept = (await store.messages(meta.id)).filter(({ role }) => role === "user");
  assert.equal(kept.length, 2);
  assert.match(kept[1].content, /第 4 行：[\s\S]*swapped = False[\s\S]*第 9 行：[\s\S]*if not swapped:[\s\S]*这两行有什么用？$/);
  assert.equal(await main.locator(".editing-message, .draft-quote").count(), 0);
  // Called off, the composer is as it was.
  await main.locator("textarea").fill("写到一半");
  await main.locator("article.user").last().hover();
  await main.locator('article.user button[aria-label="编辑"]').click();
  await main.locator(".editing-message button", { hasText: "取消" }).click();
  assert.equal(await main.locator("textarea").inputValue(), "写到一半");
  assert.equal(await main.locator(".draft-quote").count(), 0);
  await page.keyboard.press("Meta+j");
  await code.waitFor({ state: "detached" });
  assert.deepEqual(problems, []);
  console.log("CODE2 WebKit: ok");
} finally {
  finish();
  await browser.close();
  server.close();
  runner.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await runner.settle();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
