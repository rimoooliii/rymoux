// FILES1 in a real page: uploads under their own names, a pasted screenshot's name, the workspace panel's folder and
// intermediate files, sharing a file with the project, and the questions before moving and deleting a conversation.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { Store } from "../src/server/store.js";
import type { Runtime } from "../src/server/types.js";

const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await realpath(await mkdtemp(join(tmpdir(), "rymoux-own-webkit-")));
const cwd = join(root, "茶馆账本"), other = join(root, "新茶馆"), trash = join(root, "trash");
for (const folder of [cwd, other, trash]) await mkdir(folder);
await writeFile(join(cwd, "账本.md"), "# 账本\n");
await writeFile(join(root, "app"), `#!/bin/sh\n[ "$1" = "--apps-for" ] && { echo '[]'; exit 0; }\nshift\nfor path; do to="${trash}/$(basename "$path")"; [ -e "$to" ] && to="$to $$"; mv "$path" "$to"; done\n`); await chmod(join(root, "app"), 0o755);
process.env.RYMOUX_EXECUTABLE = join(root, "app");
const store = new Store(join(root, "data"));
await store.init();
await store.saveProject(cwd, { name: "茶馆账本" });
await store.saveProject(other, { name: "新茶馆" });
const write = async (path: string, text: string) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, text); };
const { app, runner } = await createApp({ store, port, token: "t", factory: (config, emit): Runtime => ({
  alive: true, async start() { return config.id; }, async restore() { return true; }, async cancel() {}, respond() {}, kill() {},
  async prompt(_id, input) {
    const own = /本会话的文件夹：(.+?)\/。/.exec(input.text)?.[1];
    if (own) {
      await write(join(input.cwd, own, "output/十二月月报.pdf"), "%PDF-1.4 虚构");
      await write(join(input.cwd, own, "output/明细.csv"), "茶,杯数\n龙井,12\n");
      await write(join(input.cwd, own, "tmp/月报.log"), "x".repeat(48_000));
      await write(join(input.cwd, own, "figures/杯数.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 90"><rect x="20" y="30" width="40" height="50" fill="#4a7"/><rect x="90" y="10" width="40" height="70" fill="#47a"/><rect x="160" y="45" width="40" height="35" fill="#a74"/></svg>');
      emit({ type: "text", text: `月报做好了，数据取自 \`账本.md\`。\n\n![每种茶的杯数](${own}/figures/杯数.svg)` });
    } else emit({ type: "text", text: "好。" });
    return "end_turn";
  },
}) });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
const shot = async (page: import("playwright").Page, name: string) => { await page.waitForTimeout(350); await page.screenshot({ path: resolve(`tasks/evidence/FILES1-${name}.png`) }); };
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(8000);
  const problems: string[] = [];
  page.on("pageerror", (error) => { if (!/ResizeObserver loop completed/.test(String(error))) problems.push(error.stack || String(error)); });
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  await page.locator(".project-row", { hasText: "茶馆账本" }).hover();
  await page.locator('button[aria-label="在 茶馆账本 中新建会话"]').click();
  const main = page.locator("main.main").filter({ visible: true }), dialog = page.locator(".dialog"), menu = page.locator(".menu"), item = (text: string) => menu.locator(".menu-item", { hasText: text });
  // A file keeps its name; a screenshot, which the system calls image.png, is named by the time.
  await main.locator('input[type="file"]').first().setInputFiles([{ name: "茶单 冬季.txt", mimeType: "text/plain", buffer: Buffer.from("龙井 普洱") }]);
  await page.evaluate(`(() => { const data = new DataTransfer(); data.items.add(new File([new Uint8Array([137, 80, 78, 71])], "image.png", { type: "image/png" }));
    document.querySelector(".composer textarea").dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data })); })()`);
  await main.locator(".attachments .file", { hasText: /screenshot-\d{6}\.png/ }).waitFor();
  await main.locator(".composer textarea").fill("做一份十二月的月报");
  await shot(page, "uploads");
  await page.keyboard.press("Enter");
  await main.locator(".file-row", { hasText: "十二月月报.pdf" }).waitFor();
  const meta = (await store.list()).find(({ kind }) => kind !== "side")!, own = join(cwd, meta.folder!);
  assert.match(meta.folder!, /^rymoux-files\/\d{4}-\d\d-\d\d-[0-9a-f]{6}$/);
  assert.deepEqual((await readdir(join(own, "uploads"))).map((name) => name.replace(/\d{6}/, "时刻")).sort(), ["screenshot-时刻.png", "茶单 冬季.txt"]);
  assert.equal(await main.locator(".file-row").count(), 2);
  await shot(page, "reply");

  // Shared with the project: from the file's own menu, once however often it is asked.
  await main.locator(".file-row", { hasText: "明细.csv" }).click({ button: "right" });
  await item("复制到共用资料").waitFor();
  await shot(page, "file-menu");
  await item("复制到共用资料").click();
  await dialog.locator(".dialog-message", { hasText: "rymoux-files/shared/明细.csv" }).waitFor();
  await dialog.locator(".button", { hasText: "取消" }).click();
  assert.equal(await readFile(join(cwd, "rymoux-files/shared/明细.csv"), "utf8"), "茶,杯数\n龙井,12\n");

  // The workspace panel: the conversation's folder, and its intermediate files to clear.
  await page.locator(".activity-button").first().click();
  await page.locator(".workspace-tabs button", { hasText: "文件" }).click();
  await page.locator(".workspace-folder", { hasText: "在访达中显示会话文件" }).waitFor();
  await page.locator(".workspace-folder", { hasText: "清理中间文件（48 KB）" }).waitFor();
  await shot(page, "panel");
  await page.locator(".workspace-folder", { hasText: "清理中间文件" }).click();
  await dialog.locator(".button", { hasText: "移到废纸篓" }).click();
  await page.waitForFunction(`!document.querySelector(".dialog")`);
  for (let tries = 0; existsSync(join(own, "tmp")) && tries < 40; tries++) await page.waitForTimeout(50);
  assert.equal(existsSync(join(own, "tmp")), false);
  assert.equal(existsSync(join(trash, "tmp/月报.log")), true);
  await page.keyboard.press("Escape");

  // Moving: what goes along, and what stays; cancelled, nothing happens.
  const session = page.locator(".session .nav-main").first();
  const choose = async (text: string) => { await session.click({ button: "right" }); await item(text).last().click(); };
  await session.click({ button: "right" });
  await item("在访达中显示会话文件").waitFor();
  await shot(page, "session-menu");
  await page.keyboard.press("Escape");
  await choose("新茶馆");
  await dialog.locator(".undo-files", { hasText: "账本.md" }).waitFor();
  assert.match(await dialog.innerText(), /会话的 5 个文件（.+）会一起移过去/);
  await shot(page, "move");
  await dialog.locator(".button", { hasText: "取消" }).click();
  assert.equal((await store.get(meta.id))!.cwd, cwd);
  await choose("新茶馆");
  await dialog.locator(".button.primary", { hasText: "移动" }).click();
  for (let tries = 0; (await store.get(meta.id))!.cwd !== other && tries < 60; tries++) await page.waitForTimeout(50);
  assert.equal((await store.get(meta.id))!.cwd, other);
  await main.locator(".file-row", { hasText: "十二月月报.pdf" }).waitFor();
  for (let tries = 0; existsSync(own) && tries < 60; tries++) await page.waitForTimeout(50);
  assert.equal(existsSync(join(other, meta.folder!, "output/十二月月报.pdf")) && !existsSync(own) && existsSync(join(cwd, "账本.md")), true);
  await main.locator(".markdown img, .figure img, img[src*='files?path']").first().waitFor();
  assert.equal(await page.evaluate(`[...document.querySelectorAll("img[src*='files?path']")].filter((image) => image.src.includes("svg")).every((image) => image.complete && image.naturalWidth > 0)`), true);

  // Deleting: the files only when ticked.
  await choose("删除会话");
  await dialog.locator("label", { hasText: /同时把会话文件移到废纸篓（5 个/ }).waitFor();
  assert.equal(await dialog.locator("input[type=checkbox]").isChecked(), false);
  await shot(page, "delete");
  await dialog.locator("input[type=checkbox]").check();
  await dialog.locator(".button.danger").click();
  await page.waitForFunction(`!document.querySelector(".session")`);
  assert.equal(existsSync(join(other, meta.folder!)), false);
  assert.deepEqual(problems, []);
  console.log("FILES1 page test passed");
} finally {
  await browser.close(); server.close(); runner.close(); await runner.settle();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
