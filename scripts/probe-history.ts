// MEM1 real-account probe, in a temporary data folder and a temporary project (never the user's): an earlier
// conversation holds a conclusion; Claude Code and Codex are each asked about it in a new conversation and should find
// it with search_history / read_history and cite it. Screenshots go to tasks/evidence/.
//   node --import tsx scripts/probe-history.ts [claude codex]
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";

const runtimes = process.argv.slice(2).length ? process.argv.slice(2) : ["claude", "codex"];
const root = await mkdtemp(join(tmpdir(), "rymoux-probe-mem1-"));
const project = join(root, "krylov-notes");
await mkdir(project, { recursive: true });
process.env.PATH = [join(homedir(), ".local/bin"), "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS", process.env.PATH].join(":");
const seed = new Store(join(root, "data"));
await seed.init();
const settings = await seed.settings();
const installed = await readFile(join(homedir(), ".local-ai-client", "settings.json"), "utf8").then((text) => JSON.parse(text) as { configCache?: typeof settings.configCache }, () => undefined);
if (installed?.configCache) settings.configCache = installed.configCache;
await seed.saveSettings(settings);
const earlier = await seed.create({ cwd: project, title: "Krylov 复杂性讨论" }, "claude");
await seed.append(earlier.id, record("user", "Krylov 复杂性在混沌系统里随时间怎么长？"));
await seed.append(earlier.id, record("assistant", "结论：在混沌系统中，Lanczos 系数 b_n 线性增长（斜率 α），Krylov 复杂性 $K(t)\\sim e^{2\\alpha t}$ 指数增长，增长率 $2\\alpha$ 给出 Lyapunov 指数的上界 $\\lambda_L \\le 2\\alpha$；有限系统里随后进入平台，饱和值约为 Krylov 空间维数的一半。", { runtimeId: "claude", status: "complete" }));
await seed.append(earlier.id, record("user", "好，就按这个结论写进第三章。"));
await seed.append(earlier.id, record("assistant", "已记下：第三章采用“b_n 线性增长 → K(t) 指数增长 → λ_L ≤ 2α → 平台饱和”这条主线。", { runtimeId: "claude", status: "complete" }));

const store = new Store(join(root, "data"));
const port = 44000 + Math.floor(Math.random() * 2000);
const { app, runner } = await createApp({ store, port, token: "probe" });
const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port });
const question = "我们之前关于 Krylov 复杂性随时间增长方式的结论是什么？";
const asked: { runtime: string; id: string; seconds: number }[] = [];
await Promise.all(runtimes.map(async (runtime) => {
  const config = (await store.settings()).runtimes.find(({ id }) => id === runtime)!;
  // Read-only, so that both can run in the one folder at once.
  const meta = await store.create({ cwd: project, title: "问以前的结论 · " + config.label, choices: { mode: config.readOnlyMode ?? "plan" } }, runtime);
  const started = Date.now();
  await runner.start(meta, question, config);
  while (runner.isRunning(meta.id)) await new Promise((resolve) => setTimeout(resolve, 1000));
  asked.push({ runtime, id: meta.id, seconds: Math.round((Date.now() - started) / 1000) });
}));
const browser = await webkit.launch();
const page = await browser.newPage({ viewport: { width: 1180, height: 900 } });
await page.goto(`http://127.0.0.1:${port}/?token=probe`);
for (const { runtime, id, seconds } of asked) {
  const reply = (await store.messages(id)).at(-1)!;
  const tools = (reply.tools ?? []).map(({ title, status }) => status + " " + title).filter((line) => /history|Rymoux/i.test(line));
  console.log(`== ${runtime} ${seconds}s ${reply.status} ${reply.error ?? ""}`);
  console.log("tools: " + JSON.stringify(tools));
  console.log(reply.content.slice(0, 1500));
  await page.locator(`.nav-main[title="${(await store.get(id))!.title}"]`).click().catch(async () => {
    await page.goto(`http://127.0.0.1:${port}/`); await page.locator(".nav-main").filter({ hasText: runtime === "claude" ? "Claude" : "Codex" }).first().click();
  });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: resolve(`tasks/evidence/MEM1-history-${runtime}.png`) });
}
await browser.close();
console.log("data: " + root);
runner.close();
server.close();
process.exit(0);
