import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import type { Status } from "../src/web/api.js";

test("an existing data folder: the direct DeepSeek chat goes, the Harness is there once, its conversations go on with the agent in use", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-upgrade-"));
  const store = new Store(root);
  try {
    await store.init();
    const settings = await store.settings() as any;
    settings.activeRuntimeId = "deepseek";
    settings.handoff.memoryMaxChars = 15000;
    settings.runtimes = [...settings.runtimes.filter((r: { id: string }) => r.id !== "dsh"), { id: "deepseek", label: "DeepSeek", kind: "openai-chat", baseUrl: "https://api.deepseek.com", apiKeyEnv: "DEEPSEEK_API_KEY" }];
    await store.saveSettings(settings);
    const old = await store.create({ title: "以前直接问 DeepSeek 的" }, "deepseek"), other = await store.create({}, "codex");
    await store.append(old.id, record("user", "问")); await store.append(old.id, record("assistant", "答", { runtimeId: "deepseek", model: "deepseek-flash" }));
    await store.init();
    await store.init();
    const upgraded = await store.settings();
    expect(upgraded.runtimes.map(({ id }) => id)).toEqual(["claude", "codex", "google", "dsh"]);
    expect([upgraded.activeRuntimeId, upgraded.handoff]).toEqual(["google", { recentTurns: 3, maxChars: 30_000 }]);
    expect(upgraded.runtimes.at(-1)).toMatchObject({ kind: "acp", args: ["--profile", "acp"], readOnlyMode: "read-only" });
    // What was said stays as it was; who said it, too.
    expect([(await store.get(old.id))!.runtimeId, (await store.get(other.id))!.runtimeId]).toEqual(["google", "codex"]);
    expect((await store.messages(old.id)).map(({ content, runtimeId }) => [content, runtimeId])).toEqual([["问", undefined], ["答", "deepseek"]]);
    await store.saveSettings({ ...upgraded, runtimes: upgraded.runtimes.map((item) => item.id === "dsh" ? { ...item, command: "/custom/dsh" } : item) });
    await store.init();
    expect((await store.settings()).runtimes.find(({ id }) => id === "dsh")?.command).toBe("/custom/dsh");
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test("loads ACP options on demand, asks on main, rejects side writes before figure approval and respects per-session choices", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-harness-"));
  const store = new Store(join(root, "data"));
  await store.init();
  const settings = await store.settings();
  const config = settings.runtimes.find(r => r.id === "dsh")!;
  config.command = process.execPath;
  config.args = ["--import", import.meta.resolve("tsx"), new URL("./dsh-agent.ts", import.meta.url).pathname];
  await store.saveSettings(settings);
  const { app, runner } = await createApp({ store, port: 4317, token: "fixture" });
  const headers = { host: "127.0.0.1:4317", cookie: "rymoux=fixture", "content-type": "application/json" };
  const status = async (path = "") => {
    const result: Status = await (await app.request("/api/status" + path, { headers })).json();
    return result.runtimes.find(r => r.id === "dsh")!;
  };
  try {
    expect((await status()).options.map(o => o.category)).toEqual(["mode"]);
    const first = await status("?probe=dsh");
    expect(first.options.map(o => o.category)).toEqual(["model", "thought_level", "mode"]);
    expect(await status()).toEqual(first);
    const cwd = join(root, "project"), output = join(cwd, "figures", "output.txt");
    await mkdir(join(cwd, "figures"), { recursive: true });
    const text = randomBytes(8).toString("hex");
    await writeFile(join(cwd, "input.txt"), text);
    const create = async (parentId?: string) => {
      const response = await app.request("/api/sessions", { method: "POST", headers, body: JSON.stringify({
        runtimeId: "dsh", cwd, parentId, choices: { model: "other", reasoning_effort: "high" },
      }) });
      expect(response.status).toBe(201);
      return (await response.json()).id as string;
    };
    const main = await create(), side = await create(main);
    const send = async (id: string) => runner.start((await store.get(id))!, "copy", config);
    const answer = async (id: string, kind: string, value: string) => {
      await vi.waitFor(() => expect(runner.snapshot(id)?.permissions[0]?.kind).toBe(kind));
      expect(runner.respond(id, runner.snapshot(id)!.permissions[0].requestId, value)).toBe(true);
    };
    await send(main);
    await vi.waitFor(() => expect(runner.snapshot(main)?.permissions[0]?.kind).toBe("edit"));
    await send(side);
    await vi.waitFor(() => expect(runner.isRunning(side)).toBe(false));
    expect((await store.messages(side)).at(-1)?.content).toBe("本轮只读|" + text + "|other|high|no|no|no");
    await expect(readFile(output)).rejects.toMatchObject({ code: "ENOENT" });
    await answer(main, "edit", "yes");
    await answer(main, "execute", "no");
    await answer(main, "other", "no");
    await runner.settle();
    expect(await readFile(output, "utf8")).toBe(text);
    expect((await store.messages(main)).at(-1)?.content).toBe("本轮按需确认|" + text + "|other|high|yes|no|no");
    const change = await app.request("/api/sessions/" + side, { method: "PATCH", headers,
      body: JSON.stringify({ option: { id: "rymoux_mode", value: "ask" } }) });
    expect(change.status).toBe(200);
    await send(side);
    // UX14: a writable side session and the main session share the folder at once.
    await send(main);
    for (const kind of ["edit", "execute", "other"]) await answer(side, kind, "no");
    for (const kind of ["edit", "execute", "other"]) await answer(main, kind, "no");
    await runner.settle();
    expect((await store.messages(side)).at(-1)?.content).toContain("本轮按需确认");
  } finally { runner.close(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
