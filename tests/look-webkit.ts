// The look of the key screens, for comparing two versions of the code pixel by pixel. Run after npm run build with
//   node --import tsx tests/look-webkit.ts <folder>             takes the screenshots
//   node --import tsx tests/look-webkit.ts <folder> <earlier>   and compares them with an earlier set
// Everything that moves by itself stands still: the clock, animations, the nebula. The content is made up.
import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { serve } from "@hono/node-server";
import { webkit, type Page } from "playwright";
import { createApp } from "../src/server/index.js";
import { seed } from "./ux19-seed.js";

const [folder, earlier] = process.argv.slice(2).map((path) => resolve(path));
assert.ok(folder, "which folder do the screenshots go to?");
await mkdir(folder, { recursive: true });
const socket = createServer();
await new Promise<void>((done) => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>((done) => socket.close(() => done()));
// The same path every time: the page shows it.
const root = join(tmpdir(), "rymoux-look");
await rm(root, { recursive: true, force: true });
await mkdir(root);
const { store, project } = await seed(root);
await mkdir(join(project, "src"));
await writeFile(join(project, "src", "levels.py"), "# 谐振子能级\nimport numpy as np\n\ndef levels(n, omega=1.0):\n    return omega * (np.arange(n) + 0.5)\n\nprint(levels(6))\n");
await writeFile(join(project, "notes.md"), "# 笔记\n\n特征标是矩阵的迹。\n");
const { app, runner } = await createApp({ store, port, token: "t", factory: () => ({ alive: false, start: async () => "x", prompt: async () => "end_turn", cancel: async () => {}, respond() {}, kill() {} }) });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
const taken: string[] = [];
async function screens(look: string, page: Page) {
  const capture = async (name: string) => {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(350);
    taken.push(`${look}-${name}`);
    await page.screenshot({ path: join(folder, `${look}-${name}.png`), animations: "disabled", caret: "hide" });
  };
  await page.locator('.nav-main[title="群论入门"]').waitFor();
  await page.locator(".nav-row.new-chat").click();
  await page.locator("main.main").filter({ visible: true }).locator(".welcome").waitFor();
  await capture("new");
  await page.locator('.nav-main[title="群论入门"]').click();
  const pane = page.locator(".pane-slot:not([hidden]) > .main");
  await pane.locator("article.assistant").last().waitFor();
  await page.mouse.move(700, 2);
  await capture("conversation");
  await page.locator('button[aria-label="代码"]').click();
  await page.locator(".code-tree button", { hasText: "src" }).click();
  await page.locator(".code-tree button", { hasText: "levels.py" }).click();
  await page.locator(".cm-content").waitFor();
  await page.mouse.move(700, 2);
  await capture("code");
  await page.locator('button[aria-label="打开协作侧栏"]').click();
  await page.locator(".side-pane .composer, .side-pane textarea").first().waitFor();
  await page.mouse.move(700, 2);
  await capture("side");
  await page.locator('button[aria-label="隐藏协作侧栏"], .side-pane button[aria-label="隐藏侧栏"]').first().click();
  await page.locator('button[aria-label="隐藏侧边栏"]').click();
  await page.mouse.move(700, 2);
  await capture("without-sidebar");
  await page.locator('.pane-header button[aria-label="显示侧边栏"]').filter({ visible: true }).first().click();
  await page.locator(".sidebar-foot .nav-row", { hasText: "设置" }).click();
  for (const tab of ["常规", "回复", "下派", "运行时", "高级"]) {
    await page.locator(".settings-tabs button", { hasText: tab }).click();
    await page.mouse.move(700, 2);
    if (tab === "运行时") await page.locator(".runtime-checks", { hasText: "检测中" }).waitFor({ state: "detached" });
    await capture("settings-" + ["常规", "回复", "下派", "运行时", "高级"].indexOf(tab));
  }
}
try {
  for (const look of ["light", "dark"] as const) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 2, colorScheme: look, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.clock.setFixedTime(new Date());
    // As inside the Mac app; no nebula, and a greeting that does not depend on the hour.
    await page.addInitScript(() => {
      localStorage.setItem("rymoux.nebula", "none");
      Date.prototype.getHours = () => 10;
      document.addEventListener("DOMContentLoaded", () => { document.documentElement.dataset.desktop = "macos"; });
    });
    await page.goto(`http://127.0.0.1:${port}/?token=t`);
    await page.addStyleTag({ content: ".nebula, .nebula-credit { visibility: hidden !important }" });
    await screens(look, page);
    await context.close();
  }
  if (earlier) {
    const page = await browser.newPage();
    let different = 0;
    for (const name of taken) {
      const [now, before] = await Promise.all([folder, earlier].map(async (path) => "data:image/png;base64," + (await readFile(join(path, name + ".png"))).toString("base64")));
      const count = await page.evaluate(async ([a, b]) => {
        const [one, two] = await Promise.all([a, b].map(async (source) => {
          const image = new Image();
          image.src = source;
          await image.decode();
          const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, image.width, image.height);
        }));
        if (one.width !== two.width || one.height !== two.height) return -1;
        let differ = 0;
        for (let i = 0; i < one.data.length; i += 4) if (Math.abs(one.data[i] - two.data[i]) + Math.abs(one.data[i + 1] - two.data[i + 1]) + Math.abs(one.data[i + 2] - two.data[i + 2]) > 12) differ++;
        return differ;
      }, [now, before] as const);
      if (count) { different++; console.log(`${name}: ${count} pixels differ`); }
    }
    assert.equal(different, 0, `${different} of ${taken.length} screens look different`);
    console.log(`look: ${taken.length} screens, all the same`);
  } else console.log(`look: ${taken.length} screens taken`);
} finally {
  await browser.close();
  runner.close();
  server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await rm(root, { recursive: true, force: true });
}
