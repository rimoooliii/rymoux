import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { AcpRuntime } from "../src/server/acp.js";
import { Runner } from "../src/server/runner.js";
import { Store } from "../src/server/store.js";
import type { RuntimeConfig } from "../src/server/types.js";
import { remove, repository, waitForAgent } from "./here.js";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "rymoux-leave-")); });
afterEach(() => remove(root));

test("the agents that wait in a folder leave it, others stay, and the conversation goes on afterwards", async () => {
  const store = new Store(join(root, "data"));
  await store.init();
  const config: RuntimeConfig = { id: "google", label: "Fake", kind: "acp", command: process.execPath, args: ["--import", import.meta.resolve("tsx"), repository("tests/fake-agent.ts")] };
  const made: AcpRuntime[] = [];
  const alive = (folder: string) => made.filter((one) => one.folder === folder).at(-1)?.alive;
  const runner = new Runner(store, (runtime, emit) => { const one = new AcpRuntime(runtime, emit); made.push(one); return one; });
  const [here, beside] = [join(root, "book"), join(root, "bookshelf")];
  await mkdir(here); await mkdir(beside);
  const [first, second] = [await store.create({ cwd: here }, "google"), await store.create({ cwd: beside }, "google")];
  await runner.start(first, "cancel", config);
  await runner.start(second, "normal", config);
  await waitForAgent(runner, first.id, "text");
  await runner.finished(second.id);
  expect((await store.messages(second.id)).at(-1)?.status).toBe("complete");
  // A turn that runs is never cut short.
  await runner.leave(root);
  expect([alive(here), alive(beside)]).toEqual([true, false]);
  await runner.stop(first.id);
  await runner.settle();
  await runner.leave(beside);
  expect(alive(here)).toBe(true);
  await runner.leave(here);
  expect(alive(here)).toBe(false);
  await remove(here);
  await mkdir(here);
  await runner.start((await store.get(first.id))!, "normal", config);
  await runner.settle();
  expect((await store.messages(first.id)).at(-1)).toMatchObject({ status: "complete" });
  runner.close();
}, 30_000);
