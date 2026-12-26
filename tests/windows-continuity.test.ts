import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { readHistory } from "../src/server/historyTools.js";
import { createApp } from "../src/server/index.js";
import { listSpecs, readSpecTool, saveSpecTool } from "../src/server/specs.js";
import { record, Store } from "../src/server/store.js";
import { system } from "../src/system/index.js";
import { windows } from "../src/system/windows.js";
import { conversationTabs } from "../src/web/places.js";
import { remove } from "./here.js";

const original = { turnReview: system.turnReview, projectCommand: system.projectCommand };
let root: string, cwd: string, store: Store, service: Awaited<ReturnType<typeof createApp>>;
let prompts: string[];
const headers = { host: "127.0.0.1:4317", cookie: "rymoux=fixture", "content-type": "application/json" };
const request = (path: string, method: string, body?: object) => service.app.request("/api/" + path, { headers, method, body: JSON.stringify(body) });
beforeEach(async () => {
  system.turnReview = true;
  system.projectCommand = windows.projectCommand;
  root = await realpath(await mkdtemp(join(tmpdir(), "rymoux-continuity-")));
  vi.stubEnv("CODEX_HOME", join(root, "catalog"));
  cwd = join(root, "控制组");
  await mkdir(cwd);
  store = new Store(join(root, "data"));
  prompts = [];
  service = await createApp({ store, port: 4317, token: "fixture", factory: (_config, emit) => ({
    alive: true, async start() { return "test"; }, async cancel() {}, respond() {}, kill() {},
    async prompt(_session, input) {
      prompts.push(input.text);
      emit({ type: "text", text: "样本已复核。" });
      return "end_turn";
    },
  }) });
});
afterEach(async () => {
  service.runner.close();
  await service.runner.settle();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  Object.assign(system, original);
  await remove(root);
});

test("a continuation starts inside the requested message, with a fresh offset for the next one", async () => {
  const { id } = await store.create({}, "codex");
  const first = record("assistant", "甲".repeat(11_999) + "乙".repeat(8_014));
  const second = record("assistant", "丙".repeat(8_000) + "终");
  for (const line of [record("user", "问"), first, second]) await store.append(id, line);
  const read = (input: object) => readHistory(store, id, input);
  const a = (await read({ message_id: first.id })).messages;
  expect(a.at(-1)?.truncated).toContain("start=11999");
  const b = (await read({ message_id: first.id, start: 11_999 })).messages;
  expect(b[0].message_id).toBe(first.id);
  expect(a[1].text + b[0].text).toBe(first.content);
  expect(b[1].truncated).toContain("start=3986");
  const c = (await read({ message_id: second.id, start: 3_986 })).messages;
  expect(b[1].text + c[0].text).toBe(second.content);
  expect((await read({ from_seq: 4 })).messages).toEqual([]);
});

test("a long guideline can be read and edited without dropping its end", async () => {
  const name = "排版", text = "甲".repeat(39_996) + "保留结尾";
  await saveSpecTool(store, { name, text });
  const before = await readSpecTool(store, { name });
  expect(before.text).toBe(text);
  await saveSpecTool(store, { name, text: before.text.replace("甲", "乙"), update: true });
  expect((await readSpecTool(store, { name })).text).toBe(text.replace("甲", "乙"));
  expect((await listSpecs(store))[0].previous?.text).toBe(text);
});

test("a hand edit without Git is sent as a reread instruction and the next turn still starts", async () => {
  const { id } = await store.create({ cwd, title: "测量" }, "codex");
  await store.append(id, record("user", "第一轮"));
  await store.append(id, record("assistant", "已记录。", { status: "complete" }));
  await writeFile(join(cwd, "notes.txt"), "initial");
  const base = "sessions/" + id;
  const file = await (await request(base + "/code?path=notes.txt", "GET")).json() as { hash: string };
  expect((await request(base + "/code", "PUT", { path: "notes.txt", hash: file.hash, text: "edited", cwd })).status).toBe(200);
  vi.stubEnv("PATH", cwd);
  expect((await request(base + "/turns", "POST", { text: "继续" })).status).toBe(202);
  await service.runner.finished(id);
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain("notes.txt");
  expect(prompts[0]).toContain("请重新读取");
  expect((await store.messages(id)).at(-1)?.status).toBe("complete");
});

test("concurrent approvals, preferences and model cache survive reopening and a single revocation", async () => {
  const tools = ["read-example", "list-example", "count-example"].map(tool => ({ server: "example", tool }));
  const { delegations } = service;
  const [preference, formatting] = await Promise.all([
    request("settings", "PATCH", { inkColors: false }), request("settings", "PATCH", { layeredReplies: false }),
    ...tools.map(tool => delegations.remember(cwd, "*", tool)),
    store.updateSettings(settings => { settings.configCache.sample = [{ id: "a", name: "A", type: "boolean", currentValue: true }]; }),
  ]);
  expect([preference.status, formatting.status]).toEqual([200, 200]);
  const reopen = () => new Store(store.root).settings();
  const saved = await reopen();
  expect(saved).toMatchObject({ inkColors: false, layeredReplies: false, configCache: { sample: [{ id: "a" }] } });
  expect(saved.mcpApprovals?.map(item => item.tool)).toEqual(tools.map(item => item.tool));
  for (const tool of tools) expect(delegations.remembered(cwd, "*", tool)).toBe(true);
  const fourth = { server: "example", tool: "next" };
  const [, revoke] = await Promise.all([
    delegations.remember(cwd, "*", fourth), request("settings", "PATCH", { revoke: saved.mcpApprovals![1] }),
  ]);
  expect(revoke.status).toBe(200);
  expect((await reopen()).mcpApprovals?.map(item => item.tool)).toEqual([tools[0].tool, tools[2].tool, fourth.tool]);
  expect(delegations.remembered(cwd, "*", tools[1])).toBe(false);
  expect(delegations.remembered(cwd, "*", fourth)).toBe(true);
});

test("without project commands, saving delegation tiers still reloads grants from disk", async () => {
  system.projectCommand = null;
  const grant = { server: "example", tool: "read-example" };
  const { delegations } = service;
  vi.spyOn(store, "saveSettings").mockRejectedValueOnce(new Error("write failed"));
  await expect(delegations.remember(cwd, "codex", grant)).rejects.toThrow("write failed");
  expect(delegations.remembered(cwd, "codex", grant)).toBe(true);
  const { delegation } = await store.settings();
  expect((await request("settings", "PATCH", { delegation })).status).toBe(200);
  expect(delegations.remembered(cwd, "codex", grant)).toBe(false);
});

test("a failed grant does not remain active and does not poison the next write", async () => {
  const grant = { server: "test", tool: "sample" };
  const { delegations } = service;
  let reject!: (reason: Error) => void;
  const pending = new Promise<void>((_, fail) => { reject = fail; });
  const write = vi.spyOn(store, "saveSettings").mockImplementationOnce(() => pending);
  const saving = delegations.remember(cwd, "*", grant);
  await vi.waitFor(() => expect(write).toHaveBeenCalled());
  expect(delegations.remembered(cwd, "*", grant)).toBe(false);
  reject(new Error("read-only sample"));
  await expect(saving).rejects.toThrow("read-only sample");
  expect(delegations.remembered(cwd, "*", grant)).toBe(false);
  await delegations.remember(cwd, "*", grant);
  expect((await store.settings()).mcpApprovals).toMatchObject([grant]);
});

test("switching folders removes file and diff tabs while keeping side drafts and reading tabs", () => {
  const tabs = [{ key: 1, code: true }, { key: 2 }, { key: 3, changes: {} }, { key: 4, id: "side" }];
  const remaining = [tabs[1], tabs[3]];
  expect(conversationTabs({ tabs, active: 4, open: true })).toEqual({ tabs: remaining, active: 4, open: true });
  expect(conversationTabs({ tabs, active: 3, open: false })).toEqual({ tabs: remaining, active: 2, open: false });
  expect(conversationTabs({ tabs: [tabs[0]], active: 1 })).toBeUndefined();
});
