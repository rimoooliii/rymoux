import { execFile } from "node:child_process";
import { copyFile, lstat, mkdtemp, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { system } from "../system/index.js";
import { getWorktreeStatus, inspectRepository, parseNumstat, reviewWorktree, type FileDiff } from "./worktree.js";

const run = promisify(execFile);
const diffFlags = ["--no-relative", "--no-ext-diff", "--no-textconv", "--no-color", "--find-renames"];
type Change = FileDiff & { status: "added" | "modified" | "deleted" | "renamed" | "untracked" };

async function git(cwd: string, args: string[], index?: string) {
  const env = { ...process.env, LC_ALL: "C", ...(index && { GIT_INDEX_FILE: index }) };
  const { stdout } = await run("git", [...system.git, "--no-optional-locks", "--literal-pathspecs", ...args], { cwd, shell: false, env });
  return stdout;
}

/** Puts files back as `tree` has them: through Git, or byte for byte where Git would change the line ends the file has. */
export async function putBack(root: string, tree: string, paths: string[], restore: (paths: string[]) => Promise<unknown>) {
  const exact = await system.convertedByGit(root, paths), rest = paths.filter((path) => !exact.includes(path));
  if (rest.length) await restore(rest);
  for (const path of exact) {
    const { stdout } = await run("git", [...system.git, "--no-optional-locks", "cat-file", "blob", tree + ":" + path], { cwd: root, shell: false, encoding: "buffer", maxBuffer: 256 * 1024 * 1024 });
    await writeFile(join(root, path), stdout);
  }
}

export async function repositoryRoot(cwd?: string) {
  if (!cwd) return;
  try { return system.fromGit((await git(cwd, ["rev-parse", "--show-toplevel"])).slice(0, -1)); }
  catch (error) {
    const { code, stderr } = error as { code?: string; stderr?: string };
    if (code !== "ENOENT" && !stderr?.includes("not a git repository") && !stderr?.includes("must be run in a work tree")) throw error;
  }
}

// Start with a private copy so tracked ignored files and the user's staging choices are respected.
// Only the resulting objects belong to the repository. The index and its lock live in a temporary directory.
export async function snapshotTree(root: string, empty = false) {
  const directory = await mkdtemp(join(tmpdir(), "rymoux-index-"));
  const index = join(directory, "index");
  try {
    if (!empty) {
      const realIndex = (await git(root, ["rev-parse", "--path-format=absolute", "--git-path", "index"])).slice(0, -1);
      try {
        await copyFile(realIndex, index);
        // Keep the index's own timestamp: Git trusts a file's stat data unless it is as new as the index, so a fresh
        // copy would hide a same-size edit made in the same second as the last index write.
        const info = await stat(realIndex);
        await utimes(index, info.atime, info.mtime);
      }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      await git(root, ["add", "-A", "--"], index);
    }
    return (await git(root, ["write-tree"], index)).trim();
  } finally { await rm(directory, { recursive: true, force: true }); }
}

async function untrackedDiff(root: string, path: string, stats: boolean) {
  // Git's no-index mode exits with 1 for an ordinary difference.
  const args = ["diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv",
    ...(stats ? ["--numstat", "-z"] : []), "--", "/dev/null", "./" + path];
  try { return await git(root, args); }
  catch (error) {
    const result = error as { code?: number; stdout: string };
    if (result.code !== 1) throw error;
    return result.stdout;
  }
}

/** `trees.outside`: `root` is Rymoux's own store for a folder without a repository. */
export async function changesIn(root: string, base?: string, trees?: { before: string; after: string; outside?: true }) {
  const { worktrees } = trees?.outside ? { worktrees: [] } : await inspectRepository(root);
  const current = worktrees.find((item) => item.path === root);
  const review = !trees && current?.head ? await reviewWorktree(root, base ?? "HEAD") : undefined;
  const refs = trees ? [trees.before, trees.after] : [review?.baseCommit ?? await snapshotTree(root, true)];
  const diff = ["diff", ...diffFlags];
  const stats = review?.files ?? parseNumstat(await git(root, [...diff, "--numstat", "-z", ...refs, "--"]));
  const names = (await git(root, [...diff, "--diff-filter=AD", "--name-status", "-z", ...refs, "--"])).split("\0");
  const statuses = new Map<string, Change["status"]>();
  for (let i = 0; i < names.length - 1; i += 2) statuses.set(names[i + 1], names[i] === "A" ? "added" : "deleted");
  const files: Change[] = stats.map((file) => ({
    ...file, status: file.previousPath ? "renamed" : statuses.get(file.path) ?? "modified",
  }));
  if (!trees) {
    const { changes } = await getWorktreeStatus(root);
    for (const { path, index } of changes) {
      if (index !== "?" || (await lstat(join(root, path))).isDirectory()) continue;
      const [counts] = parseNumstat(await untrackedDiff(root, path, true));
      files.push({ path, status: "untracked", additions: counts ? counts.additions : 0, deletions: counts ? counts.deletions : 0 });
    }
  }
  const summary = { kind: base ? "worktree" : "checkout", branch: current?.branch ?? undefined,
    ahead: review?.ahead, behind: review?.behind, files };
  return { summary, async patch(file: Change) {
    if (file.additions === null || file.deletions === null) return { binary: true };
    if (file.status === "untracked") return untrackedDiff(root, file.path, false);
    const paths = file.previousPath ? [file.previousPath, file.path] : [file.path];
    return git(root, [...diff, "--patch", ...refs, "--", ...paths]);
  } };
}
