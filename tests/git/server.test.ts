import { system } from "../../src/system/index.js";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { AcpRuntime } from "../../src/server/acp.js";
import { createApp } from "../../src/server/index.js";
import { record, Store } from "../../src/server/store.js";
import { repository } from "./fixture.js";
import { repository as repositoryFile, onWindows, waitForAgent } from "../here.js";

async function project() {
  const repo = await repository();
  const store = new Store(join(repo.root, "data"));
  const { app, runner } = await createApp({ store, port: 4317, token: "fixture",
    factory: (config, emit) => new AcpRuntime({ ...config, command: process.execPath,
      args: ["--import", import.meta.resolve("tsx"), repositoryFile("tests/fake-agent.ts")] }, emit) });
  onTestFinished(() => runner.close());
  const folder = join(repo.cwd, "chapter");
  await mkdir(folder);
  const session = await store.create({ cwd: folder }, "google");
  const headers = { host: "127.0.0.1:4317", cookie: "rymoux=fixture", "content-type": "application/json" };
  const call = (path: string, data?: object, id = session.id) => app.request("/api/sessions/" + id + path,
    { method: data ? "POST" : "GET", headers, body: data && JSON.stringify(data) });
  const patch = (path: string, message?: string) => call("/changes/patch?path=" + encodeURIComponent(path) + (message ? "&message=" + message : ""));
  return { ...repo, store, runner, session, call, patch };
}

test("reviews the whole checkout, restricts patches to literal listed paths and identifies binary files", async () => {
  const { git, write, call, patch } = await project();
  await git("config", "diff.relative", "true");
  const renamed = onWindows ? "推导 新 名.txt" : "推导\t新\n名.txt";
  await git("mv", "old name.txt", renamed);
  await git("rm", "notes.md");
  await write("a.txt", "added\n");
  await write("b.txt", "other\n");
  // A name that is a pattern as well: it must be taken for the file.
  const pattern = onWindows ? "[a-z].txt" : "*.txt";
  await write(pattern, "literal\n");
  await git("add", "--", "*.txt", ":(literal)" + pattern);
  await write("binary", "abc\0bytes");
  await write("-draft", "next\nstep\n");
  await write("-", "dash\n");
  await write("debug.log", "ignored");
  const result = await (await call("/changes")).json();
  expect(result).toMatchObject({ kind: "checkout", branch: "main", ahead: 0, behind: 0 });
  expect(result.files).toHaveLength(8);
  expect(result.files).toContainEqual({ path: renamed, previousPath: "old name.txt", status: "renamed", additions: 0, deletions: 0 });
  expect(result.files).toContainEqual({ path: "notes.md", status: "deleted", additions: 0, deletions: 1 });
  expect(result.files).toContainEqual({ path: "a.txt", status: "added", additions: 1, deletions: 0 });
  expect(result.files).toContainEqual({ path: "-draft", status: "untracked", additions: 2, deletions: 0 });
  expect(result.files).toContainEqual({ path: "binary", status: "untracked", additions: null, deletions: null });
  expect(await (await patch("binary")).json()).toEqual({ binary: true });
  expect(await (await patch("-")).text()).toContain("+dash");
  expect(await (await patch("-draft")).text()).toContain("+next\n+step");
  expect(await (await patch(renamed)).text()).toContain("rename from old name.txt");
  const literal = await (await patch(pattern)).text();
  expect(literal).toContain("+literal");
  expect(literal).not.toContain("a.txt");
  for (const path of ["../.git/config", "debug.log", ".gitignore", "old name.txt", ":(glob)**"]) expect((await patch(path)).status).toBe(404);
});

test("creates at HEAD, compares against the base, protects dirty and ignored files, removes only the checkout", async () => {
  const { cwd, git, session, store, call, patch, runner } = await project();
  const head = await git("rev-parse", "HEAD");
  const hash = createHash("sha256").update(cwd).digest("hex").slice(0, 8);
  const path = join(store.root, "worktrees", "主工作区-" + hash, session.id);
  const branch = "rymoux/" + session.id.slice(0, 8);
  const response = await call("/worktree", {});
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({ cwd: path, projectPath: cwd, worktree: { path, branch, repoRoot: cwd, baseCommit: head } });
  expect((await call("/worktree", {})).status).toBe(409);
  expect(await store.summaries()).toMatchObject([{ projectPath: cwd, cwd: path }]);
  await writeFile(join(path, "notes.md"), "start\ncommitted\n");
  await git("-C", path, "commit", "-am", "One change");
  await writeFile(join(path, "scratch"), "pending\n");
  const review = await (await call("/changes")).json();
  expect(review).toMatchObject({ kind: "worktree", branch, ahead: 1, behind: 0 });
  expect(review.files).toContainEqual({ path: "notes.md", status: "modified", additions: 1, deletions: 0 });
  expect(review.files).toContainEqual({ path: "scratch", status: "untracked", additions: 1, deletions: 0 });
  expect(await (await patch("notes.md")).text()).toContain("+committed");
  let dirty = await call("/worktree/remove", {});
  expect(dirty.status).toBe(409);
  expect(await dirty.json()).toMatchObject({ status: { changes: [{ path: "scratch" }] } });
  await rm(join(path, "scratch"));
  await writeFile(join(path, "debug.log"), "ignored");
  dirty = await call("/worktree/remove", {});
  expect(dirty.status).toBe(409);
  expect(await dirty.json()).toMatchObject({ status: { ignored: ["debug.log"] } });
  await rm(join(path, "debug.log"));
  const side = await store.create({ parentId: session.id, cwd: path }, "google");
  for (const id of [session.id, side.id]) {
    expect((await call("/turns", { text: "normal" }, id)).status).toBe(202);
    await runner.settle();
    const [user, reply] = await store.messages(id);
    expect(user.role).toBe("user");
    expect(reply.status).toBe("complete");
    expect(reply.changes?.before).toBeTruthy();
    expect(reply.changes?.before).toBe(reply.changes?.after);
    const transcript = join(cwd, ".rymoux", "conversations", id + ".md");
    if (system.sessionFolders) await expect(stat(transcript)).rejects.toMatchObject({ code: "ENOENT" });
    else expect(await readFile(transcript, "utf8")).toContain("normal");
  }
  await expect(stat(join(path, ".rymoux"))).rejects.toMatchObject({ code: "ENOENT" });
  const result = await call("/worktree/remove", {});
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({ cwd, worktree: { path, branch, baseCommit: head, removed: true } });
  expect((await store.get(side.id))?.cwd).toBe(cwd);
  expect(await git("branch", "--list", branch)).toContain(branch);
  expect(await git("rev-parse", "HEAD")).toBe(head);
  await expect(stat(path)).rejects.toMatchObject({ code: "ENOENT" });
  expect((await call("/worktree/remove", {})).status).toBe(409);
});

test("snapshots isolate one turn from prior staging and later edits, preserving the exact index", async () => {
  const { git, write, cwd, session, call, store, runner, patch } = await project();
  await write("notes.md", "staged\n");
  await git("add", "notes.md");
  await write("notes.md", "before\n");
  await write("previous.txt", "pre-existing draft\n");
  const index = join(cwd, ".git", "index");
  const bytes = await readFile(index);
  expect((await call("/turns", { text: "permission" })).status).toBe(202);
  await waitForAgent(runner, session.id, "permission");
  expect(runner.snapshot(session.id)?.permissions).toHaveLength(1);
  expect((await call("/worktree", {})).status).toBe(409);
  await write("notes.md", "after\n");
  await write("binary.bin", "\0bytes");
  await write("new.txt", "new file\n");
  await write("debug.log", "ignored");
  const permission = runner.snapshot(session.id)!.permissions[0];
  await call("/permission", { requestId: permission.requestId, optionId: "r" });
  await runner.settle();
  const [user, reply] = await store.messages(session.id);
  expect(reply.changes?.before).toMatch(/^[a-f\d]+$/);
  expect(reply.changes?.before).not.toBe(reply.changes?.after);
  await write("notes.md", "later edit\n");
  await rm(join(cwd, "new.txt"));
  const review = await (await call("/changes?message=" + reply.id)).json();
  expect(review.files).toHaveLength(3);
  expect(review.files).toContainEqual({ path: "notes.md", status: "modified", additions: 1, deletions: 1 });
  expect(review.files).toContainEqual({ path: "new.txt", status: "added", additions: 1, deletions: 0 });
  expect(await (await patch("binary.bin", reply.id)).json()).toEqual({ binary: true });
  expect(await (await patch("new.txt", reply.id)).text()).toContain("+new file");
  expect(await (await patch("notes.md", reply.id)).text()).toContain("-before\n+after");
  expect(await (await patch("notes.md")).text()).toContain("-start\n+later edit");
  expect((await patch("previous.txt", reply.id)).status).toBe(404);
  expect((await call("/changes?message=" + user.id)).status).toBe(404);
  expect(await readFile(index)).toEqual(bytes);
  expect((await call("/worktree", {})).status).toBe(409);
});

test("rejects non-repositories, existing turns and invalid branches, supports an explicit branch", async () => {
  const { store, session, call, root, cwd } = await project();
  const plain = await store.create({ cwd: root }, "google");
  expect((await call("/worktree", {}, plain.id)).status).toBe(400);
  expect(await (await call("/changes", undefined, plain.id)).json()).toEqual({ kind: "none", files: [] });
  await store.append(session.id, record("user", "existing"));
  expect((await call("/worktree", {})).status).toBe(409);
  const fresh = await store.create({ cwd }, "google");
  expect((await call("/worktree", { branch: "-branch" }, fresh.id)).ok).toBe(false);
  expect((await call("/worktree", { branch: "topic/chapter" }, fresh.id)).status).toBe(201);
  expect((await store.get(fresh.id))?.worktree?.branch).toBe("topic/chapter");
});

test("shows staged and untracked files in a repository awaiting its first commit", async () => {
  const { git, store, call, root } = await project();
  const cwd = join(root, "empty");
  await mkdir(cwd);
  await git("-C", cwd, "init", "-b", "main");
  const session = await store.create({ cwd }, "google");
  await writeFile(join(cwd, "staged.md"), "first\n");
  await git("-C", cwd, "add", "staged.md");
  await writeFile(join(cwd, "next.md"), "draft\n");
  const result = await (await call("/changes", undefined, session.id)).json();
  expect(result).toMatchObject({ kind: "checkout", branch: "main" });
  expect(result.files).toContainEqual({ path: "staged.md", status: "added", additions: 1, deletions: 0 });
  expect(result.files).toContainEqual({ path: "next.md", status: "untracked", additions: 1, deletions: 0 });
});
