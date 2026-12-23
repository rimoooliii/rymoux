# Rymoux 的本地 Git 工作树模块

参考 [Orca 的工作树生命周期](https://orca.dev/docs/model/worktrees)，用系统 [Git](https://git-scm.com/docs/git-worktree) 为需要独立产出、单独审查的任务分配工作目录。并行任务可以从同一提交出发。共同修改同一接口的几个 Agent 可以沿用一个目录，由调用方安排写入顺序。工作树共享 Git 历史和引用，无法限制进程访问其他目录。

入口为 [worktree.ts](./worktree.ts)，仅依赖 Node 内置模块和 PATH 中的 Git。导入时无读写。当前没有应用入口、会话绑定、后台进程或持久化。以下示例假设将来从 `src/server/` 调用。

## 创建与审查

```ts
import {
  inspectRepository, createWorktree, getWorktreeStatus, reviewWorktree, removeWorktree,
} from "../git/worktree.js";

const repo = await inspectRepository(cwd);
const { worktree, baseCommit } = await createWorktree(repo.root, {
  path: destination, branch: "task/extract", base: "HEAD",
});
// 调用方保存 baseCommit，并将 worktree.path 交给任务作为 cwd。
const status = await getWorktreeStatus(worktree.path);
const review = await reviewWorktree(worktree.path, baseCommit);
```

- `inspectRepository(cwd)` 可从子目录调用。用 `commonDir` 归组本机同一仓库，用 `root` 定位本次检出。每次重新读取 Git 的 `worktrees`，包括外部创建、锁定、分离 HEAD 或目录已失效的条目。不会自动清理。
- `destination` 由调用方选定。它必须是尚不存在的绝对路径，父目录已存在，位置在本仓库所有工作树和 Git 数据目录之外。使用可信的本地仓库和目录，Git 自身的配置和钩子仍然生效。
- 新分支基于指定提交创建，不复制原目录的未提交改动、附件或忽略文件。多个任务需要完全一致的起点时，给每次创建传同一个提交哈希。重开已有本地分支用 `createWorktree(repo.root, { path: destination, existingBranch: "task/extract" })`。此时返回的 `baseCommit` 是重开时的分支顶端，继续原任务时沿用最初保存的哈希做审查。
- `status.changes` 的 `index`、`worktree` 分别是 Git 暂存区和工作区状态码，未跟踪文件为 `??`。忽略项单列在 `status.ignored`，可能是整个目录。
- `review.ahead` 和 `behind` 统计两侧独有的提交数。`review.files` 比较指定提交和当前磁盘上的已跟踪内容，涵盖已提交、暂存及未暂存的最终净变化。未跟踪文件只见于状态结果。路径相对工作树根目录，重命名保留 `previousPath`，二进制文件的增删行数为 `null`。

## 移除与恢复

先停止任务写入，展示最新状态和差异，保留用户需要的本地文件。调用方在用户确认后，从同仓库的另一个目录传入审查时选中的工作树条目。

```ts
const { worktrees } = await inspectRepository(repo.root);
const selected = worktrees.find(entry => entry.path === worktree.path);
if (selected && selected.head === review.head && selected.branch === worktree.branch) {
  await removeWorktree(repo.root, selected);
}
```

移除会重新核对登记路径、分支和提交。主工作树、调用方当前目录所属的工作树、锁定或失效条目、无分支或提交的检出均不可移除。任何改动、未跟踪文件和忽略项都会阻止移除，包括 `.rymoux/conversations/` 中的会话记录。**仅移除干净的检出目录，保留分支**。不执行强制删除、自动合并或远程同步。

检查与移除是分开的 Git 调用。调用方应避免在此期间继续写文件。调用失败会抛错，写操作失败后可用 `inspectRepository` 查看实际状态。

## 独立验收

在项目根目录执行 `npm run check` 和 `npm test -- --no-cache tests/git`。测试只在系统临时目录创建仓库和工作树，结束后清理。
