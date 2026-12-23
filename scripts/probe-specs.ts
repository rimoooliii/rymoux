// UX18 real-account probe, in a temporary data folder and a temporary project (never the user's): each runtime is asked
// to put what was just discussed into the spec library and should do it with save_spec. Stops each after 50 seconds.
//   node --import tsx scripts/probe-specs.ts [claude google codex]
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "../src/server/index.js";
import { listSpecs } from "../src/server/specs.js";
import { Store } from "../src/server/store.js";

const runtimes = process.argv.slice(2).length ? process.argv.slice(2) : ["claude", "google", "codex"];
process.env.PATH = [join(homedir(), ".local/bin"), "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS", process.env.PATH].join(":");
await Promise.all(runtimes.map(async (runtime, index) => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-probe-specs-"));
  const project = join(root, "notes");
  await mkdir(project, { recursive: true });
  const store = new Store(join(root, "data"));
  await store.init();
  const settings = await store.settings();
  const installed = await readFile(join(homedir(), ".local-ai-client", "settings.json"), "utf8").then((text) => JSON.parse(text) as { configCache?: typeof settings.configCache }, () => undefined);
  if (installed?.configCache) settings.configCache = installed.configCache;
  await store.saveSettings(settings);
  const port = 44000 + index * 500 + Math.floor(Math.random() * 400);
  const { app, runner } = await createApp({ store, port, token: "probe" });
  const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port });
  const config = settings.runtimes.find(({ id }) => id === runtime)!;
  const meta = await store.create({ cwd: project, title: "存规范" }, runtime);
  const started = Date.now();
  await runner.start(meta, "我们定两条论文写作规范：一句话只说一件事；先讲现象再给术语。你整理一下，新建保存到 Rymoux 的规范库里，名称用“论文写作规范”。", config);
  while (runner.isRunning(meta.id) && Date.now() - started < 50_000) await new Promise((resolve) => setTimeout(resolve, 500));
  const reply = (await store.messages(meta.id)).findLast(({ role }) => role === "assistant");
  console.log(`== ${runtime} ${Math.round((Date.now() - started) / 1000)}s ${runner.isRunning(meta.id) ? "still running" : reply?.status} ${reply?.error ?? ""}
tools: ${JSON.stringify((reply?.tools ?? []).map(({ title, status }) => status + " " + title))}
specs: ${JSON.stringify((await listSpecs(store)).map(({ name, text, by }) => ({ name, by, text: text.slice(0, 160) })))}
${reply?.content.slice(0, 300) ?? ""}`);
  runner.close();
  server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await rm(root, { recursive: true, force: true });
}));
process.exit(0);
