// AGENT1 (0.5.39): what sets the agents apart is in src/server/agents/, a file for each. The rest of the code asks for a trait, never for a name;
// an agent it knows nothing about works by the common rules.
import { mkdtemp, rm } from "node:fs/promises";
import { readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { agentColour, agentLabel, agents } from "../src/server/agents/index.js";
import { createApp } from "../src/server/index.js";
import { Store } from "../src/server/store.js";
import type { Runtime } from "../src/server/types.js";

const list = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? entry.name === "codex-types" ? [] : list(join(folder, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(folder, entry.name)] : []);

test("no other file decides by an agent's name", () => {
  const names = new RegExp(`["'](?:${Object.keys(agents).join("|")})["']`);
  // The two defaults a user can change: the first agent of a new conversation, and who does delegated work.
  const defaults = [/activeRuntimeId: "google"/, /runtimeId: "(?:claude|dsh)", (?:web|model)/];
  const found = [...list("src/server"), ...list("src/web")].filter((file) => !file.includes("server/agents/"))
    .flatMap((file) => readFileSync(file, "utf8").split("\n").filter((line) => names.test(line) && !defaults.some((known) => known.test(line))).map((line) => file + ": " + line.trim()));
  expect(found).toEqual([]);
});

test("names and colours, also of one no longer offered; one that is unknown works by the common rules", async () => {
  expect(Object.keys(agents)).toEqual(["claude", "codex", "google", "dsh"]);
  expect([agentLabel([], "deepseek"), agentLabel([{ id: "x", label: "新的" }], "x"), agentLabel([], "y")]).toEqual(["DeepSeek", "新的", "y"]);
  expect(new Set([agentColour("codex"), agentColour("deepseek"), agentColour("unknown")]).size).toBe(3);
  const root = await mkdtemp(join(tmpdir(), "rymoux-agent1-"));
  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const store = new Store(root);
  await store.init();
  const settings = await store.settings(), added = { id: "newcomer", label: "新 agent", kind: "acp" as const, command: "newcomer", readOnlyMode: "plan" };
  await store.saveSettings({ ...settings, runtimes: [...settings.runtimes, added] });
  let told = "";
  const { app, runner } = await createApp({ store, port: 4317, token: "t", factory: (_config, emit): Runtime => ({ alive: true, async start() { return "n"; }, async cancel() {}, respond() {}, kill() {}, async prompt(_id, input) { told = input.text; emit({ type: "text", text: "好" }); return "end_turn"; } }) });
  onTestFinished(() => runner.close());
  const meta = await store.create({}, "newcomer");
  await runner.start(meta, "你好", added); await runner.settle();
  expect((await store.messages(meta.id)).at(-1)).toMatchObject({ content: "好", runtimeId: "newcomer", status: "complete" });
  expect(told).toContain("你好");
  const status = await (await app.request("/api/status", { headers: { host: "127.0.0.1:4317", cookie: "rymoux=t" } })).json() as { runtimes: { id: string }[] };
  expect(status.runtimes.map(({ id }) => id)).toEqual(["claude", "codex", "google", "dsh", "newcomer"]);
});
