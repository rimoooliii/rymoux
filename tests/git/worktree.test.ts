import { mkdir, readFile, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createWorktree, inspectRepository, removeWorktree, reviewWorktree } from "../../src/git/worktree.js";
import { repository } from "./fixture.js";
import { onWindows } from "../here.js";

test("creates parallel checkouts from a pinned revision and discovers them from a nested directory", async () => {
  const { cwd, root, git, write } = await repository();
  const base = await git("rev-parse", "HEAD");
  await write("notes.md", "new baseline");
  await git("commit", "-am", "Move main");
  await write("notes.md", "main draft");
  await mkdir(join(cwd, "attachments"));
  await write("attachments/local.txt", "local");

  const [a, b] = await Promise.all(["A", "B"].map((name) => createWorktree(cwd, {
    path: join(root, "实验 " + name), branch: "task/" + name, base,
  })));
  expect(a.baseCommit).toBe(base);
  expect(a.worktree).toMatchObject({ main: false, branch: "task/A", head: base });
  const sub = join(a.worktree.path, "sub");
  await mkdir(sub);
  const repo = await inspectRepository(sub);
  expect(repo.root).toBe(a.worktree.path);
  expect(repo.commonDir).toBe((await inspectRepository(cwd)).commonDir);
  expect(repo.worktrees).toHaveLength(3);
  expect(repo.worktrees[0]).toMatchObject({ path: cwd, main: true, branch: "main" });
  expect(repo.worktrees).toContainEqual(b.worktree);
  await writeFile(join(a.worktree.path, "notes.md"), "A draft");
  expect(await readFile(join(b.worktree.path, "notes.md"), "utf8")).toBe("start\n");
  expect(await readFile(join(cwd, "notes.md"), "utf8")).toBe("main draft");
  await expect(readFile(join(a.worktree.path, "attachments/local.txt"))).rejects.toMatchObject({ code: "ENOENT" });
  expect((await reviewWorktree(a.worktree.path, a.baseCommit)).files).toHaveLength(1);
});

test("reports detached, locked and missing checkouts without opening them or pruning their entries", async () => {
  const { cwd, root, git } = await repository();
  const path = join(root, onWindows ? "draft 1" : "draft\n1");
  await git("worktree", "add", "--detach", path, "HEAD");
  const { worktree } = await createWorktree(cwd, { path: join(root, "other"), branch: "topic", base: "HEAD" });
  await git("worktree", "lock", "--reason", "保留草稿", worktree.path);
  const { worktrees } = await inspectRepository(cwd);
  const detached = worktrees.find((w) => w.detached)!;
  expect(detached).toMatchObject({ path, branch: null });
  expect(worktrees.find((w) => w.branch === "topic")).toMatchObject({ locked: true, lockReason: "保留草稿" });
  for (const target of [worktrees[0], detached, worktree]) {
    await expect(removeWorktree(cwd, target)).rejects.toThrow();
  }
  await rename(path, join(root, "moved"));
  const after = await inspectRepository(cwd);
  expect(after.worktrees.find((w) => w.path === path)).toMatchObject({ prunable: true });
  expect(after.worktrees).toHaveLength(3);
});

test("preserves unmerged commits on removal and can reopen the existing local branch", async () => {
  const { cwd, root, git } = await repository();
  const path = join(root, "task");
  const { worktree } = await createWorktree(cwd, { path, branch: "topic", base: "HEAD" });
  await writeFile(join(path, "notes.md"), "result");
  await git("-C", path, "commit", "-am", "Save result");
  await expect(removeWorktree(cwd, worktree)).rejects.toThrow("已变化");
  const latest = (await inspectRepository(cwd)).worktrees.find((w) => w.path === path)!;
  await expect(removeWorktree(path, latest)).rejects.toThrow();
  await removeWorktree(cwd, latest);
  expect((await inspectRepository(cwd)).worktrees).toHaveLength(1);
  expect(await git("rev-parse", "topic")).toBe(latest.head);
  const reopened = await createWorktree(cwd, { path, existingBranch: "topic" });
  expect(reopened.worktree).toEqual(latest);
  expect(await readFile(join(path, "notes.md"), "utf8")).toBe("result");
});

test("rejects removal from another repository or after changing branches at the same commit", async () => {
  const { cwd, root, git } = await repository();
  const other = await repository();
  const path = join(root, "topic");
  const { worktree } = await createWorktree(cwd, { path, branch: "topic", base: "HEAD" });
  await expect(removeWorktree(other.cwd, worktree)).rejects.toThrow("同一仓库");
  await git("-C", path, "switch", "-c", "another");
  await expect(removeWorktree(cwd, worktree)).rejects.toThrow("已变化");
  expect(await git("-C", path, "branch", "--show-current")).toBe("another");
});

test("refuses removal for dirty, untracked and ignored data, including project transcripts", async () => {
  const { cwd, root, git } = await repository();
  const path = join(root, "review");
  const { worktree } = await createWorktree(cwd, { path, branch: "review", base: "HEAD" });
  const file = join(path, "notes.md");
  await writeFile(file, "draft");
  await expect(removeWorktree(cwd, worktree)).rejects.toThrow("未提交");
  await git("-C", path, "add", "notes.md");
  await expect(removeWorktree(cwd, worktree)).rejects.toThrow("未提交");
  await git("-C", path, "commit", "-m", "Draft");
  const entry = (await inspectRepository(cwd)).worktrees.find((w) => !w.main)!;
  const notes = join(path, ".rymoux");
  await mkdir(notes);
  await writeFile(join(notes, "chat.md"), "history");
  await expect(removeWorktree(cwd, entry)).rejects.toThrow("未跟踪");
  await writeFile(join(notes, ".gitignore"), "*\n");
  expect(await git("-C", path, "status", "--porcelain")).toBe("");
  await expect(removeWorktree(cwd, entry)).rejects.toThrow("忽略");
  expect(await readFile(join(notes, "chat.md"), "utf8")).toBe("history");
});

test("refuses bad bases, branch collisions, occupied paths and nested destinations", async () => {
  const { cwd, root, git } = await repository();
  const path = join(root, "target");
  const source = { path, branch: "fresh", base: "HEAD" };
  await expect(createWorktree(cwd, { ...source, base: "no-such-ref" })).rejects.toThrow();
  await expect(createWorktree(cwd, { ...source, branch: "main" })).rejects.toThrow();
  await expect(createWorktree(cwd, { path, existingBranch: "main" })).rejects.toThrow();
  await expect(createWorktree(cwd, { path, existingBranch: "unknown" })).rejects.toThrow();
  await expect(createWorktree(cwd, { ...source, path: "relative" })).rejects.toThrow();
  const alias = join(root, "alias");
  await symlink(cwd, alias, "junction");
  await expect(createWorktree(cwd, { ...source, path: join(alias, "nested") })).rejects.toThrow("之外");
  await mkdir(path);
  await expect(createWorktree(cwd, source)).rejects.toThrow("已存在");
  expect(await git("branch", "--format=%(refname:short)")).toBe("main");
  expect((await inspectRepository(cwd)).worktrees).toHaveLength(1);
});
