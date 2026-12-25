import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { system } from "../src/system/index.js";
import { AcpRuntime } from "../src/server/acp.js";
import { workerFollowUp, workerPreamble } from "../src/server/delegateText.js";
import { createApp } from "../src/server/index.js";
import { Store } from "../src/server/store.js";
import type { DelegationSettings } from "../src/server/types.js";
import { remove, repository } from "./here.js";

const tsx = import.meta.resolve("tsx");
const agent = (name: string) => ({ command: process.execPath, args: ["--disable-warning=DEP0205", "--import", tsx, repository("tests/" + name)] });
let root: string, cwd: string, log: string, store: Store;
let context: Awaited<ReturnType<typeof setup>>;

async function setup(options: { git?: boolean; delegation?: Partial<DelegationSettings> } = {}) {
  cwd = join(root, "project");
  await mkdir(join(cwd, "src"), { recursive: true });
  await writeFile(join(cwd, "src", "a.ts"), "// fixture\nconst answer = 42;\nexport { answer };\n");
  await writeFile(join(cwd, "notes.md"), "notes\n");
  if (options.git) {
    const git = (...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" });
    git("init", "-q"); git("config", "core.autocrlf", "false"); git("-c", "user.email=t@x", "-c", "user.name=t", "add", "-A"); git("-c", "user.email=t@x", "-c", "user.name=t", "commit", "-qm", "init");
  }
  store = new Store(join(root, "data"));
  await store.init();
  const settings = await store.settings();
  settings.runtimes = settings.runtimes.map((runtime) => runtime.id === "google" ? { ...runtime, ...agent("delegating-agent.ts") }
    : runtime.id === "dsh" ? { ...runtime, ...agent("worker-agent.ts") } : runtime);
  settings.runtimes.push({ id: "fake2", label: "Fake Two", kind: "acp", readOnlyMode: "read-only", ...agent("worker-agent.ts") });
  settings.delegation = { ...settings.delegation!, tiers: [
    { id: "primary", name: "主力", purpose: "难的", runtimeId: "fake2", web: true, writes: true },
    { id: "economy", name: "经济", purpose: "多读", runtimeId: "dsh", web: true, writes: true }], ...options.delegation };
  // The main agent's permission modes, as a real runtime would report them.
  settings.configCache = { ...settings.configCache, google: [{ id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "default",
    options: [{ value: "default", name: "Default" }, { value: "plan", name: "Plan" }] }] };
  await store.saveSettings(settings);
  // A free port from the system: these tests also run in several processes at once.
  const port = await new Promise<number>((resolve) => { const probe = createServer().listen(0, "127.0.0.1", () => { const { port } = probe.address() as AddressInfo; probe.close(() => resolve(port)); }); });
  const notices: { id: string; text: string }[] = [];
  const { app, runner, delegations, onDelegationNotice } = await createApp({ store, port, token: "t", delegationWindow: 300,
    factory: (config, emit, host) => new AcpRuntime(config, emit, undefined, host) });
  onDelegationNotice((id, text) => notices.push({ id, text }));
  const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port });
  const google = settings.runtimes.find(({ id }) => id === "google")!;
  const main = await store.create({ cwd }, "google");
  return { app, runner, delegations, google, main, port, notices, close: () => { runner.close(); server.close(); } };
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "rymoux-delegate-"));
  log = join(root, "worker.log");
  process.env.RYMOUX_WORKER_LOG = log;
  process.env.RYMOUX_REPO = repository("");
  delete process.env.RYMOUX_WORKER_DELAY;
});
afterEach(async () => {
  // A turn that was just starting may bring up its agent after the others were closed: close until every turn has ended.
  for (let settled = false; context && !settled;) { context.close(); settled = await Promise.race([context.runner.settle().then(() => true, () => true), new Promise<false>((resolve) => setTimeout(() => resolve(false), 500))]); }
  context?.close();
  await remove(root);
}, 30_000);

type Entry = { sessionId: string; text?: string; permission?: string; kind?: string; model?: string; at: number; env?: { mode: string | null; owner: string | null }; args?: string[]; scenario?: string };
const entries = async () => existsSync(log) ? (await readFile(log, "utf8")).trim().split("\n").map((line) => JSON.parse(line) as Entry) : [];
const prompts = async () => (await entries()).filter(({ text }) => text);
const ended = (id: string) => async () => {
  const { items } = await context.delegations.status(context.main.id, { ids: [id] });
  expect(["done", "failed", "timeout", "cancelled", "interrupted", "needs_input"]).toContain(items[0].status);
};

test("through the MCP bridge: five fixed delegation tools and two history tools; delegate returns at once; depends_on waits; delegate_wait all gets checked reports", async () => {
  context = await setup();
  const { runner, google, main } = context;
  const calls = [["delegate", { tasks: [{ goal: "quotes one", scope: ["src"] }, { goal: "quotes two", tier: "不存在的档" }, { goal: "quotes three", depends_on: ["1"] }] }],
    ["delegate_wait", { mode: "all", max_wait: 30 }]];
  await runner.start(main, "calls " + JSON.stringify(calls), google);
  await vi.waitFor(() => expect(runner.isRunning(main.id)).toBe(false), { timeout: 40_000 });
  const reply = (await store.messages(main.id)).at(-1)!;
  const { tools, results } = JSON.parse(reply.content) as { tools: string[]; results: { name: string; isError: boolean; value: any }[] };
  expect(tools).toEqual(["delegate", "delegate_wait", "delegate_status", "delegate_message", "delegate_cancel", "search_history", "read_history", "list_sessions", "list_specs", "read_spec", "save_spec"]);
  expect(results[0].value.items.map(({ id, status }: { id: string; status: string }) => [id, status])).toEqual([["d1", "queued"], ["d2", "queued"], ["d3", "queued"]]);
  expect(results[0].value.items[1].note).toBe("没有名为「不存在的档」的档次，已用默认档「经济」执行");
  const done = results[1].value.done as any[];
  expect(done.map(({ id, status }) => [id, status])).toEqual([["d1", "done"], ["d2", "done"], ["d3", "done"]]);
  expect(done[0].observations.map(({ verified }: { verified: boolean }) => verified)).toEqual([true, false]);
  expect(done[0].sources).toEqual([expect.objectContaining({ url: "http://127.0.0.1/not-public", verified: false })]);
  expect(done[1].note).toContain("已用默认档");
  // The dependent item started only after its dependency finished, and was told its result.
  const all = await prompts();
  const first = all.find(({ scenario, text }) => scenario === "quotes" && text!.includes("目标：quotes one"))!;
  const third = all.find(({ text }) => text!.includes("目标：quotes three"))!;
  expect(third.text).toContain("前置任务的结果：\n[d1] ");
  expect(third.at).toBeGreaterThan(first.at + 250);
  for (const { text, env, args } of all) {
    expect(text!.startsWith(workerPreamble + "<task>\n编号：d")).toBe(true);
    expect(text).toContain("可改：无（只读）\n联网：可以");
    expect(env!.mode).toBe("read-only");
    expect(args!.at(-1)).toMatch(/dsh-worker-read-web\.yml$/);
  }
  expect((await entries()).filter(({ kind }) => kind === "fetch").map(({ permission }) => permission)).toEqual(["yes", "yes", "yes"]);
  expect(reply.delegations?.[0]).toMatchObject({ items: ["d1", "d2", "d3"], workers: [] });
  expect(reply.delegations?.[1]).toMatchObject({ items: ["d1", "d2", "d3"] });
  expect(reply.tools?.some(({ title }) => title.startsWith("下派 3 项（d1–d3）"))).toBe(true);
  const records = join(root, "data", "delegations.jsonl");
  await vi.waitFor(() => readFile(records, "utf8"));
  const lines = (await readFile(records, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
  expect(lines).toHaveLength(3);
  expect(lines.find(({ item }) => item === "d1")).toMatchObject({ item: "d1", tier: "经济", runtime: "dsh", status: "done", filesRead: ["src/a.ts"], rereadWhole: 1, truncated: false, escalated: false, conflict: false });
}, 60_000);

test("delegate_wait any returns the first; overlapping writes run one after another; locks go on done, cancel and crash", async () => {
  context = await setup();
  const { delegations, main } = context;
  process.env.RYMOUX_WORKER_DELAY = "700";
  const { items } = await delegations.delegate(main.id, { tasks: [
    { goal: "edit src/a.ts", writes: ["src"] }, { goal: "edit src/b.ts", writes: ["src/b.ts"] }, { goal: "quotes fast", tier: "主力" }] });
  expect(items.map(({ id }) => id)).toEqual(["d1", "d2", "d3"]);
  await vi.waitFor(async () => expect((await delegations.status(main.id, { ids: ["d2"] })).items[0].status).toBe("locked"));
  const any = await delegations.wait(main.id, { ids: ["d1", "d2", "d3"], mode: "any", max_wait: 30 });
  expect(any.done.length).toBeGreaterThanOrEqual(1);
  expect(any.pending.length).toBeGreaterThanOrEqual(1);
  const all = await delegations.wait(main.id, { ids: ["d1", "d2", "d3"], mode: "all", max_wait: 30 });
  expect(all.pending).toEqual([]);
  const edits = (await prompts()).filter(({ scenario }) => scenario === "edit");
  const finishedFirst = (await entries()).find(({ kind, sessionId }) => kind === "edit" && sessionId === edits[0].sessionId)!;
  expect(edits[1].at).toBeGreaterThan(finishedFirst.at + 600);
  const folder = await realpath(cwd);
  expect(delegations.locks.list(folder)).toEqual([]);
  expect(await readFile(join(cwd, "src", "a.ts"), "utf8")).toMatch(/^edited by/);
  // Cancelled and crashed workers release their locks too.
  await delegations.delegate(main.id, { tasks: [{ goal: "slow", writes: ["docs"] }, { goal: "crash", writes: ["lib"] }] });
  // Inside Rymoux a lock belongs to "<main session>/d4": numbers repeat across main sessions.
  await vi.waitFor(() => expect(delegations.locks.list(folder).map(({ item }) => item)).toContain(main.id + "/d4"), { timeout: 15_000 });
  await delegations.cancel(main.id, ["d4"]);
  await vi.waitFor(ended("d4"), { timeout: 20_000 });
  await vi.waitFor(ended("d5"), { timeout: 20_000 });
  expect((await delegations.status(main.id, { ids: ["d4", "d5"] })).items.map(({ status }) => status)).toEqual(["cancelled", "failed"]);
  expect(delegations.locks.list(folder)).toEqual([]);
}, 90_000);

test("in a Git folder: nothing is undone by itself; the worker's own out-of-scope edits are flagged and undone on request", async () => {
  context = await setup({ git: true });
  const { app, delegations, main, port } = context;
  process.env.RYMOUX_WORKER_DELAY = "800";
  // A change its tool record names is the worker's: flagged, kept, undone only when asked. One nobody claims is not touched.
  await delegations.delegate(main.id, { tasks: [{ goal: "edit src/b.ts notes.md own", writes: ["src"] }, { goal: "edit src/c.ts README.md", writes: ["src/c.ts"] }] });
  const [edit, unclaimed] = (await delegations.wait(main.id, { ids: ["d1", "d2"], mode: "all", max_wait: 30 })).done as any[];
  await delegations.delegate(main.id, { tasks: [{ goal: "quotes stale" }] });
  await vi.waitFor(async () => expect((await prompts()).length).toBe(3), { timeout: 15_000 });
  await new Promise((resolve) => setTimeout(resolve, 300));
  await writeFile(join(cwd, "src", "a.ts"), "// someone else changed it\n");
  const [stale] = (await delegations.wait(main.id, { ids: ["d3"], max_wait: 30 })).done as any[];
  expect(edit.changes.files.map(({ path }: { path: string }) => path)).toContain("src/b.ts");
  expect(edit.changes.out_of_scope).toEqual(["notes.md"]);
  expect(await readFile(join(cwd, "notes.md"), "utf8")).toBe("stray\n");
  expect(unclaimed.changes.out_of_scope).toEqual([]);
  expect(unclaimed.changes.unattributed).toContain("README.md");
  expect(await readFile(join(cwd, "README.md"), "utf8")).toBe("stray\n");
  const undo = await app.request(`/api/delegations/${main.id}/d1`, { method: "POST", headers: { host: "127.0.0.1:" + port, cookie: "rymoux=t", "content-type": "application/json" }, body: JSON.stringify({ action: "undo" }) });
  const undone = await undo.json() as { undone: string[]; backup: string };
  expect(undone.undone).toEqual(["notes.md"]);
  expect(await readFile(join(cwd, "notes.md"), "utf8")).toBe("notes\n");
  expect(await readFile(join(undone.backup, "notes.md"), "utf8")).toBe("stray\n");
  expect(edit.changes.diff).toContain("+++ b/src/b.ts");
  expect(existsSync(edit.changes.reverse_patch)).toBe(true);
  expect(stale.stale_reads).toEqual(["src/a.ts"]);
  const view = await app.request(`/api/sessions/${main.id}/changes?message=delegation:d1`, { headers: { host: "127.0.0.1:" + port, cookie: "rymoux=t" } });
  expect((await view.json()).files.map(({ path }: { path: string }) => path)).toContain("src/b.ts");
}, 60_000);

test("done_when: only rx's record of the worker's own run after its last edit counts; Rymoux runs nothing; a failed check does not stop dependents", async () => {
  // Without automatic continuation each item is recorded as it ends, so the statistics can be read at once.
  context = await setup({ delegation: { autoContinue: false } });
  const { delegations, main } = context;
  await delegations.delegate(main.id, { tasks: [
    { goal: "check test -f src/a.ts", writes: ["src"], done_when: "test -f src/a.ts" },
    { goal: "check then-edit test -f src/a.ts", writes: ["src/b"], done_when: "test -f src/a.ts" },
    { goal: "check skip", writes: ["src/c"], done_when: "test -f nope.txt" },
    { goal: "check skip", writes: ["src/d"], done_when: "test -f nope.txt", verify: false },
    { goal: "check test -f nope.txt", writes: ["src/e"], done_when: "test -f nope.txt" },
    { goal: "quotes after the failed check", depends_on: ["5"] },
  ] });
  const { done } = await delegations.wait(main.id, { mode: "all", max_wait: 45 });
  const byId = Object.fromEntries((done as any[]).map((report) => [report.id, report]));
  const checks = ["d1", "d2", "d3", "d4", "d5"].map((id) => [byId[id].checks.source, byId[id].checks.passed]);
  expect(checks).toEqual([["reused", true], ["unchecked", null], ["unchecked", null], ["skipped", null], ["reused", false]]);
  expect(byId.d1.checks.summary).toContain("rx: exit 0");
  expect(byId.d5.checks.summary).toContain("rx: exit 1");
  // The item whose check failed still ended done: its dependent ran.
  expect(byId.d5.status).toBe("done");
  expect(byId.d6.status).toBe("done");
  const runs = (await readFile(join(root, "data", "rx", "runs.jsonl"), "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  expect(runs.every(({ owner }) => owner !== "rymoux-check")).toBe(true);
  const stats = await delegations.stats();
  expect(stats["经济"]).toMatchObject({ count: 6, completionRate: 1, checked: 2, checkPassRate: 0.5, unverified: 4 });
}, 90_000);

test("a failure hands the work to the fallback tier, which continues from a handoff", async () => {
  context = await setup();
  const { delegations, main } = context;
  await delegations.delegate(main.id, { tasks: [{ goal: "crash-dsh", fallback_tier: "主力" }] });
  const { done } = await delegations.wait(main.id, { ids: ["d1"], max_wait: 40 });
  expect(done[0]).toMatchObject({ status: "done", tier: "主力", summary: "接手完成", escalated: true });
  const handoff = (await prompts()).at(-1)!;
  expect(handoff.text).toContain("<handoff>\n接手说明：这项任务之前由「经济」档的 worker 做了一部分");
  expect(handoff.args).not.toContain("--patch");
}, 60_000);

test("messages, model switches: a question is answered in the same worker; a running worker is interrupted and continues", async () => {
  context = await setup();
  const { delegations, main } = context;
  await delegations.delegate(main.id, { tasks: [{ goal: "ask" }, { goal: "slow" }, { goal: "slow model" }] });
  const asked = await delegations.wait(main.id, { ids: ["d1"], max_wait: 30 });
  expect(asked.done[0]).toMatchObject({ status: "needs_input", question: "用 tabs 还是 spaces？" });
  await delegations.message(main.id, "d1", "用 spaces");
  await vi.waitFor(async () => expect((await delegations.status(main.id, { ids: ["d1"] })).items[0].status).toBe("done"), { timeout: 20_000 });
  await vi.waitFor(async () => expect((await prompts()).filter(({ scenario }) => scenario === "slow").length).toBe(2), { timeout: 20_000 });
  await delegations.message(main.id, "d2", "先只看 a.ts");
  await delegations.switchModel(main.id, "d3", "large");
  const { done } = await delegations.wait(main.id, { ids: ["d1", "d2", "d3"], mode: "all", max_wait: 40 });
  expect(done.map((report) => report!.summary)).toEqual(["收到补充：用 spaces；模型 small", "收到补充：先只看 a.ts；模型 small", "继续，模型 large"]);
  const all = await prompts();
  const d1 = all.filter(({ text }) => text!.includes("用 spaces"));
  expect(d1[0].text!.startsWith(workerFollowUp)).toBe(true);
  expect(new Set(all.filter(({ scenario }) => scenario === "ask").map(({ sessionId }) => sessionId)).size).toBe(1);
  expect((await entries()).some(({ model }) => model === "large")).toBe(true);
}, 90_000);

test("automatic continuation: results finishing close together reach the main session as one message, up to the round limit", async () => {
  context = await setup({ delegation: { autoContinueRounds: 1 } });
  const { delegations, main, runner, notices } = context;
  await delegations.delegate(main.id, { tasks: [{ goal: "quotes a" }, { goal: "quotes b" }] });
  await vi.waitFor(async () => expect((await store.messages(main.id)).filter(({ origin }) => origin === "delegation")).toHaveLength(1), { timeout: 30_000 });
  await vi.waitFor(() => expect(runner.isRunning(main.id)).toBe(false), { timeout: 15_000 });
  const message = (await store.messages(main.id)).find(({ origin }) => origin === "delegation")!;
  expect(message.content).toContain("#d1、#d2 已结束（自动续第 1 轮，最多 1 轮）");
  expect((await store.messages(main.id)).at(-1)?.delegations?.[0]).toMatchObject({ items: ["d1", "d2"] });
  // Results already taken by delegate_wait are not sent again; past the limit Rymoux stops and notifies.
  await delegations.delegate(main.id, { tasks: [{ goal: "quotes c" }] });
  await vi.waitFor(() => expect(notices).toHaveLength(1), { timeout: 30_000 });
  expect((await store.messages(main.id)).filter(({ origin }) => origin === "delegation")).toHaveLength(1);
}, 60_000);

test("after a restart, running items are interrupted, their work kept, and the main session is told", async () => {
  context = await setup();
  const { delegations, main, runner } = context;
  await delegations.delegate(main.id, { tasks: [{ goal: "slow", writes: ["src"] }] });
  await vi.waitFor(async () => expect((await prompts()).length).toBe(1), { timeout: 15_000 });
  await writeFile(join(cwd, "src", "partial.ts"), "half done\n");
  // Simulate the process ending without a chance to clean up.
  runner.close();
  context.close();
  // A process that has ended starts no more turns.
  vi.spyOn(runner, "start").mockRejectedValue(new Error("ended"));
  const state = JSON.parse(await readFile(join(store.sessionDir(main.id), "delegation.json"), "utf8"));
  expect(state.items[0].status).toBe("running");
  const again = new Store(join(root, "data"));
  const { delegations: restarted, runner: second } = await createApp({ store: again, port: 43999, token: "t", delegationWindow: 200,
    factory: (config, emit, host) => new AcpRuntime(config, emit, undefined, host) });
  context = { ...context, delegations: restarted, runner: second, close: () => second.close() };
  const { items } = await restarted.status(main.id, {});
  expect(items[0]).toMatchObject({ id: "d1", status: "interrupted" });
  await vi.waitFor(async () => expect((await again.messages(main.id)).some(({ origin, content }) => origin === "delegation" && content.includes("\"status\":\"interrupted\""))).toBe(true), { timeout: 20_000 });
  const message = (await again.messages(main.id)).find(({ origin }) => origin === "delegation")!;
  expect(message.content).toContain("src/partial.ts");
  void delegations;
}, 60_000);

test("permissions: Rymoux's own tools never ask; a third-party MCP tool uses the project approval policy", async () => {
  context = await setup();
  const { runner, google, main } = context;
  await runner.start(main, "permissions", google);
  await vi.waitFor(() => expect(runner.snapshot(main.id)?.permissions[0]?.mcp).toEqual({ server: "ext", tool: "search" }), { timeout: 15_000 });
  const card = runner.snapshot(main.id)!.permissions[0];
  expect(card.options.map(({ optionId, name }) => [optionId, name])).toEqual([["allow", "Allow"], ["deny", "Deny"], ["rymoux-remember", system.projectCommand ? "允许 24 小时" : "以后都允许"]]);
  const started = Date.now();
  expect(runner.respond(main.id, card.requestId, "rymoux-remember")).toBe(true);
  await vi.waitFor(() => expect(runner.isRunning(main.id)).toBe(false), { timeout: 15_000 });
  expect(JSON.parse((await store.messages(main.id)).at(-1)!.content)).toEqual(["allow", "allow", "allow"]);
  const folder = await realpath(cwd);
  const approvals = (await store.settings()).mcpApprovals;
  expect(approvals).toEqual([expect.objectContaining({ project: folder, runtimeId: system.projectCommand ? "*" : "google", server: "ext", tool: "search" })]);
  if (system.projectCommand) {
    const expiry = approvals![0].expires!;
    expect(expiry).toBeGreaterThanOrEqual(started + 86_400_000);
    expect(expiry).toBeLessThanOrEqual(Date.now() + 86_400_000);
    const now = vi.spyOn(Date, "now").mockReturnValue(expiry);
    try { expect((await store.settings()).mcpApprovals).toEqual([]); } finally { now.mockRestore(); }
  } else expect(approvals![0].expires).toBeUndefined();
}, 30_000);

test("the delegation tools are attached to main sessions only; side sessions get the history tools", async () => {
  context = await setup();
  const { runner, google, main } = context;
  await runner.start(main, "tools", google);
  await vi.waitFor(() => expect(runner.isRunning(main.id)).toBe(false), { timeout: 15_000 });
  const [server] = JSON.parse((await store.messages(main.id)).at(-1)!.content) as { name: string; env: { name: string }[] }[];
  expect(server.name).toBe("rymoux");
  const side = await store.create({ cwd, parentId: main.id }, "google");
  await runner.start(side, "tools", google);
  await vi.waitFor(() => expect(runner.isRunning(side.id)).toBe(false), { timeout: 15_000 });
  // A side session gets Rymoux's server too, with the read-only history tools only (MEM1).
  const [sideServer] = JSON.parse((await store.messages(side.id)).at(-1)!.content) as { name: string; env: { name: string; value: string }[] }[];
  expect(sideServer.name).toBe("rymoux");
  expect(sideServer.env).toContainEqual({ name: "RYMOUX_TOOLS", value: "side" });
  expect(server.env.some(({ name }) => name === "RYMOUX_TOOLS")).toBe(false);
}, 30_000);

// ---------- combined scenarios (FIX1) ----------
const request = (path: string, init: { method?: string; body?: unknown } = {}) => context.app.request(path, { method: init.method ?? "GET",
  headers: { host: "127.0.0.1:" + context.port, cookie: "rymoux=t", "content-type": "application/json" }, ...(init.body !== undefined && { body: JSON.stringify(init.body) }) });

test("two main sessions each with a d1: running, stopping and locks stay apart", async () => {
  context = await setup();
  const { delegations, main, runner } = context;
  const other = await store.create({ cwd }, "google");
  await delegations.delegate(main.id, { tasks: [{ goal: "slow", writes: ["docs"] }] });
  await delegations.delegate(other.id, { tasks: [{ goal: "slow" }] });
  const status = async (parent: string) => (await delegations.status(parent, { ids: ["d1"] })).items[0].status;
  await vi.waitFor(async () => { expect(await status(main.id)).toBe("running"); expect(await status(other.id)).toBe("running"); }, { timeout: 15_000 });
  const folder = await realpath(cwd);
  expect(delegations.locks.list(folder).map(({ item }) => item)).toEqual([main.id + "/d1"]);
  // Stopping the other session's d1 stops that one only, and leaves this session's lock.
  await delegations.cancel(other.id, ["d1"]);
  await vi.waitFor(async () => expect(await status(other.id)).toBe("cancelled"), { timeout: 20_000 });
  expect(await status(main.id)).toBe("running");
  expect(delegations.locks.list(folder).map(({ item }) => item)).toEqual([main.id + "/d1"]);
  const worker = (await store.list()).find((meta) => meta.parentId === main.id && meta.worker)!;
  expect(runner.isRunning(worker.id)).toBe(true);
  await delegations.cancel(main.id, ["d1"]);
  await vi.waitFor(async () => expect(await status(main.id)).toBe("cancelled"), { timeout: 20_000 });
  expect(delegations.locks.list(folder)).toEqual([]);
}, 60_000);

test("a read-only main session's workers only read (the web stays); switching to read-only takes write rights back at once", async () => {
  context = await setup();
  const { delegations, main } = context;
  await request(`/api/sessions/${main.id}`, { method: "PATCH", body: { option: { id: "mode", value: "plan" } } });
  const queued = await delegations.delegate(main.id, { tasks: [{ goal: "edit src/b.ts", writes: ["src"] }] });
  expect(queued.items[0].note).toBe("主会话是只读模式，worker 也按只读执行");
  const [readOnly] = (await delegations.wait(main.id, { ids: ["d1"], max_wait: 30 })).done as any[];
  expect(readOnly.note).toBe("主会话是只读模式，worker 也按只读执行");
  const first = (await prompts())[0];
  expect(first.text).toContain("可改：无（只读）\n联网：可以");
  expect((await entries()).filter(({ kind }) => kind === "edit").map(({ permission }) => permission)).toEqual(["no"]);
  expect(existsSync(join(cwd, "src", "b.ts"))).toBe(false);
  // Writable again: a worker may write; the switch back to read-only refuses its next edit and frees its lock.
  await request(`/api/sessions/${main.id}`, { method: "PATCH", body: { option: { id: "mode", value: "default" } } });
  process.env.RYMOUX_WORKER_DELAY = "1500";
  await delegations.delegate(main.id, { tasks: [{ goal: "edit2 src/c.ts src/d.ts", writes: ["src"] }] });
  await vi.waitFor(() => expect(existsSync(join(cwd, "src", "c.ts"))).toBe(true), { timeout: 15_000 });
  const folder = await realpath(cwd);
  expect(delegations.locks.list(folder)).toHaveLength(1);
  const patched = await request(`/api/sessions/${main.id}`, { method: "PATCH", body: { option: { id: "mode", value: "plan" } } });
  expect(patched.status).toBe(200);
  expect(delegations.locks.list(folder)).toEqual([]);
  const [revoked] = (await delegations.wait(main.id, { ids: ["d2"], max_wait: 30 })).done as any[];
  expect(revoked).toMatchObject({ summary: "第二处被拒绝", note: "主会话已切换为只读，写权限已收回" });
  expect(existsSync(join(cwd, "src", "d.ts"))).toBe(false);
}, 60_000);

test("another program changes other files while a worker writes: nothing of theirs is undone; a subfolder session ignores the rest of the repository", async () => {
  context = await setup({ git: true });
  const { delegations } = context;
  const sub = await store.create({ cwd: join(cwd, "src") }, "google");
  process.env.RYMOUX_WORKER_DELAY = "1200";
  await delegations.delegate(sub.id, { tasks: [{ goal: "edit b.ts", writes: ["b.ts"] }] });
  await vi.waitFor(() => expect(existsSync(join(cwd, "src", "b.ts"))).toBe(true), { timeout: 15_000 });
  await writeFile(join(cwd, "notes.md"), "edited in my editor\n");
  await writeFile(join(cwd, "src", "x.txt"), "another program\n");
  const [report] = (await delegations.wait(sub.id, { ids: ["d1"], max_wait: 30 })).done as any[];
  expect(report.changes.files.map(({ path }: { path: string }) => path)).toEqual(["b.ts"]);
  expect(report.changes.out_of_scope).toEqual([]);
  expect(report.changes.unattributed).toEqual(["x.txt"]);
  expect(await readFile(join(cwd, "notes.md"), "utf8")).toBe("edited in my editor\n");
  expect(await readFile(join(cwd, "src", "x.txt"), "utf8")).toBe("another program\n");
}, 60_000);

test("a worker may not rewrite Git state or delete recursively, rx or not; the recovery point brings the folder back after showing the diff", async () => {
  // Without the automatic follow-up turn, which rightly blocks a restore while it runs.
  context = await setup({ git: true, delegation: { autoContinue: false } });
  const { delegations, main } = context;
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
  await writeFile(join(cwd, "notes.md"), "my uncommitted notes\n");
  await writeFile(join(cwd, "draft.txt"), "untracked draft\n");
  const head = git("rev-parse", "HEAD"), branch = git("branch", "--show-current");
  await delegations.delegate(main.id, { tasks: [
    { goal: "edit src/b.ts", writes: ["src"] }, { goal: "run git checkout -- notes.md" }, { goal: "run rx git stash" },
    { goal: "run rm -rf src" }, { goal: "run git status --short" }] });
  const { done } = await delegations.wait(main.id, { mode: "all", max_wait: 45 });
  expect((done as any[]).map(({ id, status }) => [id, status])).toEqual([["d1", "done"], ["d2", "failed"], ["d3", "failed"], ["d4", "failed"], ["d5", "done"]]);
  const asked = (await entries()).filter(({ kind }) => kind === "execute").map(({ command, permission }: any) => [command, permission]);
  expect(Object.fromEntries(asked)).toEqual({ "git checkout -- notes.md": "no", "rx git stash": "no", "rm -rf src": "no", "git status --short": "yes" });
  expect(await readFile(join(cwd, "notes.md"), "utf8")).toBe("my uncommitted notes\n");
  expect(git("rev-parse", "HEAD")).toBe(head);
  expect(git("branch", "--show-current")).toBe(branch);
  expect(git("diff", "--cached", "--name-only")).toBe("");
  // One recovery point (only d1 could write), with the untracked draft and the uncommitted notes in it.
  const refs = git("for-each-ref", "--format=%(refname)", "refs/rymoux/").trim().split("\n");
  expect(refs).toHaveLength(1);
  expect(git("show", refs[0] + ":draft.txt")).toBe("untracked draft\n");
  expect(git("show", refs[0] + ":notes.md")).toBe("my uncommitted notes\n");
  const { groups } = await (await request(`/api/delegations?session=${main.id}`)).json() as { groups: { batch: number; restorable?: boolean }[] };
  expect(groups[0]).toMatchObject({ batch: 1, restorable: true });
  // The diff comes first; restoring needs the explicit call.
  const preview = await (await request(`/api/sessions/${main.id}/changes?message=restore:1`)).json() as { files: { path: string }[] };
  expect(preview.files.map(({ path }) => path)).toEqual(["src/b.ts"]);
  const restored = await (await request(`/api/delegations/${main.id}/batch/1/restore`, { method: "POST" })).json() as { files: string[]; backup: string };
  expect(restored).toMatchObject({ files: ["src/b.ts"] });
  expect(existsSync(join(cwd, "src", "b.ts"))).toBe(false);
  expect(await readFile(join(restored.backup, "src", "b.ts"), "utf8")).toMatch(/^edited by/);
  expect(await readFile(join(cwd, "draft.txt"), "utf8")).toBe("untracked draft\n");
  expect(git("rev-parse", "HEAD")).toBe(head);
}, 90_000);
