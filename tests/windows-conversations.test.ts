import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { Store } from "../src/server/store.js";
import { createApp } from "../src/server/index.js";
import { system } from "../src/system/index.js";
import { remove } from "./here.js";
import { sendAfterTurn, isQueued, unqueue } from "../src/web/queued.js";
import { pageSystem, windowsPage } from "../src/system/page.js";
import { keepPlace, forgetPlace, rememberSideDraft, writePlaces } from "../src/web/places.js";

test("requirements are user context on a resumed turn and can be revoked; command results retain edit order", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-conversations-"));
  const store = new Store(join(root, "data"));
  await store.init();
  const prompts: string[] = [];
  const original = system.turnReview;
  system.turnReview = true;
  const { app, runner } = await createApp({ store, port: 4488, token: "fixture", factory: (_config, emit) => ({
    alive: true, async start() { return "fixture"; }, async cancel() {}, respond() {}, kill() {},
    async prompt(_id, input) {
      prompts.push(input.text);
      emit({ type: "tool", id: "one", command: "node check.js", status: "completed", exitCode: 0 });
      emit({ type: "tool", id: "edit", kind: "edit", status: "completed" });
      emit({ type: "tool", id: "two", command: "node check.js", status: "failed", exitCode: 1 });
      emit({ type: "text", text: "示例回复" });
      return "end_turn";
    },
  }) });
  const call = (path: string, body: object, method = "PATCH") => app.request("/api/sessions/" + path, { method,
    headers: { host: "127.0.0.1:4488", cookie: "rymoux=fixture", "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const main = await store.create({ title: "计算误差" }, "codex");
    const side = await store.create({ parentId: main.id }, "codex");
    expect((await call(side.id, { requirements: "侧栏" })).status).toBe(400);
    expect((await call(main.id, { requirements: "1".repeat(2001) })).status).toBe(400);
    const send = async () => {
      expect((await call(main.id + "/turns", { text: "继续" }, "POST")).status).toBe(202);
      await vi.waitFor(() => expect(runner.isRunning(main.id)).toBe(false));
    };
    expect((await call(main.id, { requirements: "保留原始数据" })).status).toBe(200);
    await send();
    await send();
    expect(prompts[0]).toContain("保留原始数据");
    expect(prompts[1]).toContain("保留原始数据");
    const reply = (await store.messages(main.id)).at(-1)!;
    expect(reply.turnStartedAt).toBeGreaterThan(0);
    expect(reply.tools?.find(t => t.id === "one")).toMatchObject({ exitCode: 0, beforeEdit: true });
    expect(reply.tools?.find(t => t.id === "two")).toMatchObject({ exitCode: 1, status: "failed" });
    expect((await call(main.id, { requirements: "" })).status).toBe(200);
    await send();
    expect(prompts[2]).toContain("用户已清空");
    expect(prompts[2]).not.toContain("保留原始数据");
  } finally {
    runner.close();
    await runner.settle();
    system.turnReview = original;
    await remove(root);
  }
});

test("a follow-up goes out once, only after the matching completed turn", async () => {
  let event!: (msg: { data: string }) => void;
  vi.stubGlobal("EventSource", class { set onmessage(cb: typeof event) { event = cb; } });
  vi.stubGlobal("fetch", async () => Response.json({ inflight: { startedAt: 5 } }));
  const send = vi.fn(async () => {});
  const end = (status: string, startedAt = 5) => event({ data: JSON.stringify({ sessionId: "a", event: { type: "turn_ended", ended: { startedAt, status } } }) });
  try {
    sendAfterTurn("a", 5, send);
    end("complete", 4);
    expect(isQueued("a")).toBe(true);
    end("failed");
    sendAfterTurn("a", 5, send);
    end("cancelled");
    sendAfterTurn("a", 5, send);
    unqueue("a");
    end("complete");
    expect(send).not.toHaveBeenCalled();
    sendAfterTurn("a", 5, send);
    end("complete");
    end("complete");
    expect(send).toHaveBeenCalledTimes(1);
    expect(isQueued("a")).toBe(false);
  } finally { unqueue("a"); vi.unstubAllGlobals(); }
});

test("reading position, tabs and unsent side drafts are specific to their parent", () => {
  const data = new Map<string, string>();
  const original = pageSystem.command;
  pageSystem.command = windowsPage.command;
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k), setItem: (k: string, v: string) => data.set(k,v), removeItem: (k: string) => data.delete(k) });
  try {
    keepPlace("main-a", { reading: { id: "mid", offset: -14 } });
    keepPlace("main-a", { side: { tabs: [{ key: 3 }], active: 3, open: false } });
    keepPlace("main-b", { code: { files: ["笔记.md"], open: true } });
    writePlaces();
    expect(JSON.parse(data.get("rymoux.place.main-a")!).reading.offset).toBe(-14);
    expect(rememberSideDraft("side:main-a:3")).toBe(true);
    expect(rememberSideDraft("side:main-b:3")).toBeFalsy();
    forgetPlace("main-a");
    expect(data.size).toBe(1);
  } finally { forgetPlace("main-b"); pageSystem.command = original; vi.unstubAllGlobals(); }
});
