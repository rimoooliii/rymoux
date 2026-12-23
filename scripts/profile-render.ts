// Rendering profile (development): opens conversations heavy in formulas, SVG figures or Mermaid diagrams in WebKit
// and reports the longest frame and the time the page was blocked. Run after npm run build:
//   node --import tsx scripts/profile-render.ts
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
const socket = createServer(); await new Promise<void>((d) => socket.listen(0, "127.0.0.1", d));
const port = (socket.address() as AddressInfo).port; await new Promise<void>((d) => socket.close(() => d()));
const root = await mkdtemp(join(tmpdir(), "rymoux-profile-"));
const store = new Store(join(root, "data")); await store.init();
const tex = (i: number) => Array.from({ length: 12 }, (_, k) => `第 ${k} 段：设 $\\psi_{${k}}(x)=\\sum_n c_n e^{-iE_nt/\\hbar}\\phi_n(x)$，则 $\\langle H\\rangle=\\sum_n|c_n|^2E_n$，且 $\\frac{d}{dt}\\langle x\\rangle=\\frac{\\langle p\\rangle}{m}$。\n\n$$\\begin{aligned} Z&=\\int \\mathcal{D}\\phi\\, e^{iS[\\phi]/\\hbar} \\\\ &=\\prod_k \\left(\\frac{2\\pi i\\hbar}{\\omega_k^2-k^2}\\right)^{1/2} \\end{aligned}$$`).join("\n\n");
const svg = (k: number) => "```svg\n<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 400 200\">" + Array.from({ length: 60 }, (_, j) => `<circle cx="${(j * 37) % 400}" cy="${(j * 23) % 200}" r="6" fill="#c55"/><text x="${(j * 37) % 400}" y="${(j * 23) % 200}">t${k}${j}</text>`).join("") + "</svg>\n```";
const mermaid = "```mermaid\nflowchart TD\n" + Array.from({ length: 14 }, (_, j) => `  A${j}[节点 ${j}] --> A${j + 1}[节点 ${j + 1}]`).join("\n") + "\n```";
const make = async (title: string, body: (i: number) => string) => {
  const meta = await store.create({ title }, "claude");
  for (let i = 0; i < 10; i++) { await store.append(meta.id, record("user", "问题 " + i)); await store.append(meta.id, record("assistant", body(i), { runtimeId: "claude", status: "complete" })); }
};
await make("公式会话", tex);
await make("SVG会话", (i) => [svg(i * 3), "说明", svg(i * 3 + 1), "说明", svg(i * 3 + 2)].join("\n\n"));
await make("流程图会话", (i) => [mermaid, "说明", mermaid.replace(/节点/g, "步骤" + i)].join("\n\n"));
await make("空会话", () => "很短的回答。");
await make("空会话二", () => "另一个很短的回答。");
const { app, runner } = await createApp({ store: new Store(join(root, "data")), port, token: "t" });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto(`http://127.0.0.1:${port}/?token=t`);
if (process.env.PROFILE_CSS) await page.addStyleTag({ content: process.env.PROFILE_CSS });
await page.locator('.nav-main[title="空会话"]').click(); await page.waitForTimeout(800);
// Two light conversations first: the cost of switching itself, before any heavy one is mounted.
for (const title of (process.env.PROFILE_ORDER ?? "空会话二,空会话,公式会话,SVG会话,流程图会话,空会话,公式会话").split(",")) {
  // A string, not a function: the page must not see the transpiler's helpers.
  await page.evaluate("window.gaps = []; window.stopGaps = false; { let last = performance.now(); const tick = function () { const now = performance.now(); window.gaps.push(now - last); last = now; if (!window.stopGaps) requestAnimationFrame(tick); }; requestAnimationFrame(tick); }");
  const start = Date.now();
  await page.locator(`.nav-main[title="${title}"]`).click();
  await page.waitForTimeout(2500);
  const gaps = await page.evaluate("window.stopGaps = true; window.gaps") as number[];
  const busy = gaps.filter((g) => g > 50);
  console.log(title.padEnd(6), "longest frame", Math.round(Math.max(...gaps)), "ms · frames >50ms:", busy.length, "· blocked total", Math.round(busy.reduce((a, b) => a + b, 0)), "ms");
  void start;
}
await browser.close(); runner.close(); server.close(); await rm(root, { recursive: true, force: true }); process.exit(0);
