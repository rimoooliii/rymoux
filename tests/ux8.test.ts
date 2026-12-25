import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";

let temp: string, cwd: string, store: Store, id: string, side: string;
let server: Awaited<ReturnType<typeof createApp>>;
const headers = { host: "127.0.0.1:4317", cookie: "rymoux=" + randomBytes(16).toString("hex"), "content-type": "application/json" };
beforeEach(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), "rymoux-ux8-")));
  store = new Store(join(temp, "data"));
  server = await createApp({ store, port: 4317, token: headers.cookie.slice(7) });
  cwd = join(temp, "甲");
  await mkdir(cwd);
  await store.saveProject(cwd, { name: "力学", pinned: true });
  const legacy = await store.create({ cwd, title: "主会话" }, "google");
  delete legacy.fileArea; // Legacy projects copy their referenced files individually.
  await store.save(legacy);
  id = legacy.id;
  side = (await store.create({ cwd, title: "推导核验", parentId: id }, "google")).id;
  await store.append(id, record("user", "主问题"));
  await store.append(side, record("assistant", "方差分解", { figures: ["figure.png"] }));
  await writeFile(join(cwd, "figure.png"), "figure");
});
afterEach(async () => {
  server.runner.close();
  await rm(temp, { recursive: true });
});
function folder(action: string, fields = {}) {
  return server.app.request("/api/projects/folder", { method: "POST", headers, body: JSON.stringify({ path: cwd, members: [id], action, ...fields }) });
}

test("search distinguishes main and all side histories and keeps parent links", async () => {
  const search = async (q: string) => (await server.app.request("/api/sessions?q=" + q, { headers })).json();
  expect(await search("方差")).toEqual([]);
  expect(await search("方差&scope=side")).toMatchObject([{ id: side, parentId: id }]);
  expect(await search("核验&scope=side")).toMatchObject([{ id: side }]);
  expect(await search("主问题&scope=side")).toEqual([]);
  expect(await search("方差&parent=" + id)).toMatchObject([{ id: side }]);
});

test("project change copies references, preserves display settings and unlinks the family", async () => {
  const destination = join(temp, "乙");
  await mkdir(destination);
  expect((await folder("move", { destination })).status).toBe(200);
  expect(await store.projects()).toMatchObject({ [destination]: { name: "力学", pinned: true } });
  expect((await store.list()).every(s => s.cwd === destination)).toBe(true);
  expect(await readFile(join(destination, "figure.png"), "utf8")).toBe("figure");
  expect((await folder("detach", { path: destination })).status).toBe(200);
  expect(await store.projects()).toEqual({});
  expect((await store.list()).map(s => s.cwd)).toEqual([undefined, undefined]);
  expect(await readFile(join(store.sessionDir(side), "figure.png"), "utf8")).toBe("figure");
  expect(await store.messages(side)).toMatchObject([{ content: "方差分解" }]);
});

test("stale membership, shared directories and unconfirmed trash cannot remove data", async () => {
  expect((await folder("deleteAndTrash")).status).toBe(400);
  const other = await store.create({ cwd }, "google");
  expect((await folder("delete")).status).toBe(409);
  const members = [other.id, id];
  expect((await folder("trash", { members, sessionId: id, confirmPath: cwd })).status).toBe(409);
  expect((await store.list()).length).toBe(3);
  expect((await folder("delete", { members })).status).toBe(200);
  expect(await store.list()).toEqual([]);
  expect(await readFile(join(cwd, "figure.png"), "utf8")).toBe("figure");
});

test("an active side or a conflicting referenced file blocks changes to the whole project", async () => {
  const meta = (await store.get(side))!;
  await store.save({ ...meta, inFlight: true });
  expect((await folder("delete")).status).toBe(409);
  await store.save(meta);
  const destination = join(temp, "乙");
  await mkdir(destination);
  await writeFile(join(destination, "figure.png"), "other");
  expect((await folder("move", { destination })).status).toBe(409);
  expect((await store.list()).every(s => s.cwd === cwd)).toBe(true);
  expect(await readFile(join(destination, "figure.png"), "utf8")).toBe("other");
});
