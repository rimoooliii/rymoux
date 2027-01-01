import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { chromium, webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { Store, record } from "../src/server/store.js";
import { remove } from "./here.js";

// Synthetic approval, saved SVG and side-tab equation.
const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await realpath(await mkdtemp(join(tmpdir(), "rx-first-turn-")));
process.env.CODEX_HOME = join(root, "catalog");
const cwd = join(root, "测量记录");
await mkdir(cwd);
await writeFile(join(cwd, "notes.txt"), "示例");
const store = new Store(join(root, "data"));
await store.init();
const settings = await store.settings();
settings.runtimes = settings.runtimes.filter(r => r.id === "codex");
settings.activeRuntimeId = "codex";
await store.saveSettings(settings);

const main = await store.create({ cwd, title: "波形测量" }, "codex");
const side = await store.create({ parentId: main.id, title: "推导" }, "codex");
await writeFile(join(cwd, "curve.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="120" viewBox="0 0 300 120"><rect width="300" height="120" fill="white"/><path d="M10 60 Q45 0 80 60 T150 60 T220 60 T290 60" fill="none" stroke="#187198" stroke-width="1"/><text x="10" y="22" font-size="11">Amplitude (V)</text></svg>');
await store.append(main.id, record("user","展示波形"));
await store.append(main.id, record("assistant","![测量图](curve.svg)",{ runtimeId:"codex", status:"complete" }));
await store.append(side.id, record("user","推导"));
await store.append(side.id, record("assistant","$$\n" + Array(20).fill("\\frac{a_{i}}{b_{i+1}}").join("+") + "\n$$",{ runtimeId:"codex", status:"complete" }));
await mkdir("tasks/evidence/WIN9", { recursive: true });
let finish = () => {};
const { app, runner } = await createApp({
  store, port, token: "fixture", factory: (config, emit) => ({
    alive: true, async start() { return config.id; }, async restore() { return true; }, async cancel() { }, respond() { finish(); }, kill() { finish(); },
    async prompt() {
      emit({ type: "permission", permission: { requestId: "view", kind: "read", title: "读取 " + "示例数据/".repeat(450) + "末尾.csv",
        input: { paths: Array(150).fill("sample.csv") }, options: [{optionId:"once",kind:"allow_once",name:"允许一次"},{optionId:"deny",kind:"reject_once",name:"拒绝"}] } });
      await new Promise<void>(resolve => { finish = resolve; });
      emit({ type: "text", text: "这是第一条回复。" }); return "end_turn"; }
  })
});
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });

const edge = process.argv.includes("--edge");
const browser = edge ? await chromium.launch({ channel: "msedge", timeout: 12000 }) : await webkit.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 810 }, ...(!edge && { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/605.1.15" }) });
  const errors: string[] = [];
  page.on("pageerror", e => { if (!/ResizeObserver loop/.test(e.message)) errors.push(e.message); });
  page.setDefaultTimeout(6000);
  await page.addInitScript(`
    localStorage.setItem("rymoux.appearance","dark");
    localStorage.setItem("rymoux.density","compact");
    localStorage.setItem("rymoux.leftWidth","238");
    localStorage.setItem("rymoux.language","zh");
    window.__TAURI_INTERNALS__={invoke:async name=>name==="choose_workspace"?${JSON.stringify(cwd)}:undefined};
  ` + await readFile("desktop/windows/shell/page.js", "utf8"));
  await page.goto(`http://127.0.0.1:${port}/?token=fixture`);
  await page.locator('.nav-main[title="波形测量"]').click();
  const img = page.locator("img.figure-preview:visible").first();
  await img.click({button: "right"});
  const save = page.waitForResponse(r => r.url().endsWith("/knowledge") && r.request().method() === "POST");
  await page.getByRole("menuitem",{ name:"收藏", exact:true }).click();
  assert.ok((await save).ok());
  await page.locator(".nav-row", { hasText: "收藏" }).first().click();
  const card = page.locator(".card-picture");
  await card.waitFor();
  assert.ok(await card.evaluate((img: HTMLImageElement) => img.naturalWidth >= 3000));
  await card.click();
  await page.locator(".figure-dialog[open]").waitFor();
  await page.keyboard.press("+");
  await page.locator(".figure-dialog").getByText("125%").waitFor();
  await page.screenshot({ path:"tasks/evidence/WIN9/card.png" });
  await page.keyboard.press("Escape");
  await page.locator('[aria-label="关闭收藏"]').click();
  await page.locator('[aria-label="打开协作侧栏"]').click();
  const formula = page.locator(".side-pane .katex-display").first();
  await formula.waitFor();
  await page.evaluate(() => document.fonts.ready);
  await formula.screenshot({ path: "tasks/evidence/WIN9/formula.png" });
  assert.ok(await formula.evaluate(el => {
    el.scrollLeft = 60;
    return el.scrollLeft > 0 && el.getBoundingClientRect().bottom - el.firstElementChild!.getBoundingClientRect().bottom >= 12;
  }));
  const input = page.locator(".pane-slot:not([hidden]) .composer textarea");
  await input.fill("查看数据");
  await input.press("Enter");
  const request = page.locator("section.permission");
  await request.locator("summary").click();
  const action = request.locator("button.primary").first();
  await action.waitFor();
  assert.ok(await request.locator(".permission-request").evaluate(el => el.scrollHeight > el.clientHeight && el.clientHeight <= 240));
  await page.waitForTimeout(320);
  assert.ok(await action.evaluate(el => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.x + 5, r.y + 5)?.closest("button") === el;
  }));
  await page.screenshot({path:"tasks/evidence/WIN9/approval.png"});
  await action.click();
  await request.waitFor({state:"detached"});
  assert.deepEqual(errors, []);
  console.log("Saved SVG, zoom, scroll clearance and long approval OK");
} finally {
  finish();
  await browser.close();
  runner.close();
  server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await runner.settle();
  await remove(root);
}
