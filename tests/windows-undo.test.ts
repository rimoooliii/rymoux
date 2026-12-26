import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, stat, symlink, truncate, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Folders } from "../src/server/folders.js";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import type { RunEvent } from "../src/server/types.js";
import { folderStore, plan, snapshot, switchTo, VersionsGone } from "../src/server/versions.js";
import { system } from "../src/system/index.js";
import { remove } from "./here.js";

const limit = 8 * 1024 * 1024;
const original = { turnReview: system.turnReview, sessionFolders: system.sessionFolders };
let root: string, cwd: string, store: Store, server: Awaited<ReturnType<typeof createApp>>;
let work: (text: string, emit: (event: RunEvent) => void) => Promise<void>;
const at = (path: string) => join(cwd, path);
const write = (path: string, text: string) => writeFile(at(path), text);
const read = (path: string) => readFile(at(path), "utf8");
async function sized(path: string, size: number) {
  await write(path, "data");
  await truncate(at(path), size);
}

beforeEach(async () => {
  system.turnReview = system.sessionFolders = true;
  root = await realpath(await mkdtemp(join(tmpdir(), "rymoux-undo-")));
  cwd = join(root, "样本 项目");
  await mkdir(cwd);
  store = new Store(join(root, "data"));
  server = await createApp({ store, port: 4317, token: "fixture", factory: (_, emit) => ({
    alive: true, async start() { return "example"; }, async cancel() {}, respond() {}, kill() {},
    async prompt(_id, input) {
      await work(input.text, emit);
      emit({ type: "text", text: "完成" });
      return "end_turn";
    },
  }) });
});
afterEach(async () => {
  server.runner.close();
  await server.runner.settle();
  Object.assign(system, original);
  await remove(root);
});

const post = (id: string, path: string, body: object) => server.app.request("/api/sessions/" + id + "/" + path, {
  method: "POST", headers: { host: "127.0.0.1:4317", cookie: "rymoux=fixture", "content-type": "application/json" },
  body: JSON.stringify(body),
});
async function turn(id: string, text = "开始") {
  expect((await post(id, "turns", { text })).status).toBe(202);
  await server.runner.finished(id);
  const reply = (await store.messages(id)).at(-1)!;
  expect(reply.status).toBe("complete");
  return reply;
}
function pauseTurn() {
  let ready = false, finish!: () => void;
  const waiting = new Promise<void>((resolve) => { finish = resolve; });
  return {
    pause: async () => { ready = true; await waiting; },
    started: () => vi.waitFor(() => expect(ready).toBe(true), { timeout: 10_000 }),
    finish,
  };
}

test("undo and redo keep omitted files on both sides of 8 MiB, without disabling unrelated edits", async () => {
  const { id } = await store.create({ cwd }, "codex");
  await sized("shrank.bin", limit + 1);
  await sized("unrelated.bin", limit + 1);
  await sized("exact.bin", limit);
  await write("grew.txt", "small");
  await write("recreated.txt", "before deletion");
  work = async () => {
    await write("shrank.bin", "compressed");
    await sized("grew.txt", limit + 1);
    await write("exact.bin", "changed");
    await unlink(at("recreated.txt"));
    await write("new.txt", "new");
  };
  const reply = await turn(id);
  expect(reply.changes?.unavailable).toEqual(["grew.txt", "shrank.bin"]);
  await sized("recreated.txt", limit + 1);
  const undo = (options = {}) => post(id, "undo", { message: reply.id, ...options });
  expect(await (await undo()).json()).toEqual({ paths: ["exact.bin", "new.txt"], later: [], blocked: ["grew.txt", "recreated.txt", "shrank.bin"] });
  expect((await undo({ choice: "all" })).status).toBe(200);
  expect((await stat(at("exact.bin"))).size).toBe(limit);
  await expect(read("new.txt")).rejects.toMatchObject({ code: "ENOENT" });
  expect(await read("shrank.bin")).toBe("compressed");
  for (const file of ["grew.txt", "recreated.txt"]) expect((await stat(at(file))).size).toBe(limit + 1);
  await sized("new.txt", limit + 1);
  expect(await (await undo({ redo: true })).json()).toEqual({ paths: ["exact.bin"], later: [], blocked: ["new.txt"] });
  expect((await undo({ redo: true, choice: "all" })).status).toBe(200);
  expect(await read("exact.bin")).toBe("changed");
  expect((await stat(at("new.txt"))).size).toBe(limit + 1);
}, 30_000);

test("a legacy folder record proves modifications, but not additions or deletions", async () => {
  const { id } = await store.create({ cwd }, "codex");
  const versions = await folderStore(cwd, store.root);
  await write("edited.txt", "before");
  await write("missing.txt", "unrecorded later");
  const before = (await snapshot(versions))!;
  await write("edited.txt", "after");
  await write("appeared.txt", "unrecorded before");
  await unlink(at("missing.txt"));
  const after = (await snapshot(versions))!;
  const reply = record("assistant", "记录", { changes: { before, after, outside: true } });
  await store.append(id, reply);
  const undo = (options = {}) => post(id, "undo", { message: reply.id, ...options });
  expect(await (await undo()).json()).toEqual({ paths: ["edited.txt"], later: [], blocked: ["appeared.txt", "missing.txt"] });
  expect((await undo({ choice: "all" })).status).toBe(200);
  expect(await read("edited.txt")).toBe("before");
  expect(await read("appeared.txt")).toBe("unrecorded before");
  await expect(read("missing.txt")).rejects.toMatchObject({ code: "ENOENT" });
  const folders = new Folders(store.root), { from, to } = (await folders.undone(cwd))[reply.id]!;
  await folders.setUndone(cwd, reply.id, { from, to }); // Existing records only kept the two trees.
  expect((await undo({ choice: "untouched", redo: true })).status).toBe(200);
  expect(await read("edited.txt")).toBe("after");
}, 30_000);

test("a legacy Git turn in a subfolder never selects its sibling's changes by default", async () => {
  execFileSync("git", ["init", "-q", cwd]);
  await mkdir(at("app"));
  await mkdir(at("app2"));
  const { id } = await store.create({ cwd: at("app") }, "codex"), versions = { root: cwd };
  await write("app/file.txt", "before");
  await write("app2/file.txt", "sibling before");
  const before = (await snapshot(versions))!;
  await write("app/file.txt", "after");
  await write("app2/file.txt", "sibling after");
  const after = (await snapshot(versions))!;
  const reply = record("assistant", "记录", { changes: { before, after } });
  await store.append(id, reply);
  const undo = (options = {}) => post(id, "undo", { message: reply.id, ...options });
  expect(await (await undo()).json()).toEqual({ paths: ["app/file.txt", "app2/file.txt"], later: [], uncertain: ["app2/file.txt"] });
  const sibling = await store.create({ cwd: at("app2") }, "codex"), gate = pauseTurn();
  work = gate.pause;
  const running = turn(sibling.id);
  try {
    await gate.started();
    expect((await undo({ choice: "all" })).status).toBe(409);
    expect(await (await undo({ choice: "untouched" })).json()).toEqual({ paths: ["app/file.txt"], later: [] });
  } finally { gate.finish(); await running; }
  expect(await read("app/file.txt")).toBe("before");
  expect(await read("app2/file.txt")).toBe("sibling after");
  expect((await undo({ redo: true, choice: "all" })).status).toBe(200);
  expect(await read("app/file.txt")).toBe("after");
  expect(await read("app2/file.txt")).toBe("sibling after");
}, 30_000);

test("ignored files are never missing versions, and restoring .gitignore cannot expand redo to newly visible files", async () => {
  execFileSync("git", ["init", "-q", cwd]);
  const { id } = await store.create({ cwd }, "codex");
  await mkdir(at("private"));
  await write(".gitignore", "private/\n");
  await write("private/previous.txt", "ignored before");
  await write("private-old.txt", "independent");
  await write("cache.txt", "deleted by turn");
  work = async () => {
    await unlink(at("cache.txt"));
    await write(".gitignore", "cache*.txt\n");
    await write("private-old.txt", "changed");
  };
  const reply = await turn(id);
  expect(reply.changes?.unavailable).toEqual(["private/previous.txt"]);
  const undo = (options = {}) => post(id, "undo", { message: reply.id, ...options });
  const preview = await (await undo({ review: true })).json() as { version: string; paths: string[] };
  expect(preview.paths).toEqual([".gitignore", "cache.txt", "private-old.txt"]);
  await write("cache.txt", "new ignored file");
  await write("cache2.txt", "unrelated");
  expect((await undo({ review: preview.version, choice: "all" })).status).toBe(409);
  expect(await (await undo()).json()).toEqual({ paths: [".gitignore", "private-old.txt"], later: [], blocked: ["cache.txt", "private/previous.txt"] });
  expect((await undo({ choice: "all" })).status).toBe(200);
  expect(await read("private-old.txt")).toBe("independent");
  expect(await read("private/previous.txt")).toBe("ignored before");
  expect(await (await undo({ redo: true })).json()).toEqual({ paths: [".gitignore", "private-old.txt"], later: [] });
  expect((await undo({ redo: true, choice: "all" })).status).toBe(200);
  expect(await read("private-old.txt")).toBe("changed");
  expect(await read("cache.txt")).toBe("new ignored file");
  expect(await read("cache2.txt")).toBe("unrelated");
  expect(await read("private/previous.txt")).toBe("ignored before");
}, 30_000);

test("a directory not scanned is not a deleted subtree, and a blocked-only action is never recorded as undone", async () => {
  const { id } = await store.create({ cwd }, "codex");
  const elsewhere = join(root, "elsewhere");
  await mkdir(elsewhere);
  await writeFile(join(elsewhere, "data.txt"), "original");
  await symlink(elsewhere, at("linked"), "junction");
  work = async () => {
    await unlink(at("linked"));
    await mkdir(at("linked"));
    await write("linked/data.txt", "local");
  };
  const reply = await turn(id);
  expect(reply.changes?.unavailable).toEqual(["linked/data.txt"]);
  const undo = () => post(id, "undo", { message: reply.id, choice: "all" });
  expect(await (await undo()).json()).toEqual({ paths: [], later: [], blocked: ["linked/data.txt"] });
  expect((await undo()).status).toBe(200);
  expect(await read("linked/data.txt")).toBe("local");
  expect(await readFile(join(elsewhere, "data.txt"), "utf8")).toBe("original");
}, 30_000);

test("a new version between review and execution invalidates confirmation, including a large replacement absent from the tree", async () => {
  const { id } = await store.create({ cwd }, "codex");
  await write("paper.txt", "original");
  work = async () => unlink(at("paper.txt"));
  const reply = await turn(id);
  const undo = (options: object) => post(id, "undo", { message: reply.id, ...options });
  const preview = await (await undo({ review: true })).json() as { version: string };
  expect(preview.version).toBeTruthy();
  const versions = await folderStore(cwd, store.root), changes = reply.changes!;
  const { now, paths } = await plan(versions, changes.after, changes.before, changes);
  await sized("paper.txt", limit + 1);
  expect((await undo({ review: preview.version, choice: "all" })).status).toBe(409);
  await expect(switchTo(versions, changes.before, paths, now)).rejects.toThrow(VersionsGone);
  expect((await stat(at("paper.txt"))).size).toBe(limit + 1);
  await expect(plan(versions, "0".repeat(40), changes.before, changes)).rejects.toThrow(VersionsGone);
}, 30_000);

test("a command can overwrite an explicit edit, but only the shared subfolder needs confirmation", async () => {
  await mkdir(at("shared"));
  const a = await store.create({ cwd }, "codex"), b = await store.create({ cwd: at("shared") }, "codex");
  const gate = pauseTurn();
  work = async (text, emit) => {
    if (text.includes("first-writer")) {
      emit({ type: "tool", id: "previous", kind: "execute", status: "completed" });
      await write("shared/same.txt", "A");
      await write("own.txt", "A");
      emit({ type: "tool", id: "a", kind: "edit", status: "completed", paths: ["shared/same.txt", "own.txt"] });
      await gate.pause();
    } else {
      await write("shared/same.txt", "B");
      emit({ type: "tool", id: "shell", command: "sample", status: "completed" });
      await write("shared/b.txt", "B only");
      emit({ type: "tool", id: "b", kind: "edit", status: "completed", paths: ["b.txt"] });
    }
  };
  const first = turn(a.id, "first-writer");
  try {
    await gate.started();
    const second = await turn(b.id, "second-writer");
    expect(second.changes?.uncertain).toEqual(["same.txt"]);
  } finally { gate.finish(); }
  const reply = await first;
  expect(reply.changes?.uncertain).toEqual(["shared/b.txt", "shared/same.txt"]);
  expect(await (await post(a.id, "undo", { message: reply.id, choice: "untouched" })).json()).toEqual({ paths: ["own.txt"], later: [] });
  await expect(read("own.txt")).rejects.toMatchObject({ code: "ENOENT" });
  expect(await read("shared/same.txt")).toBe("B");
  expect(await read("shared/b.txt")).toBe("B only");
}, 30_000);

test("a hand edit made while the agent works is not selected for undo by default", async () => {
  const { id } = await store.create({ cwd }, "codex");
  await write("example.txt", "original");
  work = async () => {
    const headers = { host: "127.0.0.1:4317", cookie: "rymoux=fixture", "content-type": "application/json" };
    const url = "/api/sessions/" + id + "/code";
    const { hash } = await (await server.app.request(url + "?path=example.txt", { headers })).json() as { hash: string };
    const saved = await server.app.request(url, { headers, method: "PUT", body: JSON.stringify({ path: "example.txt", hash, cwd, text: "my edit" }) });
    expect(saved.status).toBe(200);
    await write("answer.txt", "agent edit");
  };
  const reply = await turn(id);
  const undo = (options = {}) => post(id, "undo", { message: reply.id, ...options });
  expect(await (await undo()).json()).toEqual({ paths: ["answer.txt", "example.txt"], later: [], uncertain: ["example.txt"] });
  expect(await (await undo({ choice: "untouched" })).json()).toEqual({ paths: ["answer.txt"], later: [] });
  expect(await read("example.txt")).toBe("my edit");
  await expect(read("answer.txt")).rejects.toMatchObject({ code: "ENOENT" });
}, 30_000);

for (const git of [false, true]) test("overlapping turns share a diff, not default undo ownership " + (git ? "in Git" : "outside Git"), async () => {
  if (git) execFileSync("git", ["init", "-q", cwd]);
  const a = await store.create({ cwd }, "codex"), b = await store.create({ cwd }, "codex");
  const gate = pauseTurn();
  work = async (text, emit) => {
    if (text.includes("first-writer")) {
      await gate.pause();
      await write("a.txt", "A");
      emit({ type: "tool", id: "a", kind: "edit", status: "pending", paths: [at("a.txt"), at("both.txt")] });
      emit({ type: "tool", id: "a", status: "completed" });
      emit({ type: "tool", id: "failed", kind: "edit", status: "failed", paths: [at("unknown.txt")] });
    } else {
      await write("b.txt", "B");
      await write("both.txt", "shared");
      await write("unknown.txt", "command");
      emit({ type: "tool", id: "b", kind: "edit", status: "completed", paths: ["b.txt", "both.txt"] });
    }
  };
  const first = turn(a.id, "first-writer");
  try {
    await gate.started();
    const second = await turn(b.id, "second-writer");
    expect(second.changes?.uncertain).toEqual(["unknown.txt"]);
    expect((await post(b.id, "undo", { message: second.id })).status).toBe(409);
  } finally { gate.finish(); }
  const reply = await first;
  const undo = (options = {}) => post(a.id, "undo", { message: reply.id, ...options });
  expect(await (await undo()).json()).toEqual({ paths: ["a.txt", "b.txt", "both.txt", "unknown.txt"], later: [], uncertain: ["b.txt", "both.txt", "unknown.txt"] });
  expect(await (await undo({ choice: "untouched" })).json()).toEqual({ paths: ["a.txt"], later: [] });
  await expect(read("a.txt")).rejects.toMatchObject({ code: "ENOENT" });
  expect(await read("b.txt")).toBe("B");
  expect(await read("both.txt")).toBe("shared");
  expect(await read("unknown.txt")).toBe("command");
}, 30_000);
