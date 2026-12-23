import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { onTestFinished } from "vitest";
import { remove } from "../here.js";

const run = promisify(execFile);

export async function repository() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "rymoux-worktrees-")));
  onTestFinished(() => remove(root));
  const cwd = join(root, "主工作区");
  await mkdir(cwd);
  const git = async (...args: string[]) => (await run("git", [
    "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgSign=false", ...args,
  ], { cwd, shell: false })).stdout.trimEnd();
  const write = (path: string, content: string) => writeFile(join(cwd, path), content);
  await git("init", "-b", "main");
  // Line ends as written, whatever this computer's Git is set to; line-ends.test.ts is about the other setting.
  await git("config", "core.autocrlf", "false");
  await write(".gitignore", "*.log\nattachments/\n");
  await write("old name.txt", "unchanged\n");
  await write("notes.md", "start\n");
  await git("add", ".");
  await git("commit", "-m", "Initial files");
  return { root, cwd, git, write };
}
