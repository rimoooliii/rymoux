import { mkdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { AcpRuntime } from "../src/server/acp.js";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import { repository } from "./git/fixture.js";
import { repository as own, waitForAgent } from "./here.js";

async function family() {
  const { root, cwd, write } = await repository();
  const target = join(root, "目标");
  await mkdir(target);
  const store = new Store(join(root, "data"));
  const { app, runner } = await createApp({ store, port: 4317, token: "fixture",
    factory: (config, emit) => new AcpRuntime({ ...config, command: process.execPath,
      args: ["--import", import.meta.resolve("tsx"), own("tests/fake-agent.ts")] }, emit) });
  onTestFinished(() => runner.close());
  const main = await store.create({ cwd }, "google");
  // This family predates per-session folders. All referenced files retain their legacy locations.
  delete main.fileArea;
  await store.save(main);
  const side = await store.create({ cwd, parentId: main.id }, "google");
  const headers = { host: "127.0.0.1:4317", cookie: "rymoux=fixture", "content-type": "application/json" };
  const request = (id: string, method: string, body?: object) => app.request("/api/sessions/" + id, { method, headers, body: body && JSON.stringify(body) });
  return { store, runner, request, main, side, cwd, target, root, write };
}

test("preflights the whole family, copies attachments, figures and linked images, and keeps originals", async () => {
  const { store, main, side, request, cwd, target, write } = await family();
  await mkdir(join(cwd, "plots"));
  await mkdir(join(target, "plots"));
  await write("a.pdf", "attachment");
  await write("plots/a b.png", "inline");
  await write("plots/ref.jpg", "reference");
  await write("plots/abs.gif", "absolute");
  await write("plots/link.webp", "link");
  await write("unrelated.svg", "not referenced");
  await write("auto.svg", "generated");
  await store.append(main.id, record("user", "question", { attachments: [
    { path: "a.pdf", name: "a.pdf", kind: "file", mimeType: "application/pdf", size: 10 },
  ] }));
  await store.append(main.id, record("assistant", `![image](plots/a%20b.png?v=1) ![x][r] [link](plots/link.webp) ![o](${cwd}/plots/abs.gif) ![bad](https://host/unrelated.svg)

[r]: plots/ref.jpg`));
  await store.append(side.id, record("assistant", "side", { figures: ["auto.svg"] }));
  await writeFile(join(target, "auto.svg"), "different");
  const move = () => request(main.id, "PATCH", { cwd: target });
  const conflict = await move();
  expect(conflict.status).toBe(409);
  expect(await conflict.text()).toContain("auto.svg");
  await expect(stat(join(target, "a.pdf"))).rejects.toMatchObject({ code: "ENOENT" });
  for (const item of [main, side]) expect((await store.get(item.id))?.cwd).toBe(cwd);
  expect(await readFile(join(target, "auto.svg"), "utf8")).toBe("different");
  await writeFile(join(target, "auto.svg"), "generated");
  expect((await move()).status).toBe(200);
  for (const item of [main, side]) expect((await store.get(item.id))?.cwd).toBe(target);
  for (const path of ["a.pdf", "plots/a b.png", "plots/ref.jpg", "plots/abs.gif", "plots/link.webp", "auto.svg"]) {
    expect(await readFile(join(target, path))).toEqual(await readFile(join(cwd, path)));
  }
  await expect(stat(join(target, "unrelated.svg"))).rejects.toMatchObject({ code: "ENOENT" });
});

test("rejects a destination symlink before copying outside the new project", async () => {
  const { request, main, store, cwd, target, root, write } = await family();
  await mkdir(join(cwd, "plots"));
  await write("plots/x.svg", "plot");
  await symlink(root, join(target, "plots"), "junction");
  await store.append(main.id, record("assistant", "![x](plots/x.svg)"));
  expect((await request(main.id, "PATCH", { cwd: target })).status).toBe(409);
  await expect(stat(join(root, "x.svg"))).rejects.toMatchObject({ code: "ENOENT" });
  expect((await store.get(main.id))?.cwd).toBe(cwd);
});

test("refuses an active child, then cancels the main and removes exactly its family and transcripts", async () => {
  const { store, main, side, request, runner, cwd, target } = await family();
  const other = await store.create({ cwd }, "google");
  const path = (id: string) => join(cwd, ".rymoux", "conversations", id + ".md");
  await mkdir(join(cwd, ".rymoux", "conversations"), { recursive: true });
  for (const item of [main, side, other]) await writeFile(path(item.id), "legacy transcript");
  const start = async (id: string) => {
    expect((await request(id + "/turns", "POST", { text: "cancel" })).status).toBe(202);
    await waitForAgent(runner, id, "text");
    expect(runner.snapshot(id)?.text).toContain("native-");
  };
  await start(side.id);
  expect((await request(main.id, "DELETE")).status).toBe(409);
  expect((await request(main.id, "PATCH", { cwd: target })).status).toBe(409);
  expect(runner.isRunning(side.id)).toBe(true);
  await runner.stop(side.id);
  await runner.settle();
  await start(main.id);
  expect((await request(main.id, "DELETE")).status).toBe(200);
  expect(runner.busy).toBe(false);
  for (const item of [main, side]) {
    expect(await store.get(item.id)).toBeUndefined();
    await expect(stat(path(item.id))).rejects.toMatchObject({ code: "ENOENT" });
  }
  expect(await store.get(other.id)).toBeDefined();
  expect((await stat(path(other.id))).isFile()).toBe(true);
});
