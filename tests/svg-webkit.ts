// Run after npm run build with node --import tsx tests/svg-webkit.ts [screenshot.png].
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";

const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await mkdtemp(join(tmpdir(), "rymoux-svg-"));
const store = new Store(root);
await store.init();

const open = '<svg viewBox="0 0 200 60" xmlns="http://www.w3.org/2000/svg">';
const samples = [
  ["valid", `${open}<text x="10" y="30">⟨ψ|φ⟩</text></svg>`],
  ["stray ampersand", `${open}<text x="10" y="30">X & Z 错误</text></svg>`],
  ["html entity", `${open}<text x="10" y="30">a&nbsp;b &rarr; c</text></svg>`],
  ["unclosed group", `${open}<g fill="#333"><text x="10" y="30">块内纠正 X</text></svg>`],
  ["hostile", `<svg viewBox="0 0 200 60" xmlns="http://www.w3.org/2000/svg" onload="window.pwned=1">`
    + `<script>window.pwned=2</script><image href="http://127.0.0.1:${port}/external.png" width="10" height="10"/>`
    + `<text x="10" y="30" onclick="window.pwned=3">A & B</text></svg>`],
  ["not svg", "这不是 SVG <<< &"],
] as const;
const reply = samples.map(([name, svg]) => `${name}\n\n\`\`\`svg\n${svg}\n\`\`\``).join("\n\n")
  // The model ended this fence at </svg> and went on writing.
  + `\n\nunclosed fence\n\n\`\`\`svg\n${samples[0][1]}\n之所以是九个比特，是因为两层重复码。\n\n| 码 | 比特 |\n| --- | --- |\n| Shor | 9 |`;
const session = await store.create({ title: "SVG 样例" }, "google");
await store.append(session.id, record("user", "画图"));
await store.append(session.id, record("assistant", reply, { runtimeId: "google", status: "complete" }));

const token = randomBytes(32).toString("hex");
const { app, runner } = await createApp({ store, port, token });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1160, height: 900 } });
  page.setDefaultTimeout(8000);
  const external: string[] = [];
  page.on("request", request => { if (request.url().includes("external.png")) external.push(request.url()); });
  await page.goto(`http://127.0.0.1:${port}/?token=${token}`);
  await page.locator('.nav-main[title="SVG 样例"]').click();
  await page.locator("img.figure-preview").nth(5).waitFor();
  await page.waitForTimeout(800);
  const images = await page.locator("img.figure-preview").evaluateAll(els => els.map(el => (el as HTMLImageElement).naturalWidth));
  assert.equal(images.length, 6, "all but the non-SVG sample render as images");
  assert.ok(images.every(width => width > 0), "every rendered image decoded: " + images);
  const prose = page.locator(".markdown p", { hasText: "之所以是九个比特" });
  assert.equal(await prose.count(), 1, "prose after an unclosed fence stays prose");
  assert.equal(await page.locator(".markdown table", { hasText: "Shor" }).count(), 1);
  const failure = page.locator(".markdown details.activity");
  assert.equal(await failure.count(), 1, "only the non-SVG sample fails");
  assert.equal(await failure.locator("summary").innerText(), "SVG 无法解析，查看源码");
  assert.equal(await failure.evaluate(el => (el as HTMLDetailsElement).open), false, "source starts folded");
  assert.ok(!(await failure.locator("pre").isVisible()), "folded source is hidden");
  const height = await failure.evaluate(el => el.getBoundingClientRect().height);
  assert.ok(height < 40, "failure takes one line, got " + height);
  await page.locator("img.figure-preview").nth(4).click();
  await page.locator(".figure-dialog img").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => (window as { pwned?: number }).pwned), undefined, "no script or event handler ran");
  assert.deepEqual(external, [], "no external reference was loaded");
  await failure.locator("summary").click();
  assert.match(await failure.locator("pre").innerText(), /这不是 SVG/);
  await failure.locator("summary").click();
  if (process.argv[2]) {
    await failure.evaluate(el => el.scrollIntoView({ block: "center" }));
    await page.mouse.move(5, 5);
    await page.screenshot({ path: process.argv[2] });
  }
  console.log("svg-webkit: ok", JSON.stringify({ images, failureHeight: height }));
} finally {
  await browser.close();
  server.close();
  runner.close();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
