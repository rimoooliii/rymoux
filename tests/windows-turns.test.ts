import { appendFile, mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AcpRuntime } from "../src/server/acp.js";
import { CodexRuntime } from "../src/server/codex.js";
import { Delegations } from "../src/server/delegate.js";
import { Folders } from "../src/server/folders.js";
import { watchNotices } from "../src/server/index.js";
import { Runner } from "../src/server/runner.js";
import { record, Store } from "../src/server/store.js";
import type { RunEvent, Runtime, TurnStatus } from "../src/server/types.js";
import { system } from "../src/system/index.js";
import { isQueued, sendAfterTurn, unqueue } from "../src/web/queued.js";
import { remove, repository } from "./here.js";

const config = { id: "google", kind: "acp" as const, label: "Fixture" };
const original = { turnReview: system.turnReview, sessionFolders: system.sessionFolders };
let root: string;
let store: Store;
let runner: Runner;
const prompts: string[] = [];

beforeEach(async () => {
  system.turnReview = true;
  system.sessionFolders = true;
  root = await mkdtemp(join(tmpdir(), "rymoux-turns-"));
  store = new Store(join(root, "data"));
  await store.init();
  prompts.length = 0;
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  runner.close();
  await runner.settle();
  Object.assign(system, original);
  await remove(root);
});

function simulate(reason: () => string = () => "end_turn", overrides: Partial<Runtime> = {}) {
  runner = new Runner(store, (_config, emit) => ({
    alive: true, async start() { return "fixture"; }, async cancel() {}, respond() {}, kill() {},
    async prompt(_id, input) {
      prompts.push(input.text);
      emit({ type: "text", text: "已生成的正文" });
      return reason();
    },
    ...overrides,
  }), 100);
}

test("only a committed end_turn sends the queued draft, live and after reconnecting", async () => {
  let reason = "end_turn";
  simulate(() => reason);
  const session = await store.create({ title: "虚构示例" }, config.id);
  const notices: string[] = [];
  const stop = watchNotices(runner, store, (_id, state) => notices.push(state));
  const events: RunEvent[] = [];
  runner.subscribe(session.id, event => events.push(event));
  let deliver!: (event: { data: string }) => void;
  vi.stubGlobal("EventSource", class { set onmessage(cb: typeof deliver) { deliver = cb; } });
  const receive = (event: object) => deliver({ data: JSON.stringify({ sessionId: session.id, event }) });
  let startedAt: number;
  let pendingSave = false;
  vi.stubGlobal("fetch", async (path: string) => path.endsWith("/inflight")
    ? Response.json({ inflight: { startedAt } })
    : Response.json({ meta: { inFlight: pendingSave }, messages: await store.messages(session.id), inflight: null }));
  const cases: [string, TurnStatus, string][] = [
    ["cancelled", "cancelled", "clear"], ["max_tokens", "failed", "failed"],
    ["max_turn_requests", "failed", "failed"], ["refusal", "failed", "failed"], ["end_turn", "complete", "complete"],
  ];
  try {
    for (const [result, status, notice] of cases) {
      reason = result;
      notices.length = events.length = 0;
      await runner.start(session, "继续", config);
      await runner.settle();
      const reply = (await store.messages(session.id)).at(-1)!;
      expect(reply).toMatchObject({ content: "已生成的正文", stopReason: reason, status });
      if (status === "failed") expect(reply.error).toBeTruthy();
      const meta = (await store.get(session.id))!;
      expect(meta.inFlight).toBe(false);
      expect(Boolean(meta.bindings?.[config.id])).toBe(status !== "failed");
      await vi.waitFor(() => expect(notices).toEqual(["start", notice]), { interval: 5 });
      startedAt = reply.turnStartedAt!;
      const end = events.at(-1)!;
      expect(end).toEqual({ type: "turn_ended", ended: { startedAt, status } });
      const send = vi.fn(async () => {});
      sendAfterTurn(session.id, startedAt, send);
      receive(end);
      receive(end);
      expect(isQueued(session.id)).toBe(false);
      expect(send).toHaveBeenCalledTimes(status === "complete" ? 1 : 0);
      sendAfterTurn(session.id, startedAt, send);
      receive({ type: "hello" });
      await vi.waitFor(() => expect(isQueued(session.id)).toBe(false), { interval: 5 });
      expect(send).toHaveBeenCalledTimes(status === "complete" ? 2 : 0);
    }
    // The last message may already be on disk when saving the binding and clearing inFlight failed.
    pendingSave = true;
    const send = vi.fn(async () => {});
    sendAfterTurn(session.id, startedAt!, send);
    receive({ type: "hello" });
    await vi.waitFor(() => expect(isQueued(session.id)).toBe(false), { interval: 5 });
    expect(send).not.toHaveBeenCalled();
  } finally { unqueue(session.id); stop(); }
});

test("a title read or delivery error does not block the next notification", async () => {
  simulate();
  const one = await store.create({ title: "样例一" }, config.id);
  const two = await store.create({ title: "样例二" }, config.id);
  const notices: string[][] = [];
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const stop = watchNotices(runner, store, (id, state, title) => {
    if (id === one.id && state === "start") throw new Error("sample pipe unavailable");
    notices.push([state, title]);
  });
  runner.subscribe(one.id, event => {
    if (event.type === "turn_ended") vi.spyOn(store, "get").mockRejectedValueOnce(new Error("unavailable title"));
  });
  try {
    await runner.start(one, "检查", config);
    await runner.settle();
    await vi.waitFor(() => expect(notices).toEqual([["complete", "会话"]]));
    expect(log).toHaveBeenCalledTimes(1);
    await runner.start(two, "继续", config);
    await runner.settle();
    await vi.waitFor(() => expect(notices.at(-1)).toEqual(["complete", "样例二"]));
  } finally { stop(); }
});

test.each(["append", "edit", "retry"])("a failed %s keeps pins, bindings and hand edits for the next attempt", async step => {
  const start = vi.fn(async () => "shared");
  simulate(undefined, { start });
  const session = await store.create({ title: "最初的标题" }, config.id);
  const folders = new Folders(store.root);
  runner.news = (folder, since) => folders.news(folder, since);
  await runner.start(session, "最初的问题", config);
  await runner.settle();
  const [user, reply] = await store.messages(session.id);
  const original = { ...(await store.get(session.id))!, titleLocked: false, pinnedMessageIds: [user.id, reply.id] };
  await store.save(original);
  await folders.edited(await realpath(store.workspace(session)), "manual.py", "before\n", "after\n");
  const history = join(store.sessionDir(session.id), "messages.jsonl");
  const revision = step === "append" ? undefined : step === "edit" ? { supersede: [user.id, reply.id] }
    : { supersede: [reply.id], reuse: user, options: { model: "revision" } };
  if (step === "append") {
    vi.spyOn(store, "append").mockImplementationOnce(async () => {
      await appendFile(history, '{"id":"torn"');
      throw new Error("fixture write failed");
    });
  } else {
    const replace = system.replace;
    let fail = true;
    vi.spyOn(system, "replace").mockImplementation(async (from, to) => {
      if (fail && to === history) { fail = false; throw new Error("fixture write failed"); }
      return replace(from, to);
    });
  }
  await expect(runner.start(session, "修改问题", config, [], revision)).rejects.toThrow("fixture write failed");
  expect(runner.isRunning(session.id)).toBe(false);
  expect(await store.get(session.id)).toEqual(original);
  expect(await store.messages(session.id, true)).toEqual([user, reply]);
  expect(prompts).toHaveLength(1);
  // Retry the same user object, or continue the original thread without editing it.
  const next = await runner.start(session, step === "retry" ? user.content : "继续", config, [], step === "retry" ? revision : undefined);
  await runner.settle();
  expect(next.edits?.map(edit => edit.path)).toEqual(["manual.py"]);
  expect(prompts[1]).toContain("manual.py");
  expect(start).toHaveBeenCalledTimes(step === "retry" ? 2 : 1);
  expect((await store.get(session.id))?.editsSeen).toBe(1);
  expect((await store.messages(session.id)).at(-1)?.status).toBe("complete");
});

test.each(["append", "retry"])("a late %s error after the history commits does not duplicate the request", async step => {
  simulate();
  const session = await store.create({ title: "已保存" }, config.id);
  await runner.start(session, "原始问题", config);
  await runner.settle();
  const [user, reply] = await store.messages(session.id);
  if (step === "append") {
    const append = store.append.bind(store);
    vi.spyOn(store, "append").mockImplementationOnce(async (...args) => { await append(...args); throw new Error("fixture close failed"); });
    await runner.start(session, "继续", config);
  } else {
    const replace = store.supersede.bind(store);
    vi.spyOn(store, "supersede").mockImplementationOnce(async (...args) => { await replace(...args); throw new Error("fixture cleanup failed"); });
    await runner.start(session, user.content, config, [], { supersede: [reply.id], reuse: user });
  }
  await runner.settle();
  const messages = await store.messages(session.id);
  expect(prompts).toHaveLength(2);
  expect(messages.filter(item => item.role === "user").map(item => item.content)).toEqual(step === "append" ? ["原始问题", "继续"] : ["原始问题"]);
  expect(messages.at(-1)?.status).toBe("complete");
  expect((await store.get(session.id))?.inFlight).toBe(false);
});

test.each(["append", "metadata"])("a failure saving %s never reports a successful turn", async step => {
  simulate();
  const session = await store.create({ title: "保存失败示例" }, config.id);
  const notices: string[] = [];
  const stop = watchNotices(runner, store, (_id, state) => notices.push(state));
  const events: RunEvent[] = [];
  runner.subscribe(session.id, event => events.push(event));
  const append = store.append.bind(store), save = store.save.bind(store);
  if (step === "append") vi.spyOn(store, "append").mockImplementation(async (id, message) => {
    if (message.role === "assistant") throw new Error("fixture write failed");
    return append(id, message);
  });
  else vi.spyOn(store, "save").mockImplementation(async meta => {
    if (!meta.inFlight) throw new Error("fixture write failed");
    return save(meta);
  });
  try {
    await runner.start(session, "保存", config);
    await expect(runner.settle()).rejects.toThrow("fixture write failed");
    await vi.waitFor(() => expect(notices).toEqual(["start", "failed"]), { interval: 5 });
    expect(events).toContainEqual(expect.objectContaining({ type: "turn_ended", ended: expect.objectContaining({ status: "failed" }) }));
    expect(events).toContainEqual({ type: "warning", message: expect.stringContaining("fixture write failed") });
    expect(events.some(event => event.type === "done")).toBe(false);
    expect((await store.get(session.id))?.inFlight).toBe(true);
    const reopened = new Store(store.root);
    await reopened.init();
    expect((await reopened.get(session.id))?.inFlight).toBe(false);
    const messages = await reopened.messages(session.id);
    expect(messages).toHaveLength(2);
    if (step === "append") expect(messages[1].status).toBe("interrupted");
    else expect(messages[1].content).toBe("已生成的正文");
  } finally { stop(); }
});

test("closing stops a pending continuation and waits for the delivered report to reach disk", async () => {
  simulate();
  const { id } = await store.create({ title: "待保存记录" }, config.id);
  const report = { parent: id, elapsed: 1, status: "done", created: Date.now(), reads: {}, workers: [], conflicts: [], tools: 0 };
  const items = [{ ...report, id: "d1", delivered: true, consumed: true }, { ...report, id: "d2" }];
  const path = join(store.sessionDir(id), "delegation.json");
  await writeFile(path, JSON.stringify({ next: 3, batch: 1, items, outbox: ["d2"] }));
  const records = join(root, "reports");
  const delegations = new Delegations({ store, runner, records, rxLogs: root, options: () => [] });
  runner.hooks = delegations;
  await delegations.init();
  const settings = store.settings.bind(store);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const reading = vi.spyOn(store, "settings").mockImplementationOnce(async () => { await gate; return settings(); });
  runner.announce(id, { type: "turn_ended" });
  expect(reading).toHaveBeenCalledOnce();
  expect(delegations.editingBlocked(id)).toBe(true);
  runner.close();
  let done = false;
  const closing = runner.settle().then(() => { done = true; });
  try {
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(done).toBe(false);
    expect(delegations.editingBlocked(id)).toBe(false);
  } finally { release(); await closing; }
  expect(JSON.parse(await readFile(records, "utf8"))).toMatchObject({ item: "d1", status: "done" });
  expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({ items: [{ recorded: true }, { id: "d2" }], outbox: ["d2"] });
  expect(prompts).toHaveLength(0);
});

test("closing while a continuation reads history keeps it in the outbox without starting an agent", async () => {
  simulate();
  const { id } = await store.create({ title: "准备交付" }, config.id);
  const path = join(store.sessionDir(id), "delegation.json");
  const pending = { id: "d1", parent: id, elapsed: 1, status: "done", recorded: true,
    report: { id: "d1", summary: "待交付样本", changes: { files: [] } } };
  await writeFile(path, JSON.stringify({ next: 2, batch: 1, items: [pending], outbox: ["d1"] }));
  const delegations = new Delegations({ store, runner, records: join(root, "reports"), rxLogs: root, options: () => [], window: 0 });
  runner.hooks = delegations;
  await delegations.init();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const reading = vi.spyOn(store, "messages").mockImplementationOnce(async () => { await gate; return []; });
  runner.announce(id, { type: "turn_ended" });
  try { await vi.waitFor(() => expect(reading).toHaveBeenCalledOnce()); }
  finally { runner.close(); release(); }
  await runner.settle();
  expect(JSON.parse(await readFile(path, "utf8")).outbox).toEqual(["d1"]);
  expect((await delegations.status(id, {})).items[0].taken).toBeUndefined();
  expect(prompts).toEqual([]);
  expect(await store.messages(id)).toEqual([]);
});

test("after an unsaved reply, delegation waits for a user turn to recover it and then delivers once", async () => {
  simulate();
  const session = await store.create({ title: "待交付" }, config.id);
  const pending = { id: "d1", parent: session.id, elapsed: 1, status: "done", recorded: true,
    report: { id: "d1", summary: "下派样本", changes: { files: [] } } };
  await writeFile(join(store.sessionDir(session.id), "delegation.json"), JSON.stringify({ next: 2, batch: 1, items: [pending], outbox: ["d1"] }));
  const delegations = new Delegations({ store, runner, records: join(root, "reports"), rxLogs: root, options: () => [], window: 0 });
  runner.hooks = delegations;
  await delegations.init();
  const append = store.append.bind(store);
  vi.spyOn(store, "append").mockImplementationOnce(append).mockRejectedValueOnce(new Error("fixture write failed"));
  await runner.start(session, "第一轮", config);
  await expect(runner.settle()).rejects.toThrow("fixture write failed");
  await vi.waitFor(() => expect(delegations.editingBlocked(session.id)).toBe(false));
  expect((await delegations.status(session.id, {})).items[0].taken).toBeUndefined();
  expect((await store.get(session.id))?.inFlight).toBe(true);
  await expect(runner.start(session, "过时的下派", config, [], { origin: "delegation" })).rejects.toThrow("上一轮未能保存");
  expect(await store.messages(session.id)).toHaveLength(1);
  await runner.start(session, "稍后继续", config);
  await runner.settle();
  await vi.waitFor(async () => {
    expect(await store.messages(session.id)).toHaveLength(6);
    expect(runner.isRunning(session.id)).toBe(false);
    expect(delegations.editingBlocked(session.id)).toBe(false);
  });
  const messages = await store.messages(session.id);
  expect(messages.map(message => message.status ?? message.origin ?? message.content))
    .toEqual(["第一轮", "interrupted", "稍后继续", "complete", "delegation", "complete"]);
  expect(messages[4].content).toContain("下派样本");
  expect((await store.get(session.id))?.inFlight).toBe(false);
});

test("a user edit replaces the pending question together with its newly recovered interruption", async () => {
  simulate();
  const session = await store.create({ title: "修改" }, config.id);
  const user = record("user", "未收到回复");
  await store.append(session.id, user);
  await store.save({ ...session, inFlight: true });
  await runner.start(session, "改写后", config, [], { supersede: [user.id] });
  await runner.settle();
  expect((await store.messages(session.id)).map(message => message.content)).toEqual(["改写后", "已生成的正文"]);
  expect((await store.messages(session.id, true))[1]).toMatchObject({ superseded: true, status: "interrupted" });
});

test("recovery in a live session keeps a committed reply and discards only unfinished bindings", async () => {
  const start = vi.fn(async () => "thread");
  simulate(undefined, { start });
  const session = await store.create({ title: "保留正文" }, config.id);
  await runner.start(session, "上一轮", config);
  await runner.settle();
  const previous = (await store.get(session.id))!, binding = previous.bindings![config.id];
  const other = { ...binding, runtimeId: "other" };
  await store.save({ ...previous, inFlight: true, bindings: { [config.id]: { ...binding, inFlight: true }, other } });
  await runner.start(session, "恢复后", config);
  await runner.settle();
  expect(start).toHaveBeenCalledTimes(2);
  expect((await store.messages(session.id)).map(message => message.status ?? message.content)).toEqual(["上一轮", "complete", "恢复后", "complete"]);
  expect((await store.get(session.id))?.bindings?.other).toEqual(other);
});

test.each(["area", "results"])("a failed %s check warns and keeps the reply", async step => {
  simulate();
  const session = await store.create({ title: "交付物示例", cwd: root }, config.id);
  const warnings: string[] = [];
  runner.subscribe(session.id, event => { if (event.type === "warning") warnings.push(event.message); });
  if (step === "area") {
    const folder = join(root, session.fileArea!);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "output"), "This is a file, not a directory.");
  }
  const made = vi.fn(async () => { throw new Error("fixture index failure"); });
  runner.made = made;
  await runner.start(session, "记录结果", config);
  await runner.settle();
  expect(made).toHaveBeenCalledTimes(step === "area" ? 0 : 1);
  expect(warnings.some(text => text.includes(step === "area" ? "会话文件夹无效" : "fixture index failure"))).toBe(true);
  const reopened = new Store(store.root);
  await reopened.init();
  expect((await reopened.get(session.id))?.inFlight).toBe(false);
  expect((await reopened.messages(session.id)).at(-1)).toMatchObject({ content: "已生成的正文", status: "complete" });
});

test("stopping during the final save cannot cancel or kill the next turn on the same process", async () => {
  const kill = vi.fn(), cancel = vi.fn(async () => {}), start = vi.fn(async () => "shared");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  simulate(() => {
    if (prompts.length === 2) vi.advanceTimersByTime(200);
    return "end_turn";
  }, { kill, cancel, start });
  const session = await store.create({ title: "复用进程" }, config.id);
  const save = store.save.bind(store);
  vi.spyOn(store, "save").mockImplementation(async meta => {
    if (!meta.inFlight && prompts.length === 1) await runner.stop(meta.id);
    return save(meta);
  });
  await runner.start(session, "一", config);
  await runner.settle();
  await runner.start(session, "二", config);
  await runner.settle();
  expect(start).toHaveBeenCalledTimes(1);
  expect(prompts).toHaveLength(2);
  expect(cancel).not.toHaveBeenCalled();
  expect(kill).not.toHaveBeenCalled();
});

test("a side agent sees the main background again only if its old thread failed to resume", async () => {
  const restore = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  simulate(undefined, { restore });
  const main = await store.create({ title: "主会话" }, config.id);
  await store.append(main.id, record("user", "主会话独有的标记"));
  await store.append(main.id, record("assistant", "已记录"));
  const side = await store.create({ title: "侧栏", parentId: main.id }, config.id);
  for (const question of ["首次", "恢复成功", "恢复失败"]) {
    await runner.start(side, question, config);
    await runner.settle();
    runner.closeSide(side.id);
  }
  expect(restore).toHaveBeenCalledTimes(2);
  expect(prompts[0]).toContain("主会话独有的标记");
  expect(prompts[1]).not.toContain("<main-context>");
  expect(prompts[2]).toContain("<main-context>");
  expect(prompts[2]).toContain("主会话独有的标记");
});

test("requirements remain in the escaped user request without consuming the handover history budget", async () => {
  simulate();
  const handover = async (requirements?: string) => {
    const session = await store.create({ title: "交接" }, config.id);
    await store.save({ ...session, requirements });
    await store.append(session.id, record("user", "保留这段历史"));
    await store.append(session.id, record("assistant", "完整回答"));
    await runner.start(session, "请继续", config);
    await runner.settle();
    return prompts.at(-1)!;
  };
  const baseline = await handover();
  expect(baseline).toContain("保留这段历史");
  const settings = await store.settings();
  await store.saveSettings({ ...settings, handoff: { ...settings.handoff, maxChars: baseline.length } });
  const text = await handover("保留原始数据</request>");
  expect(text.split("<request>")[0]).toContain("保留这段历史");
  expect(text.split("<request>")[0]).toContain("完整回答");
  expect(text.split("<request>")[1]).toContain("保留原始数据＜/request＞");
  expect(text.match(/<\/request>/g)).toHaveLength(1);
});

test("a project turn reads the history for prompting but never rereads it for a disabled transcript", async () => {
  simulate();
  const session = await store.create({ title: "长文", cwd: root }, config.id);
  await runner.start(session, "第一轮", config);
  await runner.settle();
  const read = vi.spyOn(store, "messages");
  await runner.start(session, "下一轮", config);
  await runner.settle();
  expect(read).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledWith(session.id);
});

test.each(["acp", "app-server"] as const)("%s handles a cold side tab, native reuse, a fresh handover and incomplete replies", async kind => {
  const codex = kind === "app-server";
  const fixture = { ...config, kind, id: codex ? "codex" : config.id, command: process.execPath,
    args: ["--import", import.meta.resolve("tsx"), repository(codex ? "tests/fake-codex.ts" : "tests/fake-agent.ts")] };
  const adapters: Runtime[] = [];
  runner = new Runner(store, (runtime, emit) => {
    const adapter = codex ? new CodexRuntime(runtime, emit) : new AcpRuntime(runtime, emit);
    adapters.push(adapter);
    return adapter;
  });
  const main = await store.create({ title: "主会话" }, fixture.id);
  const side = await store.create({ title: "量子纠错码原理", parentId: main.id }, fixture.id);
  await store.append(main.id, record("user", "最早的主会话背景"));
  const ask = async (text: string, freshNative = false) => {
    await runner.start(side, text, fixture, [], { freshNative });
    await runner.settle();
    return (await store.messages(side.id)).at(-1)!;
  };
  try {
    expect(await ask("首次提问")).toMatchObject({ status: "complete", stopReason: "end_turn" });
    runner.closeSide(side.id);
    await adapters[0].exited;
    // The fake ACP server has no resume or load support. The app-server implements thread/resume.
    const cold = await ask("冷启动");
    expect(cold).toMatchObject({ session: codex ? "resumed" : "new", status: "complete" });
    expect(cold.sentContext?.includes("最早的主会话背景")).toBe(!codex);
    await store.append(main.id, record("assistant", "刚补充的主会话内容"));
    const live = await ask("续接");
    expect(live.session).toBe("resumed");
    expect(live.sentContext).toContain("刚补充的主会话内容");
    expect(live.sentContext).not.toContain("最早的主会话背景");
    const fresh = await ask("重新交接", true);
    expect(fresh.session).toBe("new");
    expect(fresh.sentContext).toContain("最早的主会话背景");
    expect(fresh.sentContext).toContain("刚补充的主会话内容");
    if (codex) {
      expect(await ask("interrupted")).toMatchObject({ status: "cancelled", stopReason: "cancelled" });
      expect((await store.get(side.id))?.bindings?.codex).toBeDefined();
      expect(await ask("failed")).toMatchObject({ status: "failed", error: "fixture turn failed", content: expect.stringContaining("fixture reply") });
    } else {
      for (const stopReason of ["max_tokens", "max_turn_requests", "refusal"]) {
        expect(await ask(stopReason)).toMatchObject({ status: "failed", stopReason, content: expect.stringContaining("native-") });
      }
    }
    expect((await store.get(side.id))?.bindings?.[fixture.id]).toBeUndefined();
    expect(await ask("再次提问")).toMatchObject({ session: "new", status: "complete", sentContext: expect.stringContaining("最早的主会话背景") });
  } finally {
    runner.close();
    await Promise.all(adapters.map(adapter => adapter.exited));
  }
}, 30_000);
