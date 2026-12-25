// UX20 in a real page: Markdown as it reads, the PDF viewer, working without the mouse, only the nebula, and the dark
// colours. Run after npm run build with node --import tsx tests/ux20-webkit.ts. The Mac app's part (drawing PDF pages)
// is stood in for here; the content is made up.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
const root = await mkdtemp(join(tmpdir(), "rymoux-ux20-")), project = join(root, "oscillator"), evidence = "tasks/evidence";
await mkdir(join(project, "notes"), { recursive: true });
await mkdir(evidence, { recursive: true });
await writeFile(join(project, "levels.py"), "# 谐振子能级\nomega = 2.0\n\ndef level(n):\n    return (n + 0.5) * omega\n\nprint([level(n) for n in range(6)])\n");
await writeFile(join(project, "notes", "levels.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 90"><path d="M40 70H260M40 50H260M40 30H260" stroke="#2d5b8a" stroke-width="2"/></svg>');
await writeFile(join(project, "notes", "summary.md"), "---\ntitle: 谐振子\n---\n\n# 谐振子小结\n\n能级是 $E_n=\\hbar\\omega(n+\\tfrac12)$，**间隔相等**。\n\n| n | E |\n|---|---|\n| 0 | 0.5 |\n| 1 | 1.5 |\n\n![三条能级](levels.svg)\n\n程序在 [levels.py](../levels.py)。\n");
await writeFile(join(project, "paper.pdf"), "%PDF-1.4\n");
const store = new Store(join(root, "data"));
await store.init();
const quantum = await store.create({ cwd: project, title: "谐振子能级" }, "claude");
for (let turn = 1; turn <= 4; turn++) {
  await store.append(quantum.id, record("user", `第 ${turn} 个问题：能级怎么算`));
  await store.append(quantum.id, record("assistant", `第 ${turn} 个回答。\n\n` + "由升降算符得到，每次升高一个能量单位。\n\n".repeat(6), { runtimeId: "claude", status: "complete" }));
}
const optics = await store.create({ cwd: project, title: "光学笔记" }, "claude");
await store.append(optics.id, record("user", "什么是光程"));
await store.append(optics.id, record("assistant", "折射率乘以路程。", { runtimeId: "codex", status: "complete",
  tools: [{ id: "a", title: "rg 光程 notes", status: "completed" }, { id: "b", title: "sed -n 1,40p notes/optics.md", status: "completed" }],
  remarks: [{ text: "我先查笔记里有没有现成的定义。", at: 0 }, { text: "找到了，核对一下单位再回答。", at: 1 }] }));
const { app, runner } = await createApp({ store: new Store(join(root, "data")), port, token: "t", factory: () => ({ alive: false, start: async () => "x", prompt: async () => "end_turn", cancel: async () => {}, respond() {}, kill() {} }) } as never);
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
async function open(colorScheme: "light" | "dark" = "light") {
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, colorScheme });
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => { throw error; });
  await page.addInitScript("globalThis.__name = (value) => value");
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => { document.documentElement.dataset.desktop = "macos"; });
    // Three pages of 400 by 560 points with one line each.
    const drawn: { page: number; width: number }[] = [];
    const pdf = { postMessage: async (message: { open?: string; page?: number; width?: number; text?: number }) => {
      if (message.open !== undefined) return { id: "a", pages: [[400, 560], [400, 560], [400, 560]] };
      if (message.text !== undefined) return [["谐振子的能级 Energy levels", 40, 40, 240, 20, 0]];
      if (message.page === undefined) return null;
      drawn.push({ page: message.page, width: message.width! });
      return "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 560"><rect width="400" height="560" fill="#fff"/><text x="40" y="56" font-size="18" textLength="240">谐振子的能级 Energy levels</text><text x="40" y="100" font-size="13">E0 = 0.5   E1 = 1.5   E2 = 2.5</text></svg>`);
    } };
    Object.assign(window, { drawn, webkit: { messageHandlers: { pdf } } });
  });
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  await page.locator('.nav-main[title="谐振子能级"]').click();
  await page.locator(".pane-slot:not([hidden]) article.assistant").last().waitFor();
  return page;
}
const focus = (page: Page) => page.evaluate(() => { const at = document.activeElement!; return (["sidebar", "code-pane", "side-pane", "main"].find((name) => at.closest("." + name)) ?? "") + " " + (at.className || at.tagName) + " " + (at.getAttribute("title") ?? at.getAttribute("aria-label") ?? ""); });
const until = async (page: Page, wanted: RegExp) => { for (let i = 0; i < 60; i++) { if (wanted.test(await focus(page))) return; await page.waitForTimeout(50); } assert.match(await focus(page), wanted); };
const file = async (page: Page, ...names: string[]) => { for (const name of names) await page.locator(".code-tree .tree-row", { hasText: name }).click(); };
try {
  await Promise.all([
    (async () => { // Markdown and PDF
      const page = await open();
      await page.keyboard.press("Meta+j");
      await file(page, "notes", "summary.md");
      const reading = page.locator(".markdown-preview");
      await reading.locator("h1", { hasText: "谐振子小结" }).waitFor();
      assert.equal(await reading.locator(".katex").count(), 1, "formulas are set");
      assert.equal(await reading.locator("td").count(), 4, "tables too");
      await page.waitForFunction(() => { const image = document.querySelector<HTMLImageElement>(".markdown-preview img"); return image && image.naturalWidth > 0; });
      await page.screenshot({ path: join(evidence, "UX20-markdown.png") });
      // To the source and back, by key; an edit shows in the rendering.
      await page.keyboard.press("Meta+Shift+v");
      await page.locator(".cm-content").click();
      await page.keyboard.press("Meta+ArrowDown");
      await page.keyboard.type("新加的一句。");
      await page.keyboard.press("Meta+Shift+v");
      await reading.getByText("新加的一句。").waitFor();
      await page.locator(".code-status", { hasText: "已保存" }).waitFor();
      assert.match(await readFile(join(project, "notes", "summary.md"), "utf8"), /新加的一句。$/);
      await reading.locator(".workspace-link", { hasText: "levels.py" }).click();
      await page.locator('.code-tabs [role=tab][aria-selected="true"]', { hasText: "levels.py" }).waitFor();

      await file(page, "paper.pdf");
      await page.locator(".pdf-page img").first().waitFor();
      const state = () => page.evaluate(() => { const box = document.querySelector(".pdf-scroll")!, sheet = document.querySelector(".pdf-page")!.getBoundingClientRect(), at = box.getBoundingClientRect(); return { width: sheet.width, left: sheet.left - at.left, top: sheet.top - at.top, room: box.clientWidth, x: box.scrollLeft, y: box.scrollTop }; });
      const fitted = await state();
      assert.ok(Math.abs(fitted.width + 2 * fitted.left - fitted.room) < 2 && fitted.left < 30, "fits the width: " + JSON.stringify(fitted));
      assert.match(await page.locator(".pdf-bar").innerText(), /1 \/ 3/);
      await page.screenshot({ path: join(evidence, "UX20-pdf.png") });
      // A pinch zooms around the pointer.
      const box = (await page.locator(".pdf-scroll").boundingBox())!, point = { x: 200, y: 150 };
      const under = async () => { const now = await state(); return [(point.x - now.left) / now.width, (point.y - now.top) / now.width]; };
      const before = await under();
      await page.evaluate(({ x, y }) => {
        const node = document.querySelector(".pdf-scroll")!;
        for (const [type, scale] of [["gesturestart", 1], ["gesturechange", 1.5], ["gesturechange", 2]] as const) node.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale, clientX: x, clientY: y }));
      }, { x: box.x + point.x, y: box.y + point.y });
      const zoomed = await state(), after = await under();
      assert.ok(Math.abs(zoomed.width / fitted.width - 2) < 0.02, "twice as large");
      assert.ok(Math.abs(after[0] - before[0]) < 0.01 && Math.abs(after[1] - before[1]) < 0.01, `the same place under the pointer: ${before} ${after}`);
      await page.waitForFunction((least) => (window as unknown as { drawn: { width: number }[] }).drawn.some(({ width }) => width > least), fitted.width * 1.9);
      // Dragging the paper moves it, on words it selects them.
      await page.mouse.move(box.x + 300, box.y + 420); await page.mouse.down(); await page.mouse.move(box.x + 200, box.y + 300, { steps: 4 }); await page.mouse.up();
      const moved = await state();
      assert.ok(Math.abs(moved.x - zoomed.x - 100) < 2 && Math.abs(moved.y - zoomed.y - 120) < 2, "dragged");
      await page.keyboard.press("0");
      await page.waitForTimeout(250);
      assert.ok(Math.abs((await state()).width - fitted.width) < 1, "0 fits the width again");
      const words = (await page.locator(".pdf-page text").first().boundingBox())!;
      await page.mouse.dblclick(words.x + words.width * 0.7, words.y + words.height / 2);
      assert.match(await page.evaluate(() => String(document.getSelection())), /Energy|levels/);
      await page.locator(".pdf-scroll").focus();
      await page.keyboard.press("=");
      await page.waitForTimeout(250);
      assert.ok((await state()).width > fitted.width * 1.15, "+ enlarges");
      await page.close();
    })(),
    (async () => { // without the mouse
      const page = await open();
      await page.keyboard.press("Meta+l"); await until(page, /^main TEXTAREA/);
      await page.keyboard.press("Meta+1"); await until(page, /^sidebar nav-main 谐振子能级/);
      await page.waitForTimeout(150);
      await page.screenshot({ path: join(evidence, "UX21-focus.png") });
      assert.notEqual(await page.evaluate(() => getComputedStyle(document.activeElement!.parentElement!).boxShadow), "none", "where the keyboard is can be seen");
      await page.keyboard.press("ArrowUp"); await until(page, /^sidebar nav-main 光学笔记|^sidebar nav-main .*oscillator/);
      while (!/光学笔记/.test(await focus(page))) await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowLeft"); await until(page, /oscillator/);
      await page.keyboard.press("ArrowLeft"); await page.locator('.nav-main[title="光学笔记"]').waitFor({ state: "detached" });
      await page.keyboard.press("ArrowRight"); await page.locator('.nav-main[title="光学笔记"]').waitFor();
      while (!/光学笔记/.test(await focus(page))) await page.keyboard.press("ArrowDown");
      // The right-click menu, its entries, and the focus back where it was.
      await page.keyboard.press("Control+Enter");
      await page.locator(".menu.context").waitFor();
      await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
      assert.match(await page.evaluate(() => document.activeElement!.textContent!), /重命名/);
      await page.waitForTimeout(250);
      await page.screenshot({ path: join(evidence, "UX20-keyboard-menu.png") });
      await page.keyboard.press("Escape"); await until(page, /^sidebar nav-main 光学笔记/);
      await page.keyboard.press("Enter"); await until(page, /^main TEXTAREA/);
      await page.locator('.nav-row.selected .nav-main[title="光学笔记"]').waitFor();
      // What the agent said while it worked is folded with its tools (UX22).
      const reply = page.locator(".pane-slot:not([hidden]) article.assistant");
      assert.doesNotMatch(await reply.locator(".markdown").innerText(), /我先查笔记/);
      assert.match(await reply.locator("details.activity summary").innerText(), /使用了 2 个工具\s*我先查笔记里有没有现成的定义。/);
      await page.waitForTimeout(150);
      await page.screenshot({ path: join(evidence, "UX22-remark-line.png"), clip: { x: 260, y: 40, width: 1180, height: 260 } });
      await reply.locator("details.activity summary", { hasText: "使用了 2 个工具" }).click();
      assert.deepEqual((await reply.locator("details.activity li").allInnerTexts()).map((text) => text.split("\n")[0].slice(0, 6)), ["我先查笔记里", "rg 光程 ", "找到了，核对", "sed -n"]);
      await page.waitForTimeout(150);
      await page.screenshot({ path: join(evidence, "UX22-remarks.png") });
      await page.keyboard.press("Meta+l"); await until(page, /^main TEXTAREA/);
      await page.keyboard.press("Meta+Alt+ArrowDown"); await page.keyboard.press("Meta+Alt+ArrowUp");
      await page.locator('.nav-row.selected .nav-main[title="光学笔记"]').waitFor();
      await page.locator('.nav-main[title="谐振子能级"]').click();
      await page.keyboard.press("Meta+l"); await until(page, /^main TEXTAREA/);
      const scrolled = () => page.evaluate(() => document.querySelector(".pane-slot:not([hidden]) .scroller")!.scrollTop);
      const end = await scrolled();
      await page.keyboard.press("PageUp"); await page.waitForFunction((from) => document.querySelector(".pane-slot:not([hidden]) .scroller")!.scrollTop < from - 300, end);
      await page.keyboard.press("PageDown"); await page.waitForFunction((from) => document.querySelector(".pane-slot:not([hidden]) .scroller")!.scrollTop > from - 5, end);
      // Through the messages; the buttons of one are a Tab away.
      await page.keyboard.press("Meta+ArrowUp"); await page.keyboard.press("Meta+ArrowUp");
      assert.match(await page.evaluate(() => document.activeElement!.textContent!), /第 4 个问题/);
      await page.keyboard.press("Meta+ArrowDown"); await page.keyboard.press("Meta+ArrowDown"); await until(page, /^main TEXTAREA/);
      await page.keyboard.type("草稿"); await page.keyboard.press("Meta+ArrowUp"); await until(page, /^main TEXTAREA/);
      // Files: open the list, walk it, open one, quote from it.
      await page.keyboard.press("Meta+o"); await until(page, /tree-row/);
      while (!/levels\.py/.test(await focus(page))) await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter"); await page.locator(".cm-content", { hasText: "omega = 2.0" }).waitFor();
      await page.keyboard.press("Meta+o"); await until(page, /cm-content/);
      await page.keyboard.press("Shift+ArrowDown"); await page.keyboard.press("Shift+ArrowDown");
      await page.locator(".selection-quote").waitFor();
      await page.keyboard.press("Meta+l"); await until(page, /^main TEXTAREA/);
      await page.locator(".composer-area", { hasText: "levels.py 第 1–2 行" }).waitFor();
      await page.keyboard.press("Meta+3"); await until(page, /cm-content/);
      await page.keyboard.press("Meta+j"); await until(page, /^main TEXTAREA/);
      await page.locator(".code-pane").waitFor({ state: "detached" });
      await page.keyboard.press("Meta+4"); await until(page, /^side-pane TEXTAREA/);
      await page.keyboard.press("Meta+2"); await until(page, /^main TEXTAREA/);
      await page.keyboard.press("Meta+."); await page.locator(".side-pane.open").waitFor({ state: "detached" });
      // Everything by name: a few letters and Enter; the keys behind the panel rest; what cannot be done now is dim.
      await page.keyboard.press("Meta+/");
      const commands = page.locator(".commands");
      await commands.waitFor();
      await page.keyboard.press("Meta+j");
      assert.equal(await page.locator(".code-pane").count(), 0);
      await page.waitForTimeout(250);
      await page.screenshot({ path: join(evidence, "UX21-commands.png") });
      assert.ok(await commands.locator("button", { hasText: "只看星云" }).isDisabled());
      await page.keyboard.type("aside");
      assert.ok((await commands.locator("button").allInnerTexts()).some((text) => text.startsWith("协作侧栏")), "found by the English name too");
      await commands.locator("input").fill("");
      await page.keyboard.type("终端");
      assert.deepEqual(await commands.locator("button").allInnerTexts().then((texts) => texts.map((text) => text.split("\n")[0])), ["终端"]);
      await page.screenshot({ path: join(evidence, "UX21-commands-found.png") });
      await page.keyboard.press("Enter");
      await page.locator(".run-output.terminal").waitFor();
      assert.equal(await commands.count(), 0);
      await page.keyboard.press("Control+`"); await page.locator(".run-output.terminal").waitFor({ state: "detached" });
      await page.keyboard.press("Meta+j"); await page.locator(".code-pane").waitFor({ state: "detached" });
      // With the arrows, and with the mouse.
      await page.keyboard.press("Meta+/"); await commands.waitFor();
      await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
      await page.locator(".code-pane").waitFor();
      await page.keyboard.press("Meta+/"); await commands.waitFor();
      await commands.locator("button", { hasText: "代码栏" }).nth(1).click();
      await page.locator(".code-pane").waitFor({ state: "detached" });
      await page.keyboard.press("Meta+/"); await commands.waitFor();
      await page.keyboard.press("Escape"); await until(page, /^main TEXTAREA/);
      // The settings (⌘, is the app's menu): Tab stays inside, Esc closes them.
      await page.evaluate(() => window.dispatchEvent(new Event("rymoux:settings")));
      await page.locator(".settings-tabs").waitFor();
      await page.waitForFunction(() => document.activeElement?.closest(".settings-panel"));
      await page.keyboard.press("Shift+Tab");
      assert.ok(await page.evaluate(() => Boolean(document.activeElement?.closest(".settings-panel"))));
      await page.keyboard.press("Escape"); await until(page, /^main TEXTAREA/);
      await page.close();
    })(),
    (async () => { // only the nebula; dark
      const page = await open("dark");
      await page.keyboard.press("Meta+j");
      await file(page, "levels.py");
      await page.locator(".cm-content").waitFor();
      await page.mouse.move(700, 2);
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(evidence, "UX20-dark.png") });
      const colours = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("body *")].filter((node) => node.getClientRects().length && [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent!.trim()))
        .map((node) => getComputedStyle(node).color.match(/[\d.]+/g)!.slice(0, 3).map(Number)));
      assert.ok(colours.length > 40);
      for (const [r, g, b] of colours) assert.ok(Math.max(r, g, b) <= 225 && b < Math.max(r, g), `no white, no blue text: ${[r, g, b]}`);
      await file(page, "paper.pdf");
      await page.locator(".pdf-page img").first().waitFor();
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(evidence, "UX20-pdf-dark.png") });

      await page.keyboard.press("Meta+Shift+b");
      assert.equal(await page.locator(".gazing").count(), 0, "nothing to look at in a conversation");
      await page.locator(".nav-row.new-chat").click();
      await page.locator('.nebula canvas:not([data-state="loading"])').waitFor();
      await page.locator(".composer textarea").filter({ visible: true }).fill("还没写完");
      await page.keyboard.press("Meta+Shift+b");
      await page.locator(".gazing").waitFor();
      await page.waitForTimeout(3300);
      await page.keyboard.type("abc");
      const seen = await page.evaluate(() => [".sidebar", ".app > .main", ".nebula-credit", ".nebula-hint"].map((name) => getComputedStyle(document.querySelector(name)!).opacity));
      assert.deepEqual(seen, ["0", "0", "0", "0"]);
      assert.equal((await page.locator(".nebula").boundingBox())!.width, 1440, "the whole window");
      await page.screenshot({ path: join(evidence, "UX20-nebula.png") });
      // ⌘N (the app's menu) turns to another nebula, again and again, and stays; one drawing is left in the end.
      const names = [await page.locator(".nebula-credit").innerText()];
      for (let turn = 0; turn < 3; turn++) {
        await page.evaluate(() => window.dispatchEvent(new Event("rymoux:new-conversation")));
        if (turn === 1) { await page.waitForTimeout(550); await page.screenshot({ path: join(evidence, "UX21-nebula-change.png") }); }
        else await page.waitForTimeout(turn ? 0 : 200);
        names.push(await page.locator(".nebula-credit").first().innerText());
      }
      for (let turn = 1; turn < names.length; turn++) assert.notEqual(names[turn], names[turn - 1], "another one");
      await page.waitForFunction(() => document.querySelectorAll(".nebula").length === 1 && document.querySelector(".nebula canvas:not([data-state=loading])"));
      assert.equal(await page.locator(".gazing").count(), 1, "still looking");
      assert.equal(await page.locator(".nebula").evaluate((node) => getComputedStyle(node).opacity), "1");
      await page.keyboard.press("Escape"); await until(page, /^main TEXTAREA/);
      assert.equal(await page.locator(".composer textarea").filter({ visible: true }).inputValue(), "还没写完", "what was being written is untouched");
      // The credit's links can be reached too.
      assert.ok(await page.evaluate(() => { const link = document.querySelector(".nebula-credit a")!, box = link.getBoundingClientRect(); return document.elementFromPoint(box.left + 5, box.top + 5) === link; }));
      await page.close();
    })(),
  ]);
  console.log("ux20: Markdown, PDF, keyboard, nebula and dark pass");
} finally {
  await browser.close();
  runner.close();
  server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
