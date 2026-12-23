// Streaming and typing cost in a long conversation: node --import tsx scripts/perf.ts
// Seeds 40 rounds of formula-heavy replies, streams a long reply from a fake runtime and types meanwhile,
// then reports main-thread long tasks and the slowest input events (Event Timing API).
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { chromium } from "playwright";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import type { Runtime, RuntimeFactory } from "../src/server/types.js";
import { oscillator } from "./preview-data.js";

const root = await mkdtemp(join(tmpdir(), "rymoux-perf-"));
const work = join(root, "work");
await mkdir(work, { recursive: true });
const token = randomBytes(16).toString("hex");
const port = 4800 + Math.floor(Math.random() * 400);
const store = new Store(join(root, "data"));
const reply = (oscillator + "\n\n") .repeat(3);
const factory: RuntimeFactory = (_config, emit): Runtime => ({
  alive: true, async start() { return "native"; }, async cancel() {}, respond() {}, kill() {},
  async prompt() {
    for (let index = 0; index < reply.length; index += 6) {
      if (index === 3000) await new Promise((resolve) => setTimeout(resolve, 2500));
      emit({ type: "text", text: reply.slice(index, index + 6) });
      await new Promise((resolve) => setTimeout(resolve, 6));
    }
    return "end_turn";
  },
});
const { app } = await createApp({ store, port, token, factory });
const session = await store.create({ title: "长推导", cwd: work }, "codex");
for (let round = 0; round < 40; round++) {
  await store.append(session.id, record("user", `第 ${round + 1} 步：继续推导 $\\frac{d\\sigma}{d\\Omega}$ 的下一项`));
  await store.append(session.id, record("assistant", oscillator, { runtimeId: "codex", status: "complete" }));
}
const short = await store.create({ title: "短会话", cwd: work }, "codex");
await store.append(short.id, record("user", "你好"));
await store.append(short.id, record("assistant", "你好，有什么可以帮你？", { runtimeId: "codex", status: "complete" }));
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
await page.goto(`http://127.0.0.1:${port}/?token=${token}`);
await page.getByRole("button", { name: "长推导" }).first().click();
await page.locator(".thread .katex").first().waitFor();
await page.waitForTimeout(1500);
const observe = () => page.evaluate(() => {
  const w = window as unknown as { perf: { long: number[]; events: number[] } };
  w.perf = { long: [], events: [] };
  new PerformanceObserver((list) => { for (const entry of list.getEntries()) w.perf.long.push(entry.duration); }).observe({ type: "longtask" });
  new PerformanceObserver((list) => { for (const entry of list.getEntries() as PerformanceEventTiming[]) if (entry.interactionId) w.perf.events.push(entry.processingEnd - entry.startTime); })
    .observe({ type: "event", durationThreshold: 16 } as PerformanceObserverInit);
});
const collect = async (label: string) => {
  const { long, events } = await page.evaluate(() => (window as unknown as { perf: { long: number[]; events: number[] } }).perf);
  const sum = (values: number[]) => Math.round(values.reduce((a, b) => a + b, 0));
  console.log(label.padEnd(22), `long tasks ${String(long.length).padStart(3)}, total ${String(sum(long)).padStart(5)} ms, max ${Math.round(Math.max(0, ...long))} ms`,
    `| key/click handling: ${events.length} events, max ${Math.round(Math.max(0, ...events))} ms (input delay + handlers)`);
};
const box = page.getByRole("textbox").last();
await observe();
await box.click();
await box.pressSequentially("这一步的系数为什么是四分之一，能再解释一下吗", { delay: 35 });
await collect("typing, idle");
await box.fill("");
await observe();
const cdp = process.env.PROFILE ? await page.context().newCDPSession(page) : undefined;
const events: { name: string; dur?: number; ph: string }[] = [];
if (cdp && process.env.PROFILE === "trace") {
  cdp.on("Tracing.dataCollected", ({ value }: { value: typeof events }) => { events.push(...value); });
  await cdp.send("Tracing.start", { categories: "devtools.timeline,disabled-by-default-devtools.timeline", transferMode: "ReportEvents" });
} else if (cdp) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 200 }); await cdp.send("Profiler.start"); }
await page.evaluate((id) => fetch(`/api/sessions/${id}/turns`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "继续" }) }), session.id);
await page.waitForTimeout(300);
if (!process.env.NOTYPE) { await box.click(); await box.pressSequentially("流式输出时打字也不应该卡顿，这里再多打几个字试试看", { delay: 35 }); }
await page.waitForFunction(() => Number(document.querySelector(".message.streaming")?.getAttribute("data-chars")) >= 2900, undefined, { timeout: 60000 });
await page.waitForTimeout(600);
const shown = await page.locator(".message.streaming").getAttribute("data-chars");
const held = await page.evaluate(async (id) => (await (await fetch(`/api/sessions/${id}/inflight`)).json()).inflight.text.length, session.id);
console.log("paused mid-reply: page has", shown, "chars, server has", held, Number(shown) === held ? "(match)" : "(MISMATCH)");
await page.waitForFunction(() => !document.querySelector(".message.streaming"), undefined, { timeout: 60000 });
await collect("streaming + typing");
if (cdp && process.env.PROFILE === "trace") {
  const done = new Promise((resolve) => cdp.once("Tracing.tracingComplete", resolve));
  await cdp.send("Tracing.end"); await done;
  const total = new Map<string, number>();
  for (const event of events) if (event.ph === "X" && event.dur) total.set(event.name, (total.get(event.name) ?? 0) + event.dur / 1000);
  for (const [name, ms] of [...total].sort((a, b) => b[1] - a[1]).slice(0, 14)) console.log(String(Math.round(ms)).padStart(6), "ms ", name);
} else if (cdp) {
  const { profile } = await cdp.send("Profiler.stop") as { profile: { nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; hitCount?: number }[]; samples: number[]; timeDeltas: number[] } };
  const self = new Map<string, number>();
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  profile.samples.forEach((id, index) => {
    const frame = byId.get(id)!.callFrame;
    const key = (frame.functionName || "(anon)") + " " + frame.url.split("/").pop() + ":" + frame.lineNumber;
    self.set(key, (self.get(key) ?? 0) + (profile.timeDeltas[index] ?? 0) / 1000);
  });
  for (const [key, ms] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(String(Math.round(ms)).padStart(6), "ms ", key);
}
// Switching away and back to the long conversation (kept mounted): time until the next frame is painted.
const switchTo = (title: string) => page.evaluate((name) => new Promise<number>((resolve) => {
  const button = [...document.querySelectorAll<HTMLButtonElement>(".nav-row.session .nav-main")].find((node) => node.textContent?.includes(name))!;
  const start = performance.now(); button.click();
  requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - start)));
}), title);
await switchTo("短会话"); await page.waitForTimeout(800);
await switchTo("长推导"); await page.waitForTimeout(800);
const times = [];
for (let round = 0; round < 3; round++) { await switchTo("短会话"); await page.waitForTimeout(400); times.push(await switchTo("长推导")); await page.waitForTimeout(400); }
console.log("switch back to long".padEnd(22), times.map((value) => Math.round(value) + " ms").join(", "));
await browser.close();
server.close();
