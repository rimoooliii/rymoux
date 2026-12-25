// UX24 in a real page: every conversation comes back as it was left, on returning to it and after a restart: where it
// was being read, its files and the place in each, its asides and theirs. The asides listed are its own, never those of
// the project's other conversations, which wait behind a line of their own. Run after npm run build with node --import tsx tests/ux24-webkit.ts. The Mac app's part
// (drawing PDF pages) is stood in for here; the content is made up.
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
const root = await mkdtemp(join(tmpdir(), "rymoux-ux24-")), project = join(root, "garden"), evidence = "tasks/evidence";
await mkdir(project);
await mkdir(evidence, { recursive: true });
await writeFile(join(project, "beds.py"), Array.from({ length: 300 }, (_, i) => `bed_${i + 1} = ${i * 3}`).join("\n") + "\n");
await writeFile(join(project, "plan.md"), "# 菜园计划\n\n" + Array.from({ length: 60 }, (_, i) => `## 第 ${i + 1} 周\n\n浇水、松土，记下长势。\n`).join("\n"));
await writeFile(join(project, "atlas.pdf"), "%PDF-1.4 " + JSON.stringify(Array.from({ length: 12 }, () => [400, 560])));
const store = new Store(join(root, "data"));
await store.init();
const say = async (id: string, question: string, answer: string) => { await new Promise((done) => setTimeout(done, 5)); await store.append(id, record("user", question)); await store.append(id, record("assistant", answer, { runtimeId: "claude", status: "complete" })); };
const long = async (id: string, about: string) => { for (let turn = 1; turn <= 12; turn++) await say(id, `${about}：第 ${turn} 问`, `第 ${turn} 答。\n\n` + "先看土壤的湿度，再决定浇多少水。\n\n".repeat(8)); };
const beds = await store.create({ cwd: project, title: "菜畦怎么排" }, "claude"), seeds = await store.create({ cwd: project, title: "种子清单" }, "claude"), tools = await store.create({ cwd: project, title: "工具清单" }, "claude"), pond = await store.create({ title: "小池塘" }, "claude");
await long(beds.id, "菜畦"); await long(seeds.id, "种子"); await say(tools.id, "要哪些工具", "铲子和水壶。"); await say(pond.id, "池塘多深", "半米。");
const asides: Record<string, string> = {};
for (const [title, parentId] of [["番茄的间距", beds.id], ["豌豆的架子", beds.id], ["发芽的温度", seeds.id], ["鱼的种类", pond.id]] as const) { const aside = await store.create({ cwd: parentId === pond.id ? undefined : project, title, parentId }, "codex"); asides[title] = aside.id; if (title === "番茄的间距") await long(aside.id, "番茄"); else await say(aside.id, title + "？", "见侧栏。"); }

async function start() {
  const { app, runner } = await createApp({ store: new Store(join(root, "data")), port, token: "t", factory: () => ({ alive: false, start: async () => "x", prompt: async () => "end_turn", cancel: async () => {}, respond() {}, kill() {} }) } as never);
  const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
  return async () => { runner.close(); await new Promise<void>((done) => { server.close(() => done()); if ("closeAllConnections" in server) server.closeAllConnections(); }); };
}
let stop = await start();
const browser = await webkit.launch();
const page = await browser.newPage({ viewport: { width: 1640, height: 900 }, deviceScaleFactor: 2 });
page.setDefaultTimeout(8000);
page.on("pageerror", (error) => { if (!/ResizeObserver loop completed/.test(String(error))) throw error; });
await page.addInitScript("globalThis.__name = (value) => value");
await page.addInitScript(() => {
  const pdf = { postMessage: async (message: { open?: string; page?: number; text?: number }) => message.open !== undefined ? { id: "a", pages: JSON.parse(atob(message.open).slice(9)) } : message.text !== undefined ? [] : message.page === undefined ? null
    : "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 560"><rect width="400" height="560" fill="#fff"/><text x="60" y="280" font-size="60">${message.page + 1}</text></svg>`) };
  Object.assign(window, { webkit: { messageHandlers: { pdf } } });
});
const go = async (title: string) => { await page.locator(`.nav-main[title="${title}"]`).click(); await page.locator(`.nav-row.selected .nav-main[title="${title}"]`).waitFor(); await page.locator(".pane-slot:not([hidden]) .thread:not(.warming) article.assistant").last().waitFor(); };
/** What the reader sees: the message at the top edge of a conversation and how far from it. */
const reading = (pane: string) => page.evaluate((pane) => {
  const box = [...document.querySelectorAll(pane + " .scroller")].find((node) => node.getClientRects().length)!, top = box.getBoundingClientRect().top;
  const at = [...box.querySelectorAll(".thread > *")].findLast((node) => node.getBoundingClientRect().top <= top + 14)!;
  return { text: at.textContent!.trim().slice(0, 12), offset: Math.round(at.getBoundingClientRect().top - top), end: box.scrollHeight - box.clientHeight - box.scrollTop < 4 };
}, pane);
const scroll = (pane: string, by: number) => page.evaluate(([pane, by]) => { [...document.querySelectorAll(pane as string)].find((node) => node.getClientRects().length)!.scrollTop += by as number; }, [pane, by]);
/** Everything about how the window looks: columns, tabs, and the place in what is on screen. */
const look = async () => ({
  ...await page.evaluate(() => {
    const seen = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter((node) => node.getClientRects().length);
    const names = (pane: string) => seen(pane + " .side-tab").map((tab) => (tab.getAttribute("aria-selected") === "true" ? "*" : "") + tab.querySelector(".side-tab-label")!.textContent);
    const top = (selector: string) => { const node = seen(selector)[0]; return node && Math.round(node.scrollTop); };
    return { at: document.querySelector<HTMLElement>(".nav-row.selected .nav-main")?.title, code: names(".code-pane"), side: names(".side-pane.open"), folded: Boolean(document.querySelector(".main-folded")),
      text: top(".code-pane .cm-scroller"), read: top(".markdown-preview"), scale: seen(".pdf-scale")[0]?.textContent, pages: seen(".pdf-bar > span")[0]?.textContent };
  }),
});
const same = async (wanted: Awaited<ReturnType<typeof look>>, what: string) => { let now = await look(); for (let i = 0; i < 60 && JSON.stringify(now) !== JSON.stringify(wanted); i++) { await page.waitForTimeout(50); now = await look(); } assert.deepEqual(now, wanted, what); };
const settled = async (pane: string, wanted: Awaited<ReturnType<typeof reading>>, what: string) => { let now = await reading(pane); const close = () => now.text === wanted.text && Math.abs(now.offset - wanted.offset) <= 3 && now.end === wanted.end; for (let i = 0; i < 60 && !close(); i++) { await page.waitForTimeout(50); now = await reading(pane); } assert.ok(close(), `${what}: ${JSON.stringify(now)}, was ${JSON.stringify(wanted)}`); };
const again = async () => { await page.waitForTimeout(450); await page.goto("about:blank"); await stop(); stop = await start(); await page.goto(`http://127.0.0.1:${port}/?token=t`); await page.locator(".nav-row.selected").waitFor(); };
const shot = async (name: string) => { await page.waitForTimeout(350); await page.screenshot({ path: join(evidence, `UX24-${name}.jpg`), type: "jpeg", quality: 80 }); };
const main = ".pane-slot:not([hidden])", side = ".side-pane.open", file = (name: string) => page.locator(".code-tree .tree-row", { hasText: name }).click();
const front = (pane: string, label: string) => page.locator(`${pane} [role=tab]`, { hasText: label }).filter({ visible: true }).click();
try {
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  // One conversation: read half way, three files each at a place, two asides, one of them read half way, and a third not sent.
  await go("菜畦怎么排");
  await scroll(main + " .scroller", -2600);
  await page.keyboard.press("Meta+o"); await page.locator(".code-tree .tree-row").first().waitFor();
  await file("beds.py"); await page.locator(".cm-content").waitFor(); await scroll(".code-pane .cm-scroller", 2400);
  await file("plan.md"); await page.locator(".markdown-preview h1").waitFor(); await scroll(".markdown-preview", 1500);
  await file("atlas.pdf"); await page.locator(".pdf-page img").first().waitFor(); await page.waitForTimeout(200);
  await page.locator(".pdf-scroll").focus(); await page.keyboard.press("="); await scroll(".pdf-scroll", 3200); await page.waitForTimeout(300);
  await page.keyboard.press("Meta+y"); await page.locator(".menu.history-menu").waitFor();
  const menu = async () => (await page.locator(".menu.history-menu .menu-text").allInnerTexts());
  assert.deepEqual(await menu(), ["豌豆的架子", "番茄的间距", "同项目其他会话的侧栏"], "its own asides and nothing else");
  await shot("history");
  await page.locator(".menu .menu-item", { hasText: "番茄的间距" }).click();
  await page.locator(side + " article.assistant", { hasText: "第 12 答" }).waitFor(); await page.waitForTimeout(300);
  await scroll(side + " .scroller", -1900);
  await page.locator(side + " .side-new").filter({ visible: true }).click();
  await page.locator(side + " .composer textarea").filter({ visible: true }).fill("还没问完的一句");
  await front(side, "番茄的间距");
  await page.waitForTimeout(500);
  const bedsLook = await look(), bedsMain = await reading(main), bedsSide = await reading(side);
  assert.deepEqual([bedsLook.code, bedsLook.side], [["beds.py", "plan.md", "*atlas.pdf"], ["豌豆的架子", "*番茄的间距", "新对话"]]);
  assert.ok(!bedsMain.end && !bedsSide.end && !/^1 \//.test(bedsLook.pages!), JSON.stringify([bedsMain, bedsSide, bedsLook]));
  await shot("left");
  // Another one: at its end, one file, the conversation folded away, no side panel. A third with nothing beside it.
  await go("种子清单");
  await page.waitForTimeout(300);
  assert.deepEqual([(await look()).code, (await look()).side, (await reading(main)).end], [[], [], true], "nothing of the first one here");
  await page.keyboard.press("Meta+j"); await file("beds.py"); await page.locator(".cm-content").waitFor();
  await page.keyboard.press("Meta+Shift+j"); await page.locator(".main-folded").waitFor(); await page.waitForTimeout(300);
  const seedsLook = await look();
  await page.locator('.nav-main[title="工具清单"]').click(); await page.locator(main + " article.assistant", { hasText: "铲子" }).waitFor();
  const toolsLook = await look();
  assert.deepEqual([toolsLook.code, toolsLook.side, toolsLook.folded], [[], [], false]);
  const all = async (when: string) => {
    await page.locator('.nav-main[title="菜畦怎么排"]').click();
    await same(bedsLook, when); await settled(main, bedsMain, when); await settled(side, bedsSide, when);
    await front(".code-pane", "beds.py"); await page.waitForFunction(() => Math.abs(document.querySelector(".cm-scroller")!.scrollTop - 2400) < 3);
    await front(".code-pane", "plan.md"); await page.waitForFunction(() => Math.abs((document.querySelector(".markdown-preview")?.scrollTop ?? 0) - 1500) < 3);
    await front(side, "新对话"); await page.locator(side + " .composer textarea").filter({ visible: true }).waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLTextAreaElement>(".side-pane.open textarea")].some((node) => node.getClientRects().length && node.value === "还没问完的一句"));
    await front(side, "番茄的间距"); await front(".code-pane", "atlas.pdf"); await same(bedsLook, when + ", after looking at each tab");
    await page.locator('.nav-main[title="种子清单"]').click(); await same(seedsLook, when);
    await page.locator('.nav-main[title="工具清单"]').click(); await same(toolsLook, when);
  };
  await all("on returning");
  await again();
  await same(toolsLook, "the last conversation after a restart");
  await all("after a restart");
  // Started on the one that was left with everything open.
  await page.locator('.nav-main[title="菜畦怎么排"]').click(); await same(bedsLook, "once more");
  await again();
  await same(bedsLook, "at the start"); await settled(main, bedsMain, "at the start"); await settled(side, bedsSide, "at the start");
  await shot("again");
  // Each conversation lists its own: one of the same project without any has none.
  await page.locator('.nav-main[title="工具清单"]').click();
  await page.keyboard.press("Meta+y"); await page.locator(".menu.history-menu").waitFor();
  assert.deepEqual(await menu(), ["同项目其他会话的侧栏"], "nothing of the others is shown");
  await page.locator(".history-menu .menu-hint", { hasText: "这个会话还没有侧栏记录" }).waitFor();
  await shot("folded");
  // Opened, each says where it belongs, and going to one goes there. The next time the line is closed again.
  const others = page.locator(".menu .menu-item[aria-expanded]");
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
  assert.equal(await others.getAttribute("aria-expanded"), "true");
  assert.deepEqual((await page.locator(".menu .menu-item.described").allInnerTexts()).map((text) => text.split(/\s*\n\s*/)), [["发芽的温度", "种子清单"], ["豌豆的架子", "菜畦怎么排"], ["番茄的间距", "菜畦怎么排"]]);
  await shot("unfolded");
  await page.locator(".menu .menu-item", { hasText: "豌豆的架子" }).click();
  await page.locator('.nav-row.selected .nav-main[title="菜畦怎么排"]').waitFor(); assert.ok((await look()).side.includes("*豌豆的架子"));
  await page.locator('.nav-main[title="工具清单"]').click(); await page.keyboard.press("Meta+y"); await others.waitFor();
  assert.equal(await others.getAttribute("aria-expanded"), "false");
  await page.keyboard.press("Escape"); await page.locator(".menu.history-menu").waitFor({ state: "detached" });
  await page.locator('.nav-main[title="种子清单"]').click();
  await page.keyboard.press("Meta+y"); await page.locator(".menu.history-menu").waitFor();
  assert.deepEqual(await menu(), ["发芽的温度", "同项目其他会话的侧栏"]);
  await page.keyboard.press("Escape"); await page.locator(".menu.history-menu").waitFor({ state: "detached" });
  // Its last tab closed, the panel opens with what was said there before, not empty; also after a restart. ⌘; starts a new one.
  const tabs = async (wanted: string[]) => { for (let i = 0; i < 60 && String((await look()).side) !== String(wanted); i++) await page.waitForTimeout(50); assert.deepEqual((await look()).side, wanted); };
  await page.locator(side + ' [role=tab] button').filter({ visible: true }).click(); await page.locator(side).waitFor({ state: "detached" });
  await page.keyboard.press("Meta+."); await tabs(["*发芽的温度"]);
  await page.locator(side + ' [role=tab] button').filter({ visible: true }).click(); await page.locator(side).waitFor({ state: "detached" });
  await again(); await page.locator('.nav-row.selected .nav-main[title="种子清单"]').waitFor(); await tabs([]);
  await page.keyboard.press("Meta+."); await tabs(["*发芽的温度"]);
  await page.keyboard.press("Meta+;"); await tabs(["发芽的温度", "*新对话"]);
  // What is done with an aside is in the menu of its tab, from the keyboard too.
  await page.locator(side + " [role=tab]", { hasText: "发芽的温度" }).filter({ visible: true }).click({ button: "right" });
  await tabs(["*发芽的温度", "新对话"]);
  assert.deepEqual(await page.locator(".menu.context .menu-item").allInnerTexts(), ["重命名", "会话记忆…", "选择消息导出…"]);
  assert.equal(await page.locator(".menu.context .menu-chips button").count(), 5);
  await shot("tab");
  await page.locator(".menu.context .menu-item", { hasText: "重命名" }).click();
  await page.locator(".dialog input").fill("发芽要几度"); await page.keyboard.press("Enter"); await tabs(["*发芽要几度", "新对话"]);
  await page.locator(side + " [role=tab]", { hasText: "发芽要几度" }).filter({ visible: true }).focus(); await page.keyboard.press("Control+Enter");
  await page.locator(".menu.context .menu-item", { hasText: "会话记忆" }).click(); await page.locator(".session-memory").waitFor();
  await page.keyboard.press("Escape"); await page.locator(".session-memory").waitFor({ state: "detached" });
  // The sessions list, stepped aside for lack of room, comes with the first ⌘B.
  await page.locator('.nav-main[title="菜畦怎么排"]').click(); await page.setViewportSize({ width: 1200, height: 900 });
  await page.locator(".sidebar-hidden").waitFor();
  await page.keyboard.press("Meta+b"); await page.locator(".app:not(.sidebar-hidden)").waitFor();
  // A deleted conversation leaves nothing behind.
  await page.goto("about:blank"); await stop();
  await rm(join(root, "data", "sessions", seeds.id), { recursive: true });
  stop = await start(); await page.goto(`http://127.0.0.1:${port}/?token=t`); await page.locator(".nav-row.selected").waitFor({ state: "attached" }); await page.waitForTimeout(400);
  assert.deepEqual(await page.evaluate((ids) => ids.map((id) => localStorage.getItem("rymoux.place." + id) !== null), [seeds.id, beds.id]), [false, true]);
  // What 0.6.2 had kept, for the conversation last on screen only, is taken over.
  await page.evaluate((session) => { for (const key of Object.keys(localStorage)) if (/^rymoux\.(place\.|last)/.test(key)) localStorage.removeItem(key); localStorage.setItem("rymoux.window", JSON.stringify({ session, code: { files: ["beds.py", "plan.md"], active: "plan.md", open: true }, side: { tabs: [], active: 0, open: true } })); }, beds.id);
  await page.goto("about:blank"); await page.goto(`http://127.0.0.1:${port}/?token=t`); await page.locator(".markdown-preview").waitFor();
  assert.deepEqual([(await look()).at, (await look()).code, await page.evaluate(() => localStorage.getItem("rymoux.window"))], ["菜畦怎么排", ["beds.py", "*plan.md"], null]);
  console.log("ux24: every conversation comes back as it was left, with its own asides");
} finally {
  await browser.close();
  await stop();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
