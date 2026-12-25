// UX22 (0.5.31): what an agent says while it works is kept apart from its answer, and Gemini's own rules of writing.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createApp } from "../src/server/index.js";
import { Store } from "../src/server/store.js";
import type { RunEvent, Runtime } from "../src/server/types.js";

let root: string, store: Store, context: Awaited<ReturnType<typeof createApp>>, says: (emit: (event: RunEvent) => void) => void;
const prompts: { runtime: string; text: string }[] = [];
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "rymoux-ux22-"));
  store = new Store(join(root, "data"));
  await store.init();
  const settings = await store.settings();
  settings.configCache = { google: [{ id: "model", category: "model", name: "模型", type: "select", currentValue: "gemini-fixture", options: [] }] };
  await store.saveSettings(settings);
  prompts.length = 0;
  says = (emit) => emit({ type: "text", text: "好" });
  context = await createApp({ store, port: 4317, token: "t", factory: (config, emit): Runtime => ({
    alive: true, async start() { return config.id; }, async cancel() {}, respond() {}, kill() {},
    async prompt(_id, input) { prompts.push({ runtime: config.id, text: input.text }); says(emit); return "end_turn"; },
  }) });
});
afterEach(async () => { context.runner.close(); await context.runner.settle(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

async function ask(runtimeId: string, choices: Record<string, string> = {}) {
  const meta = await store.create({}, runtimeId);
  await store.save({ ...meta, configChoices: { [runtimeId]: choices } });
  const reply = await context.app.request(`/api/sessions/${meta.id}/turns`, { method: "POST", headers: { host: "127.0.0.1:4317", cookie: "rymoux=t", "content-type": "application/json" }, body: JSON.stringify({ text: "什么是特征标" }) });
  expect(reply.status).toBe(202);
  await expect.poll(async () => (await store.messages(meta.id)).length).toBe(2);
  return meta.id;
}

test("remarks are stored with their place among the tools, not in the answer; a title in one is the conversation's", async () => {
  says = (emit) => {
    emit({ type: "remark", text: "RYMOUX_TITLE: 特征标定义\n我先核对文件。" });
    emit({ type: "tool", id: "a", title: "ls", status: "completed" });
    emit({ type: "remark", text: "文件都在。" });
    emit({ type: "text", text: "特征标是表示矩阵的迹。" });
  };
  const id = await ask("codex"), reply = (await store.messages(id))[1];
  expect(reply.content).toBe("特征标是表示矩阵的迹。");
  expect(reply.remarks).toEqual([{ text: "我先核对文件。", at: 0 }, { text: "文件都在。", at: 1 }]);
  await expect.poll(async () => (await store.get(id))?.title).toBe("特征标定义");
});

test("only the Gemini models in Antigravity get the rules against flattery and invented terms", async () => {
  await ask("google");
  await ask("google", { model: "claude-fixture" });
  await ask("codex");
  expect(prompts.map(({ runtime, text }) => [runtime, text.includes("不讨好。") && text.includes("不自造术语")])).toEqual([["google", true], ["google", false], ["codex", false]]);
});
