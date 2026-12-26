import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "../src/server/index.js";
import { Runs } from "../src/server/run.js";
import { areaDirectory, prepareArea } from "../src/server/sessionArea.js";
import { record, Store } from "../src/server/store.js";
import { Terminals } from "../src/server/terminals.js";
import type { SessionMeta } from "../src/server/types.js";
import { system } from "../src/system/index.js";

let root: string, cwd: string, store: Store, main: SessionMeta, side: SessionMeta, upload: string;
let service: Awaited<ReturnType<typeof createApp>>;
const token = randomUUID();
const headers = { host: "127.0.0.1:4317", cookie: "rymoux=" + token, "content-type": "application/json" };
const request = (path: string, method: string, body?: object) => service.app.request("/api/" + path, { method, headers, body: JSON.stringify(body) });
const project = (action: string, destination?: string) => request("projects/folder", "POST", {
  path: cwd, action, destination, members: [main.id], confirmPath: cwd,
});
const file = async (session: SessionMeta) => {
  const response = await request("sessions/" + session.id + "/files?path=" + encodeURIComponent(upload), "GET");
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("measurement");
};

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "rymoux-folders-")));
  cwd = join(root, "实验 A");
  await mkdir(cwd);
  vi.stubEnv("RYMOUX_EXECUTABLE", "fake-shell");
  system.sessionFolders = true;
  system.turnReview = true;
  store = new Store(join(root, "data"));
  service = await createApp({ store, port: 4317, token, factory: () => { throw new Error("unused"); } });
  await store.saveProject(cwd, { name: "实验", pinned: true });
  main = await store.create({ cwd, title: "计算" }, "codex");
  side = await store.create({ cwd, title: "复核", parentId: main.id }, "codex");
  await prepareArea(store, main, "uploads");
  upload = main.fileArea + "/uploads/读数.txt";
  await writeFile(join(cwd, upload), "measurement");
  await store.append(side.id, record("user", "复核读数", { attachments: [{ name: "读数.txt", path: upload, kind: "file", mimeType: "text/plain", size: 11 }] }));
  await mkdir(join(cwd, main.fileArea!, "output"));
  await writeFile(join(cwd, main.fileArea!, "output/结果.csv"), "result");
  await writeFile(join(cwd, "other.txt"), "unrelated");
  let recovered = 0;
  // The test folder lives under AppData on Windows. Accept only this disposable project.
  vi.spyOn(system, "protectedFolder").mockImplementation(path => path !== cwd);
  vi.spyOn(system, "trashFolder").mockImplementation(path => rename(path, join(root, "recycled-" + ++recovered)));
});
const original = { sessionFolders: system.sessionFolders, turnReview: system.turnReview };
afterEach(async () => {
  service.runner.close();
  await service.runner.settle();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  Object.assign(system, original);
  await rm(root, { recursive: true, force: true });
});

test.each(["trash", "detach", "single"])("%s preserves the main and side files across restart", async action => {
  const response = action === "single" ? await request("sessions/" + main.id, "PATCH", { cwd: "" }) : await project(action);
  expect(response.status).toBe(200);
  const local = await store.get(main.id);
  expect(local?.cwd).toBeUndefined();
  expect((await store.get(side.id))?.cwd).toBeUndefined();
  expect(await readFile(join(store.workspace(local!), main.fileArea!, "output/结果.csv"), "utf8")).toBe("result");
  const recycled = action === "trash";
  expect(system.trashFolder).toHaveBeenCalledTimes(recycled ? 1 : 0);
  const originalRoot = recycled ? join(root, "recycled-1") : cwd;
  expect(await readFile(join(originalRoot, upload), "utf8")).toBe("measurement");
  expect(await readFile(join(originalRoot, "other.txt"), "utf8")).toBe("unrelated");
  service.runner.close();
  await service.runner.settle();
  store = new Store(store.root);
  service = await createApp({ store, port: 4317, token, factory: () => { throw new Error("unused"); } });
  await file(main);
  await file(side);
  if (!recycled) {
    expect((await request("sessions/" + main.id, "PATCH", { cwd })).status).toBe(200);
    expect((await store.get(side.id))?.cwd).toBe(cwd);
    await file(side);
  }
});

test("detach and reattach never replace a changed original", async () => {
  expect((await project("detach")).status).toBe(200);
  await writeFile(join(cwd, upload), "revised");
  expect((await request("sessions/" + main.id, "PATCH", { cwd })).status).toBe(400);
  expect(await readFile(join(cwd, upload), "utf8")).toBe("revised");
  await file(side);
  expect(system.trashFolder).not.toHaveBeenCalled();
});

test.each(["terminal", "script"])("an active side %s keeps the whole family in place", async kind => {
  const busy = kind === "terminal" ? vi.spyOn(Terminals.prototype, "opened") : vi.spyOn(Runs.prototype, "running");
  busy.mockImplementation(id => id === side.id);
  expect((await request("sessions/" + main.id, "PATCH", { cwd: "" })).status).toBe(409);
  expect((await project("detach")).status).toBe(409);
  expect((await project("trash")).status).toBe(409);
  expect(system.trashFolder).not.toHaveBeenCalled();
  expect((await store.get(main.id))?.cwd).toBe(cwd);
  await file(side);
  busy.mockRestore();
  expect((await project("detach")).status).toBe(200);
  expect((await store.get(side.id))?.cwd).toBeUndefined();
  await file(side);
});

test("moving a family transfers one verified folder and preserves unrelated files", async () => {
  const target = join(root, "实验 B");
  await mkdir(target);
  expect((await project("move", target)).status).toBe(200);
  expect(system.trashFolder).toHaveBeenCalledWith(join(cwd, main.fileArea!));
  expect((await store.get(side.id))?.cwd).toBe(target);
  expect(await readFile(join(cwd, "other.txt"), "utf8")).toBe("unrelated");
  await file(side);
});

test.each(["project", "single", "delete", "saved project"])("%s cannot recycle another workspace inside the conversation folder", async action => {
  const nested = join(cwd, main.fileArea!, "output");
  if (action === "saved project") await store.saveProject(nested, { name: "图表" });
  else await store.create({ cwd: nested, title: "图表" }, "codex");
  const target = join(root, "新项目");
  await mkdir(target);
  const response = action === "delete" ? await request("sessions/" + main.id + "?trashFiles=1", "DELETE")
    : action === "single" ? await request("sessions/" + main.id, "PATCH", { cwd: target })
    : await project("move", target);
  expect(response.status).toBe(409);
  expect(system.trashFolder).not.toHaveBeenCalled();
  expect((await store.get(main.id))?.cwd).toBe(cwd);
  expect(await readFile(join(nested, "结果.csv"), "utf8")).toBe("result");
  await file(side);
  // Detaching keeps the originals, so it is still possible.
  expect((await project("detach")).status).toBe(200);
  expect(await readFile(join(nested, "结果.csv"), "utf8")).toBe("result");
});

test.each(["save", "trash", "conflict"])("%s failure leaves the project in place", async point => {
  const local = { ...main, cwd: undefined };
  if (point === "save") {
    const save = store.save.bind(store);
    vi.spyOn(store, "save").mockImplementation(async meta => {
      if (meta.id === side.id && !meta.cwd) throw new Error("simulated save failure");
      await save(meta);
    });
  } else if (point === "trash") {
    vi.mocked(system.trashFolder).mockImplementationOnce(async path => {
      expect(path).toBe(cwd);
      expect(await readFile(join(store.workspace(local), upload), "utf8")).toBe("measurement");
      throw new Error("busy");
    });
  } else {
    await mkdir(store.workspace(local), { recursive: true });
    await prepareArea(store, local, "uploads");
    await writeFile(join(store.workspace(local), upload), "different");
  }
  expect((await project("trash")).status).toBe(point === "conflict" ? 400 : 500);
  expect((await store.get(main.id))?.cwd).toBe(cwd);
  expect((await store.get(side.id))?.cwd).toBe(cwd);
  expect((await store.projects())[cwd]?.pinned).toBe(true);
  await file(main);
  await file(side);
  if (point === "conflict") expect(await readFile(join(store.workspace(local), upload), "utf8")).toBe("different");
  else expect(await areaDirectory(store, local)).toBeUndefined();
});
