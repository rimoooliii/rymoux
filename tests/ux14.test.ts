// UX14: conversations in one folder run at once, kept apart by file: a file another running conversation changed in
// this turn is not changed here (refused when the agent asks first).
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Runner } from "../src/server/runner.js";
import { defaultSettings, Store } from "../src/server/store.js";
import type { RunEvent, Runtime } from "../src/server/types.js";
import { remove } from "./here.js";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "rymoux-ux14-")); });
afterEach(async () => { await remove(root); });

test("a file the other conversation changed this turn is refused here; other files are fine", async () => {
  const store = new Store(join(root, "data"));
  await store.init();
  const answers: Record<string, string | null> = {};
  const gates: Record<string, () => void> = {};
  const runner = new Runner(store, (config, emit): Runtime => ({
    alive: true, async start() { return config.id + "-" + Math.random(); }, async cancel() {}, kill() {},
    respond(requestId, optionId) { answers[requestId] = optionId; },
    async prompt(_id, input) {
      const send = (event: RunEvent) => emit(event);
      if (input.text.includes("先改 a.ts")) {
        send({ type: "tool", id: "e1", title: "edit a.ts", kind: "edit", status: "completed", paths: [join(root, "a.ts")] });
        await new Promise<void>((resolve) => { gates.first = resolve; });
      } else {
        const options = [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Deny", kind: "reject_once" }];
        send({ type: "permission", permission: { requestId: "same", title: "edit a.ts", kind: "edit", paths: [join(root, "a.ts")], options } });
        send({ type: "permission", permission: { requestId: "other", title: "edit b.ts", kind: "edit", paths: [join(root, "b.ts")], options } });
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      send({ type: "text", text: "好" });
      return "end_turn";
    },
  }));
  const [claude] = defaultSettings.runtimes;
  const a = await store.create({ cwd: root, title: "甲" }, claude.id);
  const b = await store.create({ cwd: root, title: "乙" }, claude.id);
  await runner.start(a, "先改 a.ts", claude);
  await vi.waitFor(() => expect(gates.first).toBeDefined());
  await runner.start(b, "再改 a.ts 和 b.ts", claude);
  await vi.waitFor(() => expect(runner.snapshot(b.id)?.permissions.map(({ requestId }) => requestId)).toEqual(["other"]));
  expect(answers.same).toBe("no");
  await runner.stop(b.id);
  gates.first();
  await runner.settle();
  runner.close();
});
