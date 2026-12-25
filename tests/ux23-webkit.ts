// UX23 in a real page: closing with ⌘W, the file list with ⌘O, the earlier asides with ⌘Y; pictures and PDFs of awkward
// shapes; and the window as it was left after a restart. Run after npm run build with node --import tsx
// tests/ux23-webkit.ts. The Mac app's part (drawing PDF pages) is stood in for here; the content is made up.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { webkit, type Page } from "playwright";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";

const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await mkdtemp(join(tmpdir(), "rymoux-ux23-")), project = join(root, "tides"), outside = join(root, "harbour.py"), evidence = "tasks/evidence";
await mkdir(project);
await mkdir(evidence, { recursive: true });
const browser = await webkit.launch();
const wave = (width: number, height: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#fff"/><path d="${Array.from({ length: 121 }, (_, i) => `${i ? "L" : "M"}${(width * (0.05 + i * 0.0075)).toFixed(1)} ${(height * (0.5 + 0.36 * Math.sin(i / 6))).toFixed(1)}`).join("")}" fill="none" stroke="#b4532e" stroke-width="${Math.max(1, Math.min(width, height) / 90)}"/></svg>`;
{ // Pictures of awkward shapes.
  const page = await browser.newPage({ viewport: { width: 2400, height: 2400 } });
  for (const [name, width, height] of [["day.png", 640, 480], ["year.png", 2400, 200], ["log.png", 260, 2400], ["dot.png", 32, 32]] as const) {
    await page.setContent(`<body style="margin:0">${wave(width, height)}`);
    await writeFile(join(project, name), await page.screenshot({ clip: { x: 0, y: 0, width, height } }));
  }
  await page.close();
}
await writeFile(join(project, "moon.svg"), wave(300, 90));
await writeFile(join(project, "broken.png"), "not a picture");
await writeFile(join(project, "poster.pdf"), "%PDF-1.4 [[2384,3370]]");
await writeFile(join(project, "report.pdf"), "%PDF-1.4 [[400,560],[800,560],[400,560]]");
await writeFile(join(project, "tides.py"), "period = 12.42\n\nprint(24 / period)\n");
await writeFile(join(project, "moon.py"), "distance = 384400\n");
await writeFile(outside, "depth = 4.2\n");
const store = new Store(join(root, "data"));
await store.init();
// Not two in the same millisecond: the lists go by time.
const say = async (id: string, question: string, answer: string) => { await new Promise((done) => setTimeout(done, 5)); await store.append(id, record("user", question)); await store.append(id, record("assistant", answer, { runtimeId: "claude", status: "complete" })); };
const tides = await store.create({ cwd: project, title: "潮汐周期" }, "claude");
await say(tides.id, "一天几次潮", "大约两次。");
for (const title of ["大潮和小潮", "月球的距离", "港口的水深"]) { const aside = await store.create({ cwd: project, title, parentId: tides.id }, "codex"); await say(aside.id, title + "？", "见侧栏。"); }
const lights = await store.create({ title: "灯塔笔记" }, "claude");
await say(lights.id, "灯塔多高", "三十米。");

async function start() {
  const { app, runner } = await createApp({ store: new Store(join(root, "data")), port, token: "t", factory: () => ({ alive: false, start: async () => "x", prompt: async () => "end_turn", cancel: async () => {}, respond() {}, kill() {} }) } as never);
  const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
  return async () => { runner.close(); await new Promise<void>((done) => { server.close(() => done()); if ("closeAllConnections" in server) server.closeAllConnections(); }); };
}
let stop = await start();
async function open(colorScheme: "light" | "dark" = "light", width = 1440) {
  const page = await browser.newPage({ viewport: { width, height: 860 }, colorScheme, deviceScaleFactor: 2 });
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => { if (!/ResizeObserver loop completed/.test(String(error))) throw error; });
  await page.addInitScript("globalThis.__name = (value) => value");
  await page.addInitScript((outside) => {
    const pdf = { postMessage: async (message: { open?: string; page?: number; width?: number; text?: number }) => {
      if (message.open !== undefined) return { id: "a", pages: JSON.parse(atob(message.open).slice(9)) };
      if (message.text !== undefined) return [];
      if (message.page === undefined) return null;
      return "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 560" preserveAspectRatio="none"><rect width="400" height="560" fill="#fff"/><path d="M40 60H360M40 100H300M40 140H340" stroke="#333" stroke-width="6"/></svg>`);
    } };
    Object.assign(window, { webkit: { messageHandlers: { pdf, droppedFiles: { postMessage: async () => [outside] } } } });
  }, outside);
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  await page.locator('.nav-main[title="潮汐周期"]').click();
  await page.locator(".pane-slot:not([hidden]) article.assistant", { hasText: "大约两次" }).waitFor();
  return page;
}
const focus = (page: Page) => page.evaluate(() => { const at = document.activeElement!; return (["sidebar", "code-pane", "side-pane", "menu", "main"].find((name) => at.closest("." + name)) ?? "") + " " + (at.className || at.tagName) + " " + (at.textContent ?? "").trim().slice(0, 20); });
const until = async (page: Page, wanted: RegExp) => { for (let i = 0; i < 60; i++) { if (wanted.test(await focus(page))) return; await page.waitForTimeout(50); } assert.match(await focus(page), wanted); };
const file = (page: Page, name: string) => page.locator(".code-tree .tree-row", { hasText: name }).click();
const labels = (page: Page, pane: string) => page.locator(`${pane} .side-tab-label`).filter({ visible: true }).allInnerTexts();
const wait = async (page: Page, pane: string, wanted: string[]) => { for (let i = 0; i < 60 && String(await labels(page, pane)) !== String(wanted); i++) await page.waitForTimeout(50); assert.deepEqual(await labels(page, pane), wanted); };
const shot = async (page: Page, name: string) => { await page.waitForTimeout(350); await page.screenshot({ path: join(evidence, `UX23-${name}.jpg`), type: "jpeg", quality: 80 }); };
try {
  await Promise.all([
    (async () => { // the keys
      const page = await open(), code = page.locator(".code-pane"), side = page.locator(".side-pane.open"), menu = page.locator(".menu.history-menu");
      // Nothing to close: the conversation stays.
      await page.keyboard.press("Meta+w");
      await page.keyboard.press("Meta+o"); await until(page, /^code-pane tree-row/);
      await file(page, "moon.py"); await file(page, "tides.py"); await file(page, "day.png");
      await wait(page, ".code-pane", ["moon.py", "tides.py", "day.png"]);
      // The file list goes and comes back, wherever the focus is.
      await page.locator(".code-pane [data-reading]").focus();
      await page.keyboard.press("Meta+o"); await page.locator(".code-tree").waitFor({ state: "detached" }); await until(page, /^code-pane pdf-scroll/);
      await page.keyboard.press("Meta+o"); await until(page, /^code-pane tree-row.*day\.png/);
      // Earlier asides: opens the panel and the list; again puts the list away.
      await page.keyboard.press("Meta+y"); await menu.waitFor(); await until(page, /^menu menu-item.*港口的水深/);
      await shot(page, "history");
      await page.keyboard.press("Meta+y"); await menu.waitFor({ state: "detached" });
      await page.keyboard.press("Meta+y"); await until(page, /港口的水深/);
      await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
      await wait(page, ".side-pane.open", ["港口的水深", "月球的距离"]);
      // Also from the changes, which have no such list of their own.
      await page.keyboard.press("Meta+Shift+d"); await side.locator('[role=tab][aria-selected="true"]', { hasText: "改动" }).filter({ visible: true }).waitFor();
      await page.keyboard.press("Meta+y"); await until(page, /^menu menu-item.*月球的距离/);
      await page.keyboard.press("Escape"); await menu.waitFor({ state: "detached" });
      // Closing, where the focus is: the asides one by one, then their panel.
      await page.keyboard.press("Meta+4"); await until(page, /^side-pane TEXTAREA/);
      await page.keyboard.press("Meta+w"); await wait(page, ".side-pane.open", ["港口的水深", "改动"]); await until(page, /^side-pane TEXTAREA/);
      await page.keyboard.press("Meta+w"); await wait(page, ".side-pane.open", ["改动"]);
      // Without waiting for the focus: the key is for the column it is on its way to, not for the code.
      await page.keyboard.press("Meta+4"); await page.keyboard.press("Meta+w"); await side.waitFor({ state: "detached" }); await until(page, /^main TEXTAREA/);
      // From the conversation: the files, then the column; then nothing more.
      await page.keyboard.press("Meta+w"); await wait(page, ".code-pane", ["moon.py", "tides.py"]); await until(page, /^code-pane cm-content/);
      await page.keyboard.type("# "); await page.keyboard.press("Meta+w"); await wait(page, ".code-pane", ["moon.py"]);
      await page.keyboard.press("Meta+w"); await wait(page, ".code-pane", []); await until(page, /^code-pane blank-path/);
      await page.keyboard.press("Meta+w"); await code.waitFor({ state: "detached" }); await until(page, /^main TEXTAREA/);
      await page.keyboard.press("Meta+w"); await page.waitForTimeout(200);
      assert.equal(await page.locator(".pane-slot:not([hidden]) article.assistant").count(), 1);
      // A panel first; the menu of the Mac app does the same.
      await page.evaluate(() => window.dispatchEvent(new Event("rymoux:settings"))); await page.locator(".settings-tabs").waitFor(); await page.waitForFunction(() => document.activeElement?.closest(".settings-panel"));
      await page.keyboard.press("Meta+w"); await page.locator(".settings-tabs").waitFor({ state: "detached" });
      await page.keyboard.press("Meta+o"); await file(page, "moon.py"); await wait(page, ".code-pane", ["moon.py"]);
      await page.evaluate(() => window.dispatchEvent(new Event("rymoux:close"))); await wait(page, ".code-pane", []);
      await page.keyboard.press("Meta+/"); await page.locator(".commands").waitFor(); await shot(page, "commands");
      await page.keyboard.press("Meta+w"); await page.locator(".commands").waitFor({ state: "detached" });
      await page.close();
    })(),
    (async () => { // pictures and PDFs
      const page = await open();
      const state = () => page.evaluate(() => { const box = document.querySelector(".pdf-scroll")!, at = box.getBoundingClientRect(), sheet = document.querySelector(".pdf-page")!.getBoundingClientRect();
        return { width: sheet.width, height: sheet.height, left: sheet.left - at.left, top: sheet.top - at.top, right: at.right - sheet.right, bottom: at.bottom - sheet.bottom, scale: document.querySelector(".pdf-scale")!.textContent }; });
      const show = async (name: string) => { await file(page, name); await page.locator(`.pdf-scroll[aria-label="${name}"] .pdf-page img`).first().waitFor(); await page.waitForTimeout(300); return state(); };
      const near = (a: number, b: number, by = 1.5) => Math.abs(a - b) <= by;
      await page.keyboard.press("Meta+j");
      for (const name of ["day.png", "year.png", "dot.png", "moon.svg", "poster.pdf"]) {
        const at = await show(name);
        assert.ok(near(at.left, at.right) && near(at.top, at.bottom) && at.left > 10 && at.top > 10, `${name} whole, in the middle: ${JSON.stringify(at)}`);
        if (["year.png", "moon.svg"].includes(name)) await shot(page, name.replace(/\..*/, ""));
      }
      assert.equal((await show("dot.png")).width, 32, "not blown up");
      const log = await show("log.png");
      assert.ok(log.width === 260 && near(log.top, 20) && near(log.left, log.right), "a long one from its top: " + JSON.stringify(log));
      await shot(page, "long");
      // Dragging moves a picture that is all on screen, but never out of sight.
      const fitted = await show("day.png"), box = (await page.locator(".pdf-scroll").boundingBox())!, middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const pull = async (x: number, y: number) => { await page.mouse.move(middle.x, middle.y); await page.mouse.down(); await page.mouse.move(middle.x + x, middle.y + y, { steps: 5 }); await page.mouse.up(); };
      await pull(90, -60);
      const moved = await state();
      assert.ok(near(moved.left - fitted.left, 90) && near(moved.top - fitted.top, -60) && moved.width === fitted.width, "dragged: " + JSON.stringify(moved));
      await page.keyboard.press("0");
      for (let i = 0; i < 6; i++) await pull(200, 0);
      assert.ok(near((await state()).left, box.width / 2, 2), "its edge stops in the middle");
      // The wheel with ⌘ and a pinch zoom around the pointer.
      await page.keyboard.press("0");
      const point = { x: fitted.left + fitted.width * 0.25, y: fitted.top + fitted.height * 0.3 };
      const under = async () => { const at = await state(); return [(point.x - at.left) / at.width, (point.y - at.top) / at.height]; };
      await page.mouse.move(box.x + point.x, box.y + point.y);
      await page.keyboard.down("Meta"); await page.mouse.wheel(0, -120); await page.keyboard.up("Meta"); await page.waitForTimeout(250);
      const [across, down] = await under();
      assert.ok((await state()).width > fitted.width * 2 && near(across, 0.25, 0.01) && near(down, 0.3, 0.01), `under the pointer: ${across} ${down}`);
      await shot(page, "zoomed");
      await page.mouse.dblclick(middle.x, middle.y); await page.waitForTimeout(250);
      assert.ok(near((await state()).width, fitted.width), "a double click shows all of it again");
      await page.mouse.dblclick(middle.x, middle.y); await page.waitForTimeout(250);
      assert.ok(near((await state()).width, fitted.width * 2.5, 3), "and another comes closer");
      // The large viewer is still there; ⌘W leaves it.
      await page.locator(".pdf-bar button").last().click(); await page.locator(".figure-dialog img").waitFor();
      await page.keyboard.press("Meta+w"); await page.locator(".figure-dialog").waitFor({ state: "detached" });
      // A page lying across is shown whole between the others.
      const report = await show("report.pdf"), widths = await page.locator(".pdf-page").evaluateAll((all) => all.map((one) => one.getBoundingClientRect().width));
      assert.ok(near(report.left, 12) && widths.every((width) => near(width, widths[0])), "as wide as the others: " + widths);
      assert.match(await page.locator(".pdf-bar").innerText(), /1 \/ 3/);
      await shot(page, "report");
      await file(page, "broken.png"); await page.getByText("这张图片在这里打不开").waitFor();
      await page.close();
      const dark = await open("dark");
      await dark.keyboard.press("Meta+j"); await file(dark, "moon.svg"); await dark.locator(".pdf-page img").waitFor(); await shot(dark, "dark");
      await dark.close();
    })(),
  ]);

  // The window as it was left, after the app was closed and started again. Another conversation is newer.
  const page = await open();
  await page.keyboard.press("Meta+j");
  await file(page, "tides.py"); await file(page, "day.png");
  await page.evaluate(() => { const data = new DataTransfer(); data.items.add(new File(["x"], "harbour.py")); document.querySelector(".code-pane-body")!.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data })); });
  await wait(page, ".code-pane", ["tides.py", "day.png", "harbour.py"]);
  await page.locator(".code-pane [role=tab]", { hasText: "day.png" }).click();
  await page.keyboard.press("Meta+y"); await until(page, /^menu menu-item/); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
  await wait(page, ".side-pane.open", ["港口的水深", "大潮和小潮"]);
  await page.locator(".side-pane.open .side-new").filter({ visible: true }).click();
  await wait(page, ".side-pane.open", ["港口的水深", "大潮和小潮", "新对话"]);
  await page.locator(".side-pane.open [role=tab]", { hasText: "港口的水深" }).filter({ visible: true }).click();
  // Left on the page for a new conversation: still the conversation before it.
  await page.locator(".nav-row.new-chat").click(); await page.locator(".welcome").waitFor();
  // Its picture is there first: WebKit reports what a page was still loading when it is left.
  await page.locator('.nebula canvas:not([data-state="loading"])').waitFor();
  const again = async () => { await page.goto("about:blank"); await stop(); stop = await start(); await page.goto(`http://127.0.0.1:${port}/?token=t`); };
  await again();
  await page.locator('.nav-row.selected .nav-main[title="潮汐周期"]').waitFor();
  await wait(page, ".code-pane", ["tides.py", "day.png", "harbour.py"]);
  await page.locator('.code-pane [role=tab][aria-selected="true"]', { hasText: "day.png" }).waitFor();
  await page.locator(".pdf-page img").waitFor();
  await wait(page, ".side-pane.open", ["港口的水深", "大潮和小潮", "新对话"]);
  await page.locator('.side-pane.open [role=tab][aria-selected="true"]', { hasText: "港口的水深" }).filter({ visible: true }).waitFor();
  await until(page, /^main TEXTAREA/);
  await shot(page, "again");
  await page.locator(".code-pane [role=tab]", { hasText: "harbour.py" }).click();
  await page.locator(".cm-content", { hasText: "depth = 4.2" }).waitFor();
  // Closed columns stay closed; a conversation that is gone gives way to the latest.
  await page.keyboard.press("Meta+j"); await page.keyboard.press("Meta+."); await page.locator(".code-pane").waitFor({ state: "detached" });
  await again();
  await page.locator('.nav-row.selected .nav-main[title="潮汐周期"]').waitFor(); await page.waitForTimeout(400);
  assert.equal(await page.locator(".code-pane, .side-pane.open").count(), 0);
  await page.goto("about:blank"); await stop();
  await new Store(join(root, "data")).init().then(() => rm(join(root, "data", "sessions", tides.id), { recursive: true }));
  stop = await start();
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  await page.locator('.nav-row.selected .nav-main[title="灯塔笔记"]').waitFor();
  console.log("ux23: closing, file list, asides, pictures, PDFs and the last window pass");
} finally {
  await browser.close();
  await stop();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
