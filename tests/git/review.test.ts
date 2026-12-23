import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { getWorktreeStatus, reviewWorktree } from "../../src/git/worktree.js";
import { repository } from "./fixture.js";
import { onWindows } from "../here.js";

test("shows the full checkout when a caller opens a subdirectory and Git defaults to relative diffs", async () => {
  const { cwd, git, write } = await repository();
  await git("config", "diff.relative", "true");
  const sub = join(cwd, "chapter");
  await mkdir(sub);
  await write("notes.md", "start\nupdated\n");
  const { files } = await reviewWorktree(sub, "HEAD");
  expect(files).toEqual([{ path: "notes.md", additions: 1, deletions: 0 }]);
});

test("keeps both sides of a rename and separates staged, unstaged, untracked and ignored paths", async () => {
  const { cwd, git, write } = await repository();
  const path = onWindows ? "推导 1 表 格.txt" : "推导 1\t表\n格.txt";
  await git("mv", "old name.txt", path);
  await write("notes.md", "start\nstaged\n");
  await git("add", "notes.md");
  await write("notes.md", "start\nstaged\nworking\n");
  await write("draft file", "untracked");
  await write("debug.log", "ignored");

  const { changes, ignored } = await getWorktreeStatus(cwd);
  expect(ignored).toEqual(["debug.log"]);
  expect(changes).toHaveLength(3);
  expect(changes).toContainEqual({ path, previousPath: "old name.txt", index: "R", worktree: " " });
  expect(changes).toContainEqual({ path: "notes.md", index: "M", worktree: "M" });
  expect(changes).toContainEqual({ path: "draft file", index: "?", worktree: "?" });
  const { files } = await reviewWorktree(cwd, "HEAD");
  expect(files).toHaveLength(2);
  expect(files).toContainEqual({ path, previousPath: "old name.txt", additions: 0, deletions: 0 });
  expect(files).toContainEqual({ path: "notes.md", additions: 2, deletions: 0 });
});

test("compares the tracked result directly to a divergent base and reports binary counts as null", async () => {
  const { cwd, git, write } = await repository();
  await git("switch", "-c", "topic");
  await write("notes.md", "replaced\n");
  await git("commit", "-am", "Change notes");
  await git("switch", "main");
  await write("main only.txt", "base line\n");
  await git("add", "main only.txt");
  await git("commit", "-m", "Add base-only file");
  await git("commit", "--allow-empty", "-m", "Advance base");
  await git("switch", "topic");
  const plot = onWindows ? "plot 1.bin" : "plot\t1.bin";
  await write(plot, "\0sample");
  await git("add", plot);

  const review = await reviewWorktree(cwd, "main");
  expect(review).toMatchObject({
    head: await git("rev-parse", "HEAD"), baseCommit: await git("rev-parse", "main"), ahead: 1, behind: 2,
  });
  expect(review.files).toHaveLength(3);
  expect(review.files).toContainEqual({ path: "main only.txt", additions: 0, deletions: 1 });
  expect(review.files).toContainEqual({ path: "notes.md", additions: 1, deletions: 1 });
  expect(review.files).toContainEqual({ path: plot, additions: null, deletions: null });
});
