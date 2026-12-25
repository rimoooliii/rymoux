import { system } from "../src/system/index.js";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { sinceLast } from "../src/server/handoff.js";
import { createApp } from "../src/server/index.js";
import { Conflict, Runner } from "../src/server/runner.js";
import { defaultSettings, record, Store } from "../src/server/store.js";
import type { Runtime, RuntimeFactory } from "../src/server/types.js";
import { remove } from "./here.js";

const claude = defaultSettings.runtimes[0];
const codex = defaultSettings.runtimes[1];

test("preserves runtime bindings and sends only the unseen turns on return", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-m6-"));
  const store = new Store(join(root, "data"));
  let count = 0;
  const runs: { runtime: string; native: string; prompt: string }[] = [];
  const factory: RuntimeFactory = (config, emit) => ({
    alive: true, start: async () => `${config.id}-${++count}`, restore: async () => true, cancel: async () => {}, kill: () => {}, respond: () => {},
    prompt: async (id, input) => {
      runs.push({ runtime: config.id, native: id, prompt: input.text });
      emit({ type: "text", text: `answer from ${config.id}` });
      return "end_turn";
    },
  });
  let runner = new Runner(store, factory);
  try {
    await store.init();
    const session = await store.create({ cwd: root }, claude.id);
    const send = async (text: string, config = claude, freshNative = false) => {
      await runner.start(session, text, config, [], { freshNative });
      await runner.settle();
    };
    await send("first question");
    await send("codex-only question", codex);
    runner.close();
    runner = new Runner(store, factory);
    await send("return to Claude");
    expect(runs[1].prompt).toContain("会话目标：first question");
    expect(runs[1].prompt).toContain(`<recent>`);
    expect(runs[2].native).toBe(runs[0].native);
    expect(runs[2].prompt).toContain("<since-last>");
    expect(runs[2].prompt).toContain("codex-only question");
    // The third turn asks for a new name and quotes the current one (here the first question): look at what follows it.
    expect(runs[2].prompt.slice(runs[2].prompt.indexOf("<since-last>"))).not.toContain("first question");
    expect(runs[2].prompt).not.toContain("<handoff>");
    expect((await store.get(session.id))?.bindings?.codex.nativeSessionId).toBe(runs[1].native);
    await send("start anew", claude, true);
    expect(runs[3].native).not.toBe(runs[0].native);
    expect(runs[3].prompt).toContain("<handoff>");
    const transcript = join(root, ".rymoux", "conversations", session.id + ".md");
    if (system.sessionFolders) await expect(readFile(transcript)).rejects.toMatchObject({ code: "ENOENT" });
    else {
      const file = await readFile(transcript, "utf8");
      expect(file).toContain("## [助手 · Claude Code]");
      expect(file).toContain("codex-only question");
      expect(await readFile(join(root, ".rymoux", ".gitignore"), "utf8")).toBe("*\n");
    }
    const all = await store.messages(session.id);
    expect(all.map(({ seq }) => seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(sinceLast(all, 0, 4, {}, ".rymoux/conversations/main.md")).not.toContain("first question");
    expect(sinceLast(all, 0, 4, {}, ".rymoux/conversations/main.md")).toContain("更早的内容见完整对话记录文件");
  } finally { runner.close(); await remove(root); }
});

test("migrates legacy sequences and groups sessions by work directory without editing their records", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-m6-migrate-"));
  const store = new Store(join(root, "data"));
  try {
    const { app } = await createApp({ store, port: 4317, token: "fixture" });
    const cwd = join(root, "Physics");
    await mkdir(cwd);
    const main = await store.create({ cwd }, claude.id);
    await store.save({ ...main, binding: { cwd, runtimeId: claude.id, nativeSessionId: "legacy", roleHash: "hash", inFlight: false } });
    const history = [record("user", "old question"), record("assistant", "old answer")];
    await writeFile(join(store.sessionDir(main.id), "messages.jsonl"), history.map((item) => JSON.stringify(item)).join("\n") + "\n");
    expect((await store.get(main.id))?.bindings?.claude).toMatchObject({ nativeSessionId: "legacy", lastSyncedSeq: 2 });
    expect((await store.messages(main.id))[1].seq).toBe(2);
    const headers = { host: "127.0.0.1:4317", cookie: "rymoux=fixture", "content-type": "application/json" };
    expect((await app.request("/api/projects", { method: "PUT", headers, body: JSON.stringify({ path: cwd, name: "物理项目", collapsed: true }) })).status).toBe(200);
    const summary = (await store.summaries())[0];
    expect((await store.projects())[summary.projectPath!]).toMatchObject({ name: "物理项目", collapsed: true });
    expect(await readFile(join(store.sessionDir(main.id), "meta.json"), "utf8")).not.toContain("projectPath");
    const side = await store.create({ parentId: main.id, cwd }, codex.id);
    expect((await store.summaries()).map(({ id }) => id)).toEqual([main.id]);
    expect((await store.summaries("", main.id)).map(({ id }) => id)).toEqual([side.id]);
    expect((await store.settings()).handoff.recentTurns).toBe(3);
  } finally { await remove(root); }
});

test("separates main and side locks, shows side permissions and closes only the side runtime", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-m6-locks-"));
  const store = new Store(join(root, "data"));
  const prompts: { text: string; mode: unknown; finish: () => void }[] = [];
  const killed: Runtime[] = [];
  const factory: RuntimeFactory = (_config, emit) => {
    let finish: (() => void) | undefined;
    const runtime: Runtime = {
      alive: true, start: async () => "native", cancel: async () => { finish?.(); }, respond: () => {},
      kill: () => { killed.push(runtime); runtime.alive = false; finish?.(); },
      options: [{ id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "workspace-write", options: [
        { name: "read-only", value: "read-only" }, { name: "workspace-write", value: "workspace-write" },
      ] }],
      setOption: async (_id, _key, value) => { runtime.options![0].currentValue = value; return runtime.options!; },
      prompt: async (_id, input) => {
        await new Promise<void>((done) => {
          finish = done;
          prompts.push({ text: input.text, mode: runtime.options![0].currentValue, finish: done });
          emit({ type: "permission", permission: { requestId: "write", title: "try a write", options: [] } });
        });
        return "end_turn";
      },
    };
    return runtime;
  };
  const runner = new Runner(store, factory);
  try {
    await store.init();
    const main = await store.create({}, codex.id);
    const side = await store.create({ parentId: main.id }, codex.id);
    await runner.start(main, "Main continues writing", codex);
    await runner.start(side, "Review only", codex);
    await vi.waitFor(() => expect(prompts).toHaveLength(2));
    expect(runner.isBusy("main") && runner.isBusy("side")).toBe(true);
    expect(prompts.find(({ text }) => text.includes("Review only"))?.mode).toBe("read-only");
    expect(prompts.find(({ mode }) => mode === "read-only")?.text).toContain("<main-context>");
    expect(runner.snapshot(side.id)?.permissions).toHaveLength(1);
    expect(runner.snapshot(main.id)?.permissions).toHaveLength(1);
    await expect(runner.start(side, "duplicate", codex)).rejects.toBeInstanceOf(Conflict);
    runner.closeSide(side.id);
    await vi.waitFor(() => expect(runner.isBusy("side")).toBe(false));
    expect(killed).toHaveLength(1);
    expect(runner.isBusy("main")).toBe(true);
    prompts.find(({ mode }) => mode === "workspace-write")!.finish();
    await runner.settle();
  } finally { runner.close(); await remove(root); }
});
