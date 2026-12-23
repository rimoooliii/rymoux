import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import type { Runtime } from "../src/server/types.js";

test("titles, searches, retries and edits the latest turn without deleting prior history", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-ux1-"));
  const store = new Store(root);
  const requests: string[] = [];
  const { app, runner } = await createApp({ store, port: 4317, token: "fixture", factory: (_config, emit): Runtime => ({
    alive: true, start: async () => "native", cancel: async () => {}, kill: () => {}, respond: () => {},
    prompt: async (_id, input) => { requests.push(input.text); emit({ type: "text", text: "保留推导细节" }); return "end_turn"; },
  }) });
  try {
    const headers = { host: "127.0.0.1:4317", cookie: "rymoux=fixture", "content-type": "application/json" };
    const call = (path: string, method = "GET", data?: object) => app.request("/api" + path, { method, headers, body: data && JSON.stringify(data) });
    const session = await store.create({}, "google");
    const path = "/sessions/" + session.id;
    expect((await (await call("/sessions")).json())[0].empty).toBe(true);
    expect((await call(path + "/turns", "POST", { text: "**推导** $E$ 与波函数" })).status).toBe(202);
    await runner.settle();
    expect((await store.get(session.id))?.title).toBe("推导 E 与波函数");
    expect((await (await call("/sessions?q=" + encodeURIComponent("保留推导"))).json()).map((item: { id: string }) => item.id)).toEqual([session.id]);
    const first = await store.messages(session.id);
    expect((await call(path + "/revise", "POST", { messageId: first[1].id })).status).toBe(202);
    await runner.settle();
    expect((await store.messages(session.id)).map(({ role }) => role)).toEqual(["user", "assistant"]);
    await call(path, "PATCH", { title: "已锁定" });
    expect((await call(path + "/revise", "POST", { messageId: first[0].id, text: "编辑后的请求" })).status).toBe(202);
    await runner.settle();
    expect((await store.get(session.id))?.title).toBe("已锁定");
    expect((await store.messages(session.id, true)).filter(({ superseded }) => superseded)).toHaveLength(3);
    expect(requests.at(-1)).toContain("编辑后的请求");
    const old = await store.create({ title: "旧会话" }, "google");
    await store.save({ ...old, updatedAt: undefined });
    await store.append(old.id, record("user", "历史", { createdAt: "2025-01-01T00:00:00.000Z" }));
    expect((await store.summaries()).at(-1)?.updatedAt).toBe("2025-01-01T00:00:00.000Z");
  } finally { runner.close(); await rm(root, { recursive: true, force: true }); }
});

test("publishes a concise first-turn title before completion without leaking a split header into the answer", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-title-"));
  const store = new Store(root);
  const prompts: string[] = [];
  const events: string[] = [];
  const { app, runner } = await createApp({ store, port: 4317, token: "fixture", factory: (_, emit) => ({
    alive: true, start: async () => "native", cancel: async () => {}, kill() {}, respond() {},
    async prompt(_, input) {
      prompts.push(input.text);
      if (prompts.length === 1) {
        for (const text of ["\nRYM", "OUX_TITLE", ": 如何推导康普顿", "散射截面\r", "\n完整", "推导"]) emit({ type: "text", text });
      } else emit({ type: "text", text: "后续正文" });
      return "end_turn";
    },
  }) });
  try {
    const session = await store.create({}, "google");
    const headers = { host: "127.0.0.1:4317", cookie: "rymoux=fixture", "content-type": "application/json" };
    const turn = (text: string) => app.request("/api/sessions/" + session.id + "/turns", { method: "POST", headers, body: JSON.stringify({ text }) });
    runner.subscribe(session.id, event => {
      if (event.type === "title") events.push("title/" + event.title);
      if (event.type === "text") events.push(event.text);
    });
    expect((await turn("这个微分截面怎么算？")).status).toBe(202);
    await runner.settle();
    expect(events).toEqual(["title/康普顿散射截面推导", "完整", "推导"]);
    expect((await store.messages(session.id))[1].content).toBe("完整推导");
    expect((await turn("继续")).status).toBe(202);
    await runner.settle();
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain("名词");
    expect(prompts[1]).not.toContain("RYMOUX_TITLE:");
    expect((await store.get(session.id))?.title).toBe("康普顿散射截面推导");
  } finally { runner.close(); await rm(root, { recursive: true, force: true }); }
});

test("DeepSeek names a new chat from system instructions, caps the title and skips manually named chats", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-names-"));
  const store = new Store(root);
  const prompts: { memory?: string; text: string }[] = [];
  const { runner } = await createApp({ store, port: 4317, token: "fixture", factory: (_, emit) => ({
    alive: true, start: async () => "native", cancel: async () => {}, kill() {}, respond() {},
    async prompt(_, input) {
      prompts.push(input);
      emit({ type: "text", text: prompts.length === 1 ? "RYMOUX_TITLE: 康普顿散射的相对论运动学和微分截面计算及其物理意义\n正文" : "正文" });
      return "end_turn";
    },
  }) });
  try {
    const config = (await store.settings()).runtimes.find(r => r.id === "deepseek")!;
    const a = await store.create({}, config.id);
    const b = await store.create({ title: "我的标题" }, config.id);
    for (const session of [a, b]) {
      await runner.start(session, "第一问", config);
      await runner.settle();
    }
    expect(prompts[0].memory).toContain("RYMOUX_TITLE:");
    expect(prompts[0].text).toBe("第一问");
    expect(prompts[1].memory).not.toContain("RYMOUX_TITLE:");
    expect([...(await store.get(a.id))!.title]).toHaveLength(16);
    expect((await store.get(b.id))!.title).toBe("我的标题");
  } finally { runner.close(); await rm(root, { recursive: true, force: true }); }
});
