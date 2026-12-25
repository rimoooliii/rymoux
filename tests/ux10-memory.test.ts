import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createApp } from "../src/server/index.js";
import { inspectMemory, type MemoryView } from "../src/server/memory.js";
import { loadProject, projectMemory } from "../src/server/project.js";
import { Store } from "../src/server/store.js";

let root: string, source: string, target: string, store: Store, server: Awaited<ReturnType<typeof createApp>>;
const headers = { host: "127.0.0.1:4317", cookie: "rymoux=" + randomBytes(16).toString("hex"), "content-type": "application/json" };
const route = "/api/projects/memory";
const write = (action: string, details: object) => server.app.request(route, {
  method: "POST", headers, body: JSON.stringify({ path: source, action, ...details }),
});
const view = async (path = source) => {
  const response = await server.app.request(route + "?path=" + encodeURIComponent(path), { headers });
  expect(response.status).toBe(200);
  return await response.json() as MemoryView;
};

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "rymoux-memory-")));
  store = new Store(join(root, "data"));
  server = await createApp({ store, port: 4317, token: headers.cookie.slice(7) });
  source = join(root, "物理"); target = join(root, "工程");
  await mkdir(source); await mkdir(target);
  await store.create({ cwd: source }, "google");
  await store.saveProject(target, { name: "工程" });
  await writeFile(join(source, "AGENTS.md"), "使用国际单位制");
});
afterEach(async () => { server.runner.close(); await rm(root, { recursive: true }); });

test("memory editor uses real project files, preserves project settings and checks injection against actual model context", async () => {
  const name = "memory/notes/约定.md";
  await mkdir(join(source, ".aiclient"));
  const settings = join(source, ".aiclient/project.json");
  await writeFile(settings, JSON.stringify({ attachmentsDir: "素材", katexMacros: "memory/macros.tex" }));
  const initial = await view();
  expect(initial.issues).toContain("缺失或不可读 · memory/macros.tex");
  expect((await write("save", { name, hash: null, text: "使用国际单位制" })).status).toBe(200);
  const added = await view();
  expect(added.issues.join()).toContain("内容重复");
  const hash = added.files.find(f => f.name === name)!.hash;
  expect((await write("inject", { name, hash, configHash: added.configHash, enabled: true })).status).toBe(200);
  const config = await loadProject(source);
  expect(config).toMatchObject({ attachmentsDir: "素材", katexMacros: "memory/macros.tex", injectForNoFileAccess: ["AGENTS.md", name] });
  const memory = await view();
  expect((await projectMemory(source, config, memory.budget)).text).toContain(name);
  expect((await inspectMemory(source, 8)).issues.join()).toContain("超出注入预算");
  expect((await write("inject", { name, hash, configHash: added.configHash, enabled: false })).status).toBe(400);
  expect((await write("inject", { name, hash, configHash: memory.configHash, enabled: false })).status).toBe(200);
  expect((await write("save", { name, hash, text: "<<<<<<< 本地\n符号" })).status).toBe(200);
  expect((await write("delete", { name, hash })).status).toBe(400);
  const changed = await view();
  expect(changed.issues.join()).toContain("合并标记");
  expect((await write("delete", { name, hash: changed.files.find(f => f.name === name)!.hash })).status).toBe(200);
  expect((await view()).files).toHaveLength(1);
});

test("migration checks all source and destination versions before copying, preserves source and unselected files", async () => {
  const name = "memory/a.md";
  await write("save", { name, text: "章节结构", hash: null });
  await writeFile(join(target, "AGENTS.md"), "保留原规则");
  const [entry, note] = (await view()).files;
  const newFile = { name, hash: null, sourceHash: note.hash };
  const overwrite = { name: entry.name, hash: (await view(target)).files[0].hash, sourceHash: entry.hash };
  const move = (files: object[]) => write("migrate", { destination: target, configHash: null, files });
  expect((await move([newFile, { ...overwrite, hash: null }])).status).toBe(400);
  expect((await view(target)).files).toHaveLength(1);
  expect((await move([{ ...newFile, sourceHash: "expired" }])).status).toBe(400);
  expect((await move([newFile])).status).toBe(200);
  expect(await readFile(join(target, name), "utf8")).toBe("章节结构");
  expect(await readFile(join(target, "AGENTS.md"), "utf8")).toBe("保留原规则");
  expect((await move([overwrite])).status).toBe(200);
  expect((await view(target)).files).toEqual((await view()).files);
});

test("project memory rejects unknown roots, traversal, file links and linked parents in both directions", async () => {
  const outside = join(root, "outside");
  await mkdir(outside);
  await symlink(outside, join(target, "memory"), "junction");
  await mkdir(join(source, "memory"));
  await symlink(join(source, "AGENTS.md"), join(source, "memory/link.md"));
  expect((await view()).issues.join()).toContain("符号链接");
  expect((await write("save", { path: outside, name: "AGENTS.md", hash: null, text: "x" })).status).toBe(409);
  for (const name of ["memory/../x.md", "memory/link.md", ".aiclient/project.json", "memory/.git/test.md", "notes.md"]) {
    expect((await write("save", { name, text: "x", hash: null })).status).toBe(400);
  }
  const name = "memory/note.md";
  await write("save", { name, text: "记录", hash: null });
  const files = [{ name, sourceHash: (await view()).files.at(-1)!.hash, hash: null }];
  expect((await write("migrate", { destination: target, configHash: null, files })).status).toBe(400);
  expect((await write("migrate", { destination: outside, configHash: null, files })).status).toBe(409);
  await expect(readFile(join(outside, "note.md"))).rejects.toMatchObject({ code: "ENOENT" });
});
