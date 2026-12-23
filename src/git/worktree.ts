import { execFile } from "node:child_process";
import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { system } from "../system/index.js";

const run = promisify(execFile);

async function git(cwd: string, ...args: string[]) {
  const { stdout } = await run("git", [...system.git, "--no-optional-locks", ...args], { cwd, shell: false });
  return stdout;
}

// Remove only Git's terminating LF. Spaces and newlines can be part of a path.
async function revParse(cwd: string, ...args: string[]) {
  return (await git(cwd, "rev-parse", ...args)).slice(0, -1);
}

function commit(cwd: string, ref: string) {
  return revParse(cwd, "--verify", "--end-of-options", ref + "^{commit}");
}

export interface Worktree {
  path: string;
  main: boolean;
  bare: boolean;
  head: string | null;
  branch: string | null;
  detached: boolean;
  locked: boolean;
  lockReason?: string;
  prunable: boolean;
  pruneReason?: string;
}

async function listWorktrees(cwd: string): Promise<Worktree[]> {
  const list = await git(cwd, "worktree", "list", "--porcelain", "-z");
  return list.split("\0\0").filter(Boolean).map((entry, index) => {
    const fields = new Map<string, string>();
    for (const field of entry.split("\0")) {
      const space = field.indexOf(" ");
      if (space < 0) fields.set(field, "");
      else fields.set(field.slice(0, space), field.slice(space + 1));
    }
    const head = fields.get("HEAD");
    return {
      path: system.fromGit(fields.get("worktree")!), main: index === 0, bare: fields.has("bare"),
      head: head && !/^0+$/.test(head) ? head : null,
      branch: fields.get("branch")?.replace(/^refs\/heads\//, "") ?? null,
      detached: fields.has("detached"),
      locked: fields.has("locked"), lockReason: fields.get("locked") || undefined,
      prunable: fields.has("prunable"), pruneReason: fields.get("prunable") || undefined,
    };
  });
}

/** Read from any subdirectory. All linked checkouts share commonDir, each has its own root. */
export async function inspectRepository(cwd: string) {
  const [commonDir, root, worktrees] = await Promise.all([
    revParse(cwd, "--path-format=absolute", "--git-common-dir").then(system.fromGit),
    revParse(cwd, "--show-toplevel").then(system.fromGit),
    listWorktrees(cwd),
  ]);
  return { commonDir, root, worktrees };
}

export interface WorktreeChange {
  path: string;
  previousPath?: string;
  index: string;
  worktree: string;
}

export async function getWorktreeStatus(cwd: string) {
  const output = await git(cwd, "status", "--porcelain=v1", "-z", "--renames",
    "--untracked-files=all", "--ignored=matching", "--ignore-submodules=none");
  const records = output.split("\0");
  const changes: WorktreeChange[] = [];
  const ignored: string[] = [];
  for (let i = 0; i < records.length - 1; i++) {
    const row = records[i];
    const path = row.slice(3);
    if (row.startsWith("!! ")) { ignored.push(path); continue; }
    const change: WorktreeChange = { path, index: row[0], worktree: row[1] };
    // Porcelain -z emits the destination first, then the original path.
    if (/[RC]/.test(row.slice(0, 2))) change.previousPath = records[++i];
    changes.push(change);
  }
  return { changes, ignored };
}

export interface FileDiff {
  path: string;
  previousPath?: string;
  additions: number | null;
  deletions: number | null;
}

/** Compare tracked files on disk to the exact starting commit, including uncommitted edits. */
export async function reviewWorktree(cwd: string, base: string) {
  const [baseCommit, head] = await Promise.all([commit(cwd, base), commit(cwd, "HEAD")]);
  const [counts, diff] = await Promise.all([
    git(cwd, "rev-list", "--left-right", "--count", baseCommit + "..." + head, "--"),
    git(cwd, "diff", "--no-relative", "--no-ext-diff", "--no-textconv", "--find-renames",
      "--numstat", "-z", baseCommit, "--"),
  ]);
  const [behind, ahead] = counts.trim().split(/\s+/).map(Number);
  return { baseCommit, head, ahead, behind, files: parseNumstat(diff) };
}

export function parseNumstat(diff: string) {
  const fields = diff.split("\0");
  const files: FileDiff[] = [];
  for (let i = 0; i < fields.length - 1; i++) {
    const [added, deleted, ...path] = fields[i].split("\t");
    const file: FileDiff = {
      path: path.join("\t"), additions: added === "-" ? null : Number(added),
      deletions: deleted === "-" ? null : Number(deleted),
    };
    // An empty pathname in --numstat -z introduces a rename pair.
    if (!file.path) { file.previousPath = fields[++i]; file.path = fields[++i]; }
    files.push(file);
  }
  return files;
}

export type WorktreeSource =
  | { path: string; branch: string; base: string }
  | { path: string; existingBranch: string };

/** The caller chooses the destination. Git creates a new checkout, never resets a branch. */
export async function createWorktree(cwd: string, source: WorktreeSource) {
  if (!isAbsolute(source.path)) throw new Error("新工作树需要绝对路径");
  const destination = resolve(source.path);
  const path = join(await realpath(dirname(destination)), basename(destination));
  const { commonDir, worktrees } = await inspectRepository(cwd);
  if ([commonDir, ...worktrees.map((w) => w.path)].some((root) => path === root || path.startsWith(root + sep))) {
    throw new Error("工作树必须位于现有工作树和 Git 数据目录之外");
  }
  const exists = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (exists) throw new Error("目标路径已存在");

  const branch = "existingBranch" in source ? source.existingBranch : source.branch;
  const checked = await git(cwd, "check-ref-format", "--branch", branch);
  if (checked !== branch + "\n") throw new Error("请提供明确的本地分支名称");
  const baseCommit = await commit(cwd, "existingBranch" in source ? "refs/heads/" + branch : source.base);
  if ("existingBranch" in source) await git(cwd, "worktree", "add", "--", path, branch);
  else await git(cwd, "worktree", "add", "-b", branch, "--", path, baseCommit);
  const [root, updated] = await Promise.all([revParse(path, "--show-toplevel").then(system.fromGit), listWorktrees(cwd)]);
  const worktree = updated.find((entry) => entry.path === root);
  if (!worktree) throw new Error("Git 创建后未列出目标工作树，请重新检查仓库");
  return { worktree, baseCommit };
}

/** Pass the reviewed entry. Keep the branch, even for a clean or fully merged checkout. */
export async function removeWorktree(cwd: string, reviewed: Worktree) {
  const { root, worktrees } = await inspectRepository(cwd);
  const current = worktrees.find((entry) => entry.path === reviewed.path);
  if (!current || current.main || current.path === root || current.locked || current.prunable || !current.branch || !current.head) {
    throw new Error("只能移除同一仓库下另一棵未锁定、已检出分支的关联工作树");
  }
  if (reviewed.head !== current.head || reviewed.branch !== current.branch) {
    throw new Error("工作树的分支或提交已变化，请重新审查");
  }
  const { changes, ignored } = await getWorktreeStatus(current.path);
  if (changes.length || ignored.length) throw new Error("工作树有未提交、未跟踪或被忽略的文件，请先保留所需内容");
  await git(cwd, "worktree", "remove", "--", current.path);
}
