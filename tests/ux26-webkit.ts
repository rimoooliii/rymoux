// UX26 in a real page: a long command leaves the buttons of its card in reach; a long formula in the side panel has its
// scroll bar under it; a drawing is collected sharply; and a file changed by hand in one conversation is up to date in
// another. Run after npm run build with node --import tsx tests/ux26-webkit.ts. The content is made up.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import type { Runtime } from "../src/server/types.js";

const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await mkdtemp(join(tmpdir(), "rymoux-ux26-")), project = join(root, "orbits"), evidence = "tasks/evidence";
await mkdir(project); await mkdir(evidence, { recursive: true });
await writeFile(join(project, "orbit.py"), "radius = 1.0\n");
await writeFile(join(project, "orbit.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="260" height="180" viewBox="0 0 260 180"><rect width="260" height="180" fill="#fff"/><ellipse cx="130" cy="90" rx="100" ry="60" fill="none" stroke="#2d5b8a" stroke-width="2"/><circle cx="190" cy="42" r="6" fill="#b4532e"/><text x="86" y="96" font-size="14">近日点与远日点</text></svg>');
const store = new Store(join(root, "data"));
await store.init();
const long = "$$H=\\sum_{i=1}^{N}\\frac{p_i^2}{2m_i}-\\sum_{i<j}\\frac{Gm_im_j}{\\lvert r_i-r_j\\rvert}+\\sum_{i=1}^{N}\\frac{L_i^2}{2m_ir_i^2}-\\frac{3G^2}{2c^2}\\sum_{i\\neq j}\\frac{m_i m_j(m_i+m_j)}{r_{ij}^2}+\\mathcal{O}(c^{-4})$$";
const say = async (id: string, question: string, answer: string) => { await store.append(id, record("user", question)); await store.append(id, record("assistant", answer, { runtimeId: "claude", status: "complete" })); };
const orbit = await store.create({ cwd: project, title: "轨道进动" }, "claude"), other = await store.create({ cwd: project, title: "潮汐锁定" }, "claude");
await say(orbit.id, "画一下轨道", "轨道如下。\n\n![轨道](orbit.svg)\n\n哈密顿量是\n\n" + long);
await say(other.id, "什么是潮汐锁定", "自转和公转同步。");
const aside = await store.create({ cwd: project, title: "哈密顿量", parentId: orbit.id }, "codex");
await say(aside.id, "完整写一遍", "展开后是\n\n" + long + "\n\n短的不受影响：\n\n$$E=\\frac{p^2}{2m}$$");
const script = Array.from({ length: 70 }, (_, i) => `awk 'NR==${i + 1} {print $1, $2}' data/run-${i + 1}.txt`).join("\n");
const answers: (string | null)[] = [];
let done = () => {};
const { app, runner } = await createApp({ store, port, token: "t", factory: (config, emit): Runtime => ({
  alive: true, async start() { return config.id; }, async restore() { return true; }, async cancel() { done(); }, kill() {},
  respond(_id, option) { answers.push(option); done(); },
  async prompt() {
    emit({ type: "permission", permission: { requestId: "p" + answers.length, title: script, kind: "execute", command: script, input: { command: script }, options: [{ optionId: "yes", name: "允许一次", kind: "allow_once" }, { optionId: "no", name: "拒绝一次", kind: "reject_once" }] } });
    await new Promise<void>((resolve) => { done = resolve; });
    emit({ type: "text", text: "看完了。" });
    return "end_turn";
  },
}) });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 760 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => { if (!/ResizeObserver loop completed/.test(String(error))) throw error; });
  await page.addInitScript("globalThis.__name = (value) => value");
  const shot = async (name: string) => { await page.waitForTimeout(350); await page.screenshot({ path: join(evidence, `UX26-${name}.jpg`), type: "jpeg", quality: 80 }); };
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  const go = async (title: string) => { await page.locator(`.nav-main[title="${title}"]`).click(); await page.locator(`.nav-row.selected .nav-main[title="${title}"]`).waitFor(); };
  const main = page.locator(".pane-slot:not([hidden]) > .main");
  await go("轨道进动");

  // A long formula: the bar takes a line of its own, below what is written; a short one has none.
  await page.keyboard.press("Meta+.");
  const displays = page.locator(".side-pane.open .katex-display");
  await displays.nth(1).waitFor(); await page.evaluate(() => document.fonts.ready);
  const bars = await displays.evaluateAll((all) => all.map((node) => { const box = node.getBoundingClientRect(), text = node.querySelector(".katex-html")!.getBoundingClientRect(); return { over: node.scrollWidth > node.clientWidth, bar: (node as HTMLElement).offsetHeight - node.clientHeight, below: box.bottom - (node as HTMLElement).offsetHeight + node.clientHeight - text.bottom }; }));
  assert.ok(bars[0].over && bars[0].bar === 7 && bars[0].below >= 0, "under the formula: " + JSON.stringify(bars));
  assert.ok(!bars[1].over && bars[1].bar === 0, "none where it fits: " + JSON.stringify(bars));
  await shot("formula");
  await page.keyboard.press("Meta+.");

  // Collected, a drawing is larger than its own small size.
  await main.locator("img.figure-preview").click({ button: "right" });
  await page.locator(".menu.context .menu-item", { hasText: "收藏" }).click();
  await page.locator(".toast", { hasText: "已收藏" }).locator("button", { hasText: "查看" }).click();
  await page.waitForFunction(() => (document.querySelector<HTMLImageElement>(".card-picture")?.naturalWidth ?? 0) > 0);
  assert.equal(await page.locator(".card-picture").evaluate((node) => (node as HTMLImageElement).naturalWidth), 2400);
  await shot("collected");
  await page.keyboard.press("Escape");

  // Seventy lines to allow: the card stays small, says so, and its buttons are on screen; the end can be read.
  await main.locator(".composer textarea").fill("读一下数据"); await page.keyboard.press("Enter");
  const card = page.locator("section.permission");
  await card.waitFor(); await page.waitForTimeout(300);
  const box = (await card.boundingBox())!, allow = (await card.locator("button.primary").boundingBox())!;
  assert.ok(box.height < 380 && allow.y > 0 && allow.y + allow.height < 760, JSON.stringify([box, allow]));
  await card.getByText("内容较长，往下滚动看全").waitFor();
  await shot("permission");
  await card.locator(".permission-body").evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await page.waitForFunction(() => !document.querySelector(".permission-body.more"));
  await card.locator("button.primary").click();
  await main.locator("article.assistant", { hasText: "看完了。" }).waitFor();
  assert.deepEqual(answers, ["yes"]);

  // The same file open in two conversations: what is typed in one is there in the other, and no clash on going on there.
  const code = page.locator(".code-pane"), editor = code.locator(".cm-content");
  for (const title of ["潮汐锁定", "轨道进动"]) { await go(title); await page.keyboard.press("Meta+j"); await code.locator(".tree-row", { hasText: "orbit.py" }).click(); await editor.filter({ hasText: "radius = 1.0" }).waitFor(); }
  await editor.click(); await page.keyboard.press("Meta+ArrowDown"); await page.keyboard.type("mass = 2.0");
  await go("潮汐锁定");
  await editor.filter({ hasText: "mass = 2.0" }).waitFor();
  await editor.click(); await page.keyboard.press("Meta+ArrowDown"); await page.keyboard.type("0");
  await code.locator(".code-status.saved").waitFor();
  assert.equal(await code.locator(".code-notice").count(), 0);
  assert.match(await readFile(join(project, "orbit.py"), "utf8"), /mass = 2\.00$/);
  console.log("ux26: formula, collection, permission card and shared files pass");
} finally {
  await browser.close();
  runner.close(); server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
