import { appendFile, mkdtemp, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { record, Store } from "../src/server/store.js";
import { remove } from "./here.js";

test("lists and searches without JSONL reads, including after edits and restart", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-index-"));
  onTestFinished(() => remove(root));
  let store = new Store(root);
  await store.init();
  const { id } = await store.create({}, "codex");
  const file = join(store.sessionDir(id), "messages.jsonl");
  const old = record("user", "obsolete");
  await writeFile(file, JSON.stringify(old) + "\n");
  store = new Store(root);
  await store.init();
  await store.supersede(id, [old.id], record("user", "Edited"));
  await appendFile(file, '{"content":"partial');
  const answer = record("assistant", "新答复", { sentContext: "private" });
  await store.append(id, answer);
  expect(answer.seq).toBe(3);
  expect((await store.messages(id)).map(m => m.seq)).toEqual([2, 3]);
  for (const restart of [false, true]) {
    if (restart) { store = new Store(root); await store.init(); }
    // Remove the log from reach while requesting both ordinary and full-text lists.
    await rename(file, file + ".away");
    expect(await store.summaries()).toMatchObject([{ id, empty: false }]);
    expect(await store.summaries("EDITED")).toHaveLength(1);
    expect(await store.summaries("新答复")).toHaveLength(1);
    expect(await store.summaries("obsolete")).toHaveLength(0);
    expect(await store.summaries("private")).toHaveLength(0);
    await rename(file + ".away", file);
  }
});
