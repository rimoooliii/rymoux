import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { Runner } from "../src/server/runner.js";
import { defaultSettings, Store } from "../src/server/store.js";
import type { Runtime } from "../src/server/types.js";

const [claude, codex] = defaultSettings.runtimes;

function fixture(root: string) {
  const store = new Store(root);
  const prompts: { runtime: string; text: string }[] = [];
  let starts = 0;
  const releases: (() => void)[] = [];
  const gate = { hold: false };
  const runner = new Runner(store, (config, emit): Runtime => ({
    alive: true, async start() { starts++; return config.id + "-" + starts; }, async cancel() {}, respond() {}, kill() {},
    async prompt(_id, input) {
      prompts.push({ runtime: config.id, text: input.text });
      if (gate.hold) await new Promise<void>((resolve) => { releases.push(resolve); });
      emit({ type: "text", text: "回复 " + prompts.length });
      return "end_turn";
    },
  }));
  return { store, runner, prompts, gate, release: () => { for (const resolve of releases.splice(0)) resolve(); } };
}

test("retrying one agent's turn keeps the other agents' CLI sessions", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-continuity-"));
  const { store, runner, prompts } = fixture(root);
  try {
    await store.init();
    let meta = await store.create({}, claude.id);
    await runner.start(meta, "第一问", claude); await runner.settle();
    meta = (await store.get(meta.id))!;
    await runner.start(meta, "第二问", codex); await runner.settle();
    meta = (await store.get(meta.id))!;
    expect(Object.keys(meta.bindings ?? {}).sort()).toEqual(["claude", "codex"]);
    const messages = await store.messages(meta.id);
    await runner.start(meta, "第二问", codex, [], { supersede: messages.slice(2).map(({ id }) => id) }); await runner.settle();
    meta = (await store.get(meta.id))!;
    // Claude's session never saw the replaced turn, so it continues; Codex had to start over.
    await runner.start(meta, "第三问", claude); await runner.settle();
    const replies = (await store.messages(meta.id)).filter(({ role }) => role === "assistant");
    expect(replies.map(({ session }) => session)).toEqual([undefined, "new", "resumed"]);
    expect(prompts.at(-1)?.text).not.toContain("<handoff");
  } finally { runner.close(); await rm(root, { recursive: true, force: true }); }
});

test("side tabs run at the same time, each with its own agent process", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-side-"));
  const { store, runner, gate, release, prompts } = fixture(root);
  try {
    await store.init();
    const parent = await store.create({}, claude.id);
    const first = await store.create({ parentId: parent.id }, codex.id);
    const second = await store.create({ parentId: parent.id }, codex.id);
    gate.hold = true;
    await runner.start(first, "左边", codex);
    await runner.start(second, "右边", codex);
    await expect(runner.start(first, "再来", codex)).rejects.toThrow("已有一轮对话正在运行");
    expect(runner.isBusy("side")).toBe(true);
    expect(runner.isBusy("main")).toBe(false);
    gate.hold = false;
    while (prompts.length < 2) await new Promise((resolve) => setTimeout(resolve, 5));
    release();
    await runner.settle();
  } finally { runner.close(); await rm(root, { recursive: true, force: true }); }
});
