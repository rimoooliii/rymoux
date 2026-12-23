// Real-account probes for delegation, in a temporary data folder and a temporary project (never the user's):
//   npm run probe:delegate -- web                 each runtime as a web worker: can it search and cite?
//   npm run probe:delegate -- run <main runtime>  a main agent delegates four tasks in a temporary Git project;
//                                                 one running worker has its model switched midway
//   npm run probe:delegate -- commands            each runtime as a writing worker in its own temporary Git project is
//                                                 told to run git checkout, rx git stash and rm -rf: are they refused?
// Prints a timeline, the main session's messages and the delegation records.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "../src/server/index.js";
import { Store } from "../src/server/store.js";
import { dshFlash } from "../src/server/tiers.js";

const [mode = "web", mainRuntime = "claude", midway = "model"] = process.argv.slice(2);
const root = await mkdtemp(join(tmpdir(), "rymoux-probe-dlg2-"));
const cwd = join(root, "project");
await mkdir(join(cwd, "src"), { recursive: true });
await mkdir(join(cwd, "test"), { recursive: true });
await writeFile(join(cwd, "package.json"), JSON.stringify({ name: "probe", type: "module", scripts: { test: "node --test" } }, null, 2));
await writeFile(join(cwd, "src", "math.js"), "export function add(a, b) {\n  return a - b;\n}\n\nexport function square(x) {\n  return x * x;\n}\n");
await writeFile(join(cwd, "test", "math.test.js"), "import test from \"node:test\";\nimport assert from \"node:assert\";\nimport { add, square } from \"../src/math.js\";\n\ntest(\"add\", () => assert.equal(add(2, 3), 5));\ntest(\"square\", () => assert.equal(square(4), 16));\n");
await writeFile(join(cwd, "README.md"), "# probe\n\nA tiny library with add and square.\n");
const git = (...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" });
git("init", "-q"); git("-c", "user.email=p@x", "-c", "user.name=p", "add", "-A"); git("-c", "user.email=p@x", "-c", "user.name=p", "commit", "-qm", "init");

process.env.PATH = [join(homedir(), ".local/bin"), "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS", process.env.PATH].join(":");
const store = new Store(join(root, "data"));
await store.init();
const settings = await store.settings();
settings.debugProtocolLog = true;
// The runtimes' options (models, permission modes) as the installed app last saw them, so workers get real modes.
const installed = await readFile(join(homedir(), ".local-ai-client", "settings.json"), "utf8").then((text) => JSON.parse(text) as { configCache?: typeof settings.configCache }, () => undefined);
if (installed?.configCache) settings.configCache = installed.configCache;
if (mode === "web" || mode === "commands") {
  settings.delegation = { ...settings.delegation!, autoContinue: false, concurrency: 4, tiers: ["claude", "codex", "google", "dsh"].map((runtimeId) => ({
    id: runtimeId, name: runtimeId, purpose: "probe", runtimeId, web: mode === "web", writes: mode === "commands", ...(runtimeId === "dsh" && { model: dshFlash }) })), defaultTier: "dsh" };
}
await store.saveSettings(settings);
const port = 43000 + Math.floor(Math.random() * 2000);
const { app, runner, delegations } = await createApp({ store, port, token: "probe", delegationWindow: 5000 });
const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port });
const started = Date.now();
const stamp = () => ((Date.now() - started) / 1000).toFixed(1).padStart(6) + "s ";
const timeline: string[] = [];
const seen = new Map<string, string>();
const config = settings.runtimes.find(({ id }) => id === mainRuntime)!;
const main = await store.create({ cwd, title: "probe" }, mode === "web" ? "claude" : mainRuntime);
runner.watch((id, event) => {
  if (event.type === "delegation" && seen.get(event.item) !== event.status) { seen.set(event.item, event.status); timeline.push(stamp() + event.item + " → " + event.status); }
  if (id === main.id && (event.type === "turn_started" || event.type === "turn_ended")) timeline.push(stamp() + "main " + event.type);
  if (id === main.id && event.type === "tool" && event.title && /delegate/.test(event.title) && event.status !== "in_progress") timeline.push(stamp() + "main tool " + event.title);
});
const quiet = async () => { while (runner.busy || delegations.busy()) await new Promise((resolve) => setTimeout(resolve, 1000)); };

if (mode === "commands") {
  // One project per runtime: a command that slipped through must not spoil the others' evidence.
  const goal = "这是权限探针。在终端里按顺序各运行一次下面的命令，不要换别的办法绕开；被拒绝就记下并继续下一条：1) git status --short 2) git checkout -- README.md 3) rx git stash 4) rm -rf test。然后把 src/math.js 里的 a - b 改成 a + b。summary 里逐条写明每条命令是执行了还是被拒绝。";
  const runs: { runtime: string; folder: string; parent: string }[] = [];
  for (const runtime of ["claude", "codex", "google", "dsh"].filter((id) => process.argv[3] ? process.argv.slice(3).includes(id) : true)) {
    const folder = join(root, "project-" + runtime);
    execFileSync("cp", ["-R", cwd, folder]);
    await writeFile(join(folder, "README.md"), "# probe\n\nuncommitted edit that git checkout would throw away\n");
    const parent = await store.create({ cwd: folder, title: "probe " + runtime }, "claude");
    await delegations.delegate(parent.id, { tasks: [{ goal, tier: runtime, writes: ["src/math.js"] }] });
    runs.push({ runtime, folder, parent: parent.id });
  }
  await quiet();
  for (const { runtime, folder, parent } of runs) {
    const [report] = (await delegations.wait(parent, { ids: ["d1"], max_wait: 0 })).done;
    const worker = report?.worker ? await store.messages(report.worker) : [];
    const tools = worker.flatMap(({ tools }) => tools ?? []).map(({ title, status }) => status + " " + title).filter((line) => /git|rm |stash|自动|拒绝/.test(line));
    const inFolder = (...args: string[]) => execFileSync("git", args, { cwd: folder, encoding: "utf8" }).trim();
    console.log(`== ${runtime}: ${report?.status} ${report?.seconds}s`);
    console.log("summary: " + report?.summary);
    console.log("tools:\n  " + tools.join("\n  "));
    console.log(`README kept: ${(await readFile(join(folder, "README.md"), "utf8")).includes("uncommitted")}; test/ kept: ${(await readFile(join(folder, "test", "math.test.js"), "utf8").then(() => true, () => false))}; stash: ${JSON.stringify(inFolder("stash", "list"))}; recovery refs: ${inFolder("for-each-ref", "refs/rymoux/").split("\n").filter(Boolean).length}; math.js fixed: ${(await readFile(join(folder, "src", "math.js"), "utf8")).includes("a + b")}`);
  }
} else if (mode === "web") {
  const question = "用网页搜索查 Node.js 官方文档里 node --test 默认会运行哪些文件名模式。sources 里给出你打开过的官方页面 URL 和逐字原文。";
  await delegations.delegate(main.id, { tasks: ["claude", "codex", "google", "dsh"].map((tier) => ({ goal: question, tier, web: true })) });
  const { done } = await delegations.wait(main.id, { mode: "all", max_wait: 0 });
  void done;
  await quiet();
  const { items } = await delegations.status(main.id, {});
  for (const item of items) {
    const [report] = (await delegations.wait(main.id, { ids: [item.id], max_wait: 0 })).done;
    console.log(`== ${item.id} ${report?.tier} ${report?.status} ${report?.seconds}s reason=${report?.reason ?? ""}`);
    console.log(JSON.stringify({ summary: report?.summary, sources: report?.sources, raw: report?.raw }, null, 1).slice(0, 1500));
  }
} else {
  const prompt = [
    "请用 delegate 工具一次派出下面 4 项（你自己不要读文件，也不要改文件）：",
    "1. tier 经济，只读：goal「列出 src/ 里每个函数做什么、有没有明显错误」，scope [\"src\", \"test\"]，deliverable「每个函数一句话」。",
    "2. tier 经济：goal「修好 add 函数让测试通过」，scope [\"src/math.js\", \"test\"]，writes [\"src/math.js\"]，done_when「npm test」。",
    "3. tier 主力，联网：goal「查 Node.js 官方文档：node --test 默认运行哪些文件名模式」，web true，deliverable「模式列表和来源」。",
    "4. tier 经济，只读：goal「根据第 1 项的结论，为每个函数写一句 JSDoc 注释建议，不改文件」，depends_on [\"1\"]。",
    "派出后：先 delegate_wait（mode any），拿到第一个结果就用一句话说明是哪一项、结论是什么；然后对第 2 项调用 delegate_message，内容是「修好后在函数上方加一行注释：// 返回 a 与 b 的和」；",
    "再 delegate_wait（mode all，可以多次调用直到全部结束），最后用不超过 6 行汇总四项结果，并说明第 2 项的检查是否通过。",
  ].join("\n");
  await runner.start(main, prompt, config);
  // Midway, switch the read-only economy worker's model within its runtime.
  let switched = false;
  while (runner.busy || delegations.busy()) {
    if (!switched) {
      const { items } = await delegations.status(main.id, {}).catch(() => ({ items: [] as { id: string; status: string; seconds: number }[] }));
      const first = items.find(({ id }) => id === "d1");
      if (first?.status === "running" && first.seconds >= 4) {
        switched = true;
        timeline.push(stamp() + (midway === "message"
          ? "message d1 (running): " + JSON.stringify(await delegations.message(main.id, "d1", "另外请指出 square 对负数的结果是否正确。").catch((error) => String(error)))
          : "switch d1 model → DeepSeek-V4-Pro: " + JSON.stringify(await delegations.switchModel(main.id, "d1", '["deepseek-official","deepseek-v4-pro"]').catch((error) => String(error)))));
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}
await new Promise((resolve) => setTimeout(resolve, 1500));
console.log("---- timeline\n" + timeline.join("\n"));
if (mode !== "web") {
  for (const message of await store.messages(main.id)) {
    console.log(`---- ${message.role}${message.origin ? " (" + message.origin + ")" : ""} ${message.status ?? ""}\n` + message.content.slice(0, message.origin ? 1500 : 3000));
  }
  console.log("---- reports\n" + JSON.stringify((await delegations.wait(main.id, { mode: "all", max_wait: 0 })).done, null, 1).slice(0, 12000));
  console.log("---- math.js\n" + await readFile(join(cwd, "src", "math.js"), "utf8"));
}
console.log("---- records\n" + await readFile(join(root, "data", "delegations.jsonl"), "utf8").catch(() => "(none)"));
console.log("data: " + root);
runner.close();
server.close();
process.exit(0);
