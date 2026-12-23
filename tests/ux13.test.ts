// UX13: a conversation without a folder (side tabs too) lists the documents its agent delivered, including those its
// edit tools wrote outside the folder; only listed outside files can be opened.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { writtenElsewhere } from "../src/server/conversation.js";
import { createApp } from "../src/server/index.js";
import { Store } from "../src/server/store.js";
import type { Runtime } from "../src/server/types.js";
import { remove } from "./here.js";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "rymoux-ux13-")); });
afterEach(async () => { await remove(root); });

test("a side session without a folder lists what its agent delivered, in its own folder and through its edit tools elsewhere", async () => {
  const store = new Store(join(root, "data"));
  await store.init();
  const outside = join(root, "agent-artifacts", "walkthrough.md");
  const port = 48000 + Math.floor(Math.random() * 1500);
  const { app, runner } = await createApp({ store, port, token: "t", factory: (config, emit): Runtime => ({
    alive: true, async start() { return config.id + "-1"; }, async cancel() {}, respond() {}, kill() {},
    async prompt(_id, input) {
      await writeFile(join(input.cwd, "paper.pdf"), "%PDF");
      const { mkdir } = await import("node:fs/promises");
      await mkdir(join(root, "agent-artifacts"), { recursive: true });
      await writeFile(outside, "# walkthrough");
      emit({ type: "tool", id: "w", title: "write walkthrough", kind: "edit", status: "completed", paths: [outside] });
      emit({ type: "text", text: "写好了" });
      return "end_turn";
    },
  }) });
  const call = (path: string, body: unknown) => app.request(path, { method: "POST", headers: { host: "127.0.0.1:" + port, cookie: "rymoux=t", "content-type": "application/json" }, body: JSON.stringify(body) });
  const main = await store.create({ title: "没有目录的主会话" }, "claude");
  const side = await store.create({ parentId: main.id }, "google");
  expect((await call(`/api/sessions/${side.id}/turns`, { text: "写论文" })).status).toBe(202);
  await vi.waitFor(() => expect(runner.isRunning(side.id)).toBe(false));
  const reply = (await store.messages(side.id)).at(-1)!;
  const real = await import("node:fs/promises").then(({ realpath }) => realpath(outside));
  expect(reply.files).toEqual(["paper.pdf", real.replaceAll("\\", "/")]);
  // An absolute path opens only when a reply of this session listed it.
  expect((await call(`/api/sessions/${side.id}/open`, { path: join(root, "elsewhere.pdf") })).status).toBe(400);
  runner.close();
});

test("writtenElsewhere: documents only, outside the folder, written during the turn", async () => {
  const folder = join(root, "work");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(folder, { recursive: true });
  await writeFile(join(root, "old.pdf"), "%PDF");
  const started = Date.now() + 5_000;
  await writeFile(join(root, "script.sh"), "echo");
  await writeFile(join(folder, "inside.pdf"), "%PDF");
  expect(await writtenElsewhere(folder, [join(root, "old.pdf"), join(root, "script.sh"), join(folder, "inside.pdf"), "relative.pdf"], started)).toEqual([]);
  expect((await writtenElsewhere(folder, [join(root, "old.pdf")], Date.now() - 1000)).length).toBe(1);
});
