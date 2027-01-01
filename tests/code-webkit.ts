// CODE1 in a real page. Run after npm run build with node --import tsx tests/code-webkit.ts.
// From a reply into the code column, editing by hand, asking about a passage beside it, an agent changing the file, and
// a file changed in two places. Screenshots go to tasks/evidence/.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { serve } from "@hono/node-server";
import { webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import type { Runtime } from "../src/server/types.js";

const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await mkdtemp(join(tmpdir(), "rymoux-code-webkit-"));
const project = join(root, "oscillator");
await mkdir(join(project, "src"), { recursive: true });
await mkdir(join(project, "results"));
const file = join(project, "src/levels.py");
await writeFile(file, `# 谐振子能级，取 hbar = 1
import numpy as np

omega = 2.0


def levels(n):
    """能级 E_n = (n + 1/2) * omega"""
    # 0.5 对应零点能
    return (n + 0.5) * omega


class Oscillator:
    def __init__(self, mass=1.0):
        self.mass = mass

        if mass <= 0:
            raise ValueError("质量必须为正")


E = levels(np.arange(6))
np.savetxt("results/levels.csv", E)
`);
await writeFile(join(project, "src/plot.jl"), "function draw(x)\n    x + 1\nend\n");
await writeFile(join(project, "results/levels.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 180"><path d="M20 160 Q150 -40 280 160" fill="none" stroke="#2d5b8a" stroke-width="3"/><path d="M70 90H230M50 120H250" stroke="#b4532e" stroke-width="2"/></svg>');
const store = new Store(join(root, "data"));
await store.init();
const meta = await store.create({ cwd: project, title: "谐振子能级" }, "claude");
await store.append(meta.id, record("user", "算前 6 个能级，存成表格"));
await store.append(meta.id, record("assistant", "算好了。频率在 `src/levels.py:4`，能级公式见[这一行](src/levels.py:10)。\n\n$$E_n=\\left(n+\\tfrac12\\right)\\hbar\\omega$$\n\n基态能量不为零，这就是零点能。",
  { runtimeId: "claude", status: "complete", files: ["src/levels.py"] }));
let finish = () => {};
const prompts: string[] = [];
const { app, runner } = await createApp({ store, port, token: "t", factory: (config, emit): Runtime => ({
  alive: true, async start() { return config.id; }, async restore() { return true; }, async cancel() {}, respond() {}, kill() {},
  async prompt(_id, input) {
    prompts.push(input.text);
    if (input.text.includes("改成 5")) {
      emit({ type: "tool", id: "edit", title: "Edit src/levels.py", kind: "edit", status: "in_progress", paths: [file] });
      await new Promise<void>((done) => { finish = done; });
      await writeFile(file, (await readFile(file, "utf8")).replace(/omega = [\d.]+/, "omega = 5.0").replace("return (n + 0.5) * omega", "return omega * (n + 0.5)"));
      emit({ type: "tool", id: "edit", status: "completed" });
    }
    emit({ type: "text", text: "改好了：`src/levels.py:4`。" });
    return "end_turn";
  },
}) });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
const shot = (page: import("playwright").Page, name: string) => page.screenshot({ path: resolve(`tasks/evidence/CODE1-${name}.png`) });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(8000);
  const problems: string[] = [];
  // WebKit reports a layout observer that finishes on the next frame as an error; nothing is wrong then.
  page.on("pageerror", (error) => { if (!/ResizeObserver loop completed/.test(String(error))) problems.push(error.stack || String(error)); });
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  await page.locator('.nav-main[title="谐振子能级"]').click();
  const main = page.locator(".pane-slot:not([hidden]) > .main"), code = page.locator(".code-pane"), editor = code.locator(".cm-content");
  // From the reply to the line.
  await main.locator("code .workspace-link", { hasText: "src/levels.py:4" }).click();
  await editor.locator(".cm-activeLine", { hasText: "omega = 2.0" }).waitFor();
  await code.locator('button[aria-label="文件列表"]').click();
  await code.locator(".tree-row.active", { hasText: "levels.py" }).waitFor();
  await page.waitForTimeout(500);
  await shot(page, "column");
  const colour = (text: string) => editor.locator("span", { hasText: text }).first().evaluate((node) => getComputedStyle(node).color);
  assert.notEqual(await colour("谐振子能级"), await colour("2.0"));
  // By hand: saved without asking, and undone.
  await editor.locator(".cm-line", { hasText: "omega = 2.0" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("5");
  await code.locator(".code-status.saved").waitFor();
  assert.match(await readFile(file, "utf8"), /omega = 2\.05\n/);
  await page.keyboard.press("Meta+z");
  await page.waitForFunction(() => document.querySelector(".cm-content")?.textContent?.includes("omega = 2.0"));
  await page.keyboard.press("Meta+f");
  await code.locator(".cm-search").waitFor();
  assert.equal(await page.locator(".find-bar").count(), 0);
  await page.keyboard.press("Escape");
  // A passage goes to the side panel with where it stands; all three columns fit.
  await editor.locator(".cm-line", { hasText: "return (n + 0.5)" }).click({ clickCount: 3 });
  await page.locator('.selection-quote[aria-label="选中的代码"] button', { hasText: "问侧栏" }).click();
  const side = page.locator(".side-pane");
  await side.locator(".draft-quote", { hasText: "levels.py 第 10 行" }).waitFor();
  await page.waitForTimeout(400);
  await shot(page, "three-columns");
  assert.ok((await main.boundingBox())!.width >= 379 && (await code.boundingBox())!.width >= 399 && (await side.boundingBox())!.width >= 299);
  await side.locator("textarea").fill("这一行是什么意思？");
  await side.locator('button[aria-label="发送"]').click();
  await side.locator("article.assistant", { hasText: "改好了" }).waitFor();
  assert.match(prompts.at(-1)!, /> `src\/levels\.py` 第 10 行：\n> ```py\n> {5}return \(n \+ 0\.5\) \* omega\n> ```/);
  assert.equal(await code.count(), 1, "asking leaves the column alone");
  // The agent changes the file: the column steps aside and comes back at the change.
  await editor.locator(".cm-line", { hasText: "omega = 2.0" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type("1");
  await main.locator("textarea").fill("把频率改成 5");
  await main.locator('button[aria-label="发送"]').click();
  await main.locator(".ai-editing").waitFor();
  await code.waitFor({ state: "detached" });
  assert.match(prompts.at(-1)!, /\+omega = 2\.01/);
  await page.waitForTimeout(300);
  await shot(page, "ai-working");
  await main.locator(".ai-editing").click();
  await code.locator(".code-status", { hasText: "只能看" }).waitFor();
  await main.locator(".ai-editing").click();
  await code.waitFor({ state: "detached" });
  finish();
  await main.locator("article.assistant", { hasText: "改好了" }).waitFor();
  await page.waitForTimeout(300);
  await main.locator('button[aria-label="代码"]').click();
  await editor.locator(".cm-line", { hasText: "omega = 5.0" }).waitFor();
  assert.equal(await editor.locator(".cm-touched").count(), 2);
  await main.locator(".edit-note summary").click();
  await page.waitForTimeout(400);
  await shot(page, "after-ai");
  // Changed in two places at once: nothing is overwritten until the user chooses.
  await editor.locator(".cm-line", { hasText: "omega = 5.0" }).click();
  await page.keyboard.press("End");
  await writeFile(file, (await readFile(file, "utf8")).replace("omega = 5.0", "omega = 7.0"));
  await page.keyboard.type("3");
  await code.locator(".code-notice", { hasText: "在别处也被改过" }).waitFor();
  assert.match(await readFile(file, "utf8"), /omega = 7\.0\n/);
  await page.waitForTimeout(200);
  await shot(page, "conflict");
  await code.locator(".code-notice button", { hasText: "留我的" }).click();
  await code.locator(".code-status.saved").waitFor();
  assert.match(await readFile(file, "utf8"), /omega = 5\.03\n/);
  // A figure opens in the same place; from there in the large viewer.
  await code.locator('button[aria-label="文件列表"][aria-pressed="false"]').click();
  await code.locator(".tree-row", { hasText: "results" }).click();
  await code.locator(".tree-row", { hasText: "levels.svg" }).click();
  await code.locator('.pdf-bar button[aria-label="铺满窗口看"]').click();
  await page.locator(".figure-dialog[open]").waitFor();
  await page.keyboard.press("Escape");
  await code.locator(".side-tab", { hasText: "levels.py" }).click();
  await page.evaluate(() => { document.documentElement.dataset.appearance = "dark"; });
  await page.waitForTimeout(300);
  await shot(page, "dark");
  await page.evaluate(() => { document.documentElement.dataset.appearance = "light"; localStorage.setItem("rymoux.codeLayout", "side"); });
  await page.setViewportSize({ width: 1000, height: 760 });
  await page.waitForTimeout(300);
  await shot(page, "narrow");
  await page.reload();
  await page.locator('.nav-main[title="谐振子能级"]').click();
  await main.locator(".file-row", { hasText: "levels.py" }).first().click();
  await side.locator(".cm-content .cm-line", { hasText: "omega = 5.03" }).waitFor();
  await page.waitForTimeout(300);
  await shot(page, "in-side");
  assert.deepEqual(problems, []);
  console.log("CODE1 WebKit: ok");
} finally {
  finish();
  await delay(50);
  await browser.close();
  server.close();
  runner.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  // The server may still be finishing a write of its own.
  await runner.settle();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
