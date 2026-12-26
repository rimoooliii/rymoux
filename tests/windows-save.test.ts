import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "../src/server/index.js";
import { Runs } from "../src/server/run.js";
import { Store } from "../src/server/store.js";
import { sha256 } from "../src/server/workspace.js";
import { system } from "../src/system/index.js";
import { remove } from "./here.js";

const original = system.turnReview;
const headers = { host: "127.0.0.1:4317", cookie: "rymoux=fixture", "content-type": "application/json" };
const path = "same.js", initial = "let x = 1;\r\n";
let root: string, first: string, second: string, store: Store, server: Awaited<ReturnType<typeof createApp>>;
beforeEach(async () => {
  system.turnReview = true;
  root = await realpath(await mkdtemp(join(tmpdir(), "rymoux-save-")));
  vi.stubEnv("CODEX_HOME", join(root, "catalog"));
  first = join(root, "甲");
  second = join(root, "乙");
  for (const cwd of [first, second]) {
    await mkdir(cwd);
    await writeFile(join(cwd, path), initial);
  }
  store = new Store(join(root, "data"));
  server = await createApp({ store, port: 4317, token: "fixture", factory: () => { throw new Error("no agent expected"); } });
});
afterEach(async () => {
  vi.restoreAllMocks();
  server.runner.close();
  await server.runner.settle();
  system.turnReview = original;
  vi.unstubAllEnvs();
  await remove(root);
});

const call = (url: string, method: string, body: object) => server.app.request("/api/" + url, { headers, method, body: JSON.stringify(body) });
async function read(id: string) {
  const response = await server.app.request(`/api/sessions/${id}/code?path=${path}`, { headers });
  expect(response.status).toBe(200);
  return await response.json() as { path: string; hash: string; cwd: string; text: string };
}
const save = (id: string, body: object) => call(`sessions/${id}/code`, "PUT", body);

test("the unprotected interface keeps content-only versions and its original response shape", async () => {
  system.turnReview = false;
  const { id } = await store.create({ cwd: first }, "claude");
  const file = await read(id);
  expect(file).toEqual({ path, kind: "text", text: initial, hash: sha256(Buffer.from(initial)) });
  const saved = await save(id, { path, hash: file.hash, text: "next" });
  expect(await saved.json()).toEqual({ hash: sha256(Buffer.from("next")) });
});

test("a save in progress keeps both the session and the project in their old folder", async () => {
  const { id } = await store.create({ cwd: first }, "claude");
  const file = await read(id);
  let entered = false, release = () => {};
  const paused = new Promise<void>(done => { release = done; });
  const replace = system.replace;
  vi.spyOn(system, "replace").mockImplementation(async (from, to) => {
    if (system.key(to) === system.key(join(first, path))) { entered = true; await paused; }
    await replace(from, to);
  });
  const saving = save(id, { ...file, text: "still in A" });
  try {
    await vi.waitFor(() => expect(entered).toBe(true));
    expect((await call("sessions/" + id, "PATCH", { cwd: second })).status).toBe(409);
    expect((await call("projects/folder", "POST", { path: first, action: "move", members: [id], destination: second })).status).toBe(409);
  } finally { release(); await saving; }
  expect((await saving).status).toBe(200);
  expect((await store.get(id))?.cwd).toBe(first);
  expect(await readFile(join(first, path), "utf8")).toBe("still in A");
  expect(await readFile(join(second, path), "utf8")).toBe(initial);
});

test("two conversations saving the same file from one version get one winner and its contents as the conflict", async () => {
  const a = await store.create({ cwd: first }, "claude"), b = await store.create({ cwd: first }, "codex");
  const [left, right] = await Promise.all([read(a.id), read(b.id)]);
  expect(left.hash).toBe(right.hash);
  const responses = await Promise.all([save(a.id, { ...left, text: "left" }), save(b.id, { ...right, path: "./" + path, text: "right" })]);
  expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
  const winner = responses[0].ok ? "left" : "right";
  const saved = await responses.find(r => r.ok)!.json() as { hash: string };
  const conflict = await responses.find(r => !r.ok)!.json();
  expect(conflict).toMatchObject({ file: { text: winner, hash: saved.hash } });
  expect(await readFile(join(first, path), "utf8")).toBe(winner);
  expect((await save(a.id, { path, hash: saved.hash, cwd: first, text: "resolved" })).status).toBe(200);
});

for (const scope of ["session", "project"]) test(`a delayed save after moving a ${scope} cannot write to an identical file`, async () => {
  const { id } = await store.create({ cwd: first }, "claude");
  const old = await read(id);
  expect(old).toMatchObject({ cwd: first, text: initial });
  const moved = scope === "session" ? await call("sessions/" + id, "PATCH", { cwd: second })
    : await call("projects/folder", "POST", { path: first, action: "move", members: [id], destination: second });
  expect(moved.status).toBe(200);
  const current = await read(id);
  expect(current).toMatchObject({ cwd: second, text: initial });
  expect(current.hash).not.toBe(old.hash);
  // The original folder and the file version are independent checks. Neither one may select a destination.
  for (const request of [{ ...old }, { path, hash: old.hash }, { ...current, cwd: first }]) {
    const response = await save(id, { ...request, text: "from the old tab" });
    expect(response.status).toBe(409);
    expect(await response.json()).not.toHaveProperty("file");
  }
  expect(await readFile(join(first, path), "utf8")).toBe(initial);
  expect(await readFile(join(second, path), "utf8")).toBe(initial);
  expect((await save(id, { ...current, text: "new edit" })).status).toBe(200);
  expect(await readFile(join(second, path), "utf8")).toBe("new edit");
});

test.each(["project", "unassigned"])("old %s prompts cannot create, run or recycle files in a new folder", async source => {
  const cwd = source === "project" ? first : "";
  const { id } = await store.create({ cwd: cwd || undefined }, "claude");
  const url = "sessions/" + id;
  const post = (action: string, body: object) => call(url + "/" + action, "POST", body);
  const run = vi.spyOn(Runs.prototype, "start").mockImplementation(() => new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } }));
  const recycle = vi.spyOn(system, "trashFiles").mockResolvedValue(undefined);
  vi.stubEnv("RYMOUX_EXECUTABLE", "fake-shell");
  expect((await call(url, "PATCH", { cwd: second })).status).toBe(200);

  const name = "new.js";
  expect((await post("new-file", { path: name, cwd })).status).toBe(409);
  expect((await post("run", { path, command: "node same.js", cwd })).status).toBe(409);
  expect((await post("trash", { path, cwd })).status).toBe(409);
  // Even an empty selection marks old results as kept and drops older undo records.
  expect((await post("results", { remove: [], cwd })).status).toBe(409);
  expect(run).not.toHaveBeenCalled();
  expect(recycle).not.toHaveBeenCalled();
  const command = await server.app.request(`/api/${url}/command?path=${path}`, { headers });
  expect(await command.json()).toMatchObject({ confirmed: false });
  await expect(readFile(join(second, name))).rejects.toMatchObject({ code: "ENOENT" });
  for (const directory of [first, second]) expect(await readFile(join(directory, path), "utf8")).toBe(initial);
  expect((await post("new-file", { path: name, cwd: second })).status).toBe(200);
  expect(await readFile(join(second, name), "utf8")).toBe("");
  expect((await post("run", { path, command: "node same.js", cwd: second })).status).toBe(200);
  expect(run).toHaveBeenCalledTimes(1);
  expect((await post("trash", { path: name, cwd: second })).status).toBe(200);
  expect(recycle).toHaveBeenCalledWith([join(second, name)]);
});
