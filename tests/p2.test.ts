import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { buildHandoff } from "../src/server/handoff.js";
import { system } from "../src/system/index.js";
import { CodexRuntime } from "../src/server/codex.js";
import { record } from "../src/server/store.js";
import type { RunEvent } from "../src/server/types.js";
import { repository, remove } from "./here.js";

test("handoff uses complete recent turns, escapes delimiters, and keeps pins within required content", () => {
  const old = record("user", "older message");
  const recent = record("user", "newer message");
  const answer = record("assistant", "assistant answer", { runtimeId: "google", model: "m" });
  const input = {
    role: { id: "r", name: "Research", instructions: "Use SI units." }, cwd: "/tmp/project",
    messages: [old, record("assistant", "old reply"), recent, answer], pinned: [old.id],
    request: "show <history>", budget: { recentTurns: 1, maxChars: 3000, memoryMaxChars: 500 },
    names: { google: "Antigravity" },
  };
  const handoff = buildHandoff(input);
  expect(handoff.text.match(/older message/g)).toHaveLength(1);
  expect(handoff.text).not.toContain("old reply");
  expect(handoff.text).toContain("[助手·Antigravity·m] assistant answer");
  expect(handoff.text).toContain("show ＜history＞");
  const tight = buildHandoff({ ...input, budget: { ...input.budget, maxChars: 5 } });
  expect(tight.overBudget).toBe(true);
  expect(tight.text).toContain("older message");
  expect(tight.text).not.toContain("newer message");
});

test("uses app-server model capabilities, thread IDs, native restore, and reply events", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "rymoux-codex-test-"));
  const events: RunEvent[] = [];
  const config = { id: "codex", label: "Codex", kind: "app-server" as const,
    command: process.execPath, args: ["--import", import.meta.resolve("tsx"), repository("tests/fake-codex.ts")] };
  const runtime = new CodexRuntime(config, (event) => events.push(event));
  const resumed = new CodexRuntime(config, (event) => events.push(event));
  try {
    const id = await runtime.start(cwd);
    expect(id).toBe("thread-fixture");
    expect(runtime.options).toMatchObject([
      { category: "model", currentValue: "fixture-model" },
      { category: "thought_level", currentValue: "medium" },
      { category: "mode", currentValue: "read-only" },
    ]);
    expect(await runtime.prompt(id, { text: "hello", cwd, attachments: [] })).toBe("end_turn");
    expect(events).toContainEqual({ type: "text", text: "fixture reply" });
    if (system.turnReview) expect(events).toContainEqual(expect.objectContaining({ type: "tool", command: "npm test", exitCode: 2 }));
    if (system.separateCommentary) {
      expect(events.filter(e => e.type === "text")).toEqual([{ type: "text", text: "fixture reply" }]);
      expect(events).toContainEqual({ type: "tool", id: "note", title: "progress", status: "completed" });
    } else expect(events).toContainEqual({ type: "text", text: "progress" });
    expect(events.filter(({ type }) => type === "usage").at(-1)).toEqual({ type: "usage", usage: { input: 1700, cached: 1000, output: 110, cacheWrite: 0 } });
    await runtime.setTitle(id, "量子纠错码原理");
    expect(await resumed.restore({ cwd, runtimeId: "codex", nativeSessionId: id, roleHash: "fixture", inFlight: false })).toBe(true);
  } finally {
    runtime.kill();
    resumed.kill();
    await remove(cwd);
  }
});
