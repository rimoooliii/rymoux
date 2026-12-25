// HIST1 (0.5.37): no second copy of a conversation in its working folder. The copies from before are taken away at the
// start, those of this Rymoux's conversations only.
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { createApp } from "../src/server/index.js";
import { Store } from "../src/server/store.js";

test("the start takes the old copies away, leaves what is not its own, and follows no link", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-hist1-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const store = new Store(join(root, "data"));
  await store.init();
  const [one, two, three, tree] = ["甲", "乙", "丙", "仓库"].map((name) => join(root, name)), outside = join(root, "外面");
  const old = async (cwd: string, ...ids: string[]) => {
    await mkdir(join(cwd, ".rymoux/conversations"), { recursive: true });
    await writeFile(join(cwd, ".rymoux/.gitignore"), "*\n");
    for (const id of ids) await writeFile(join(cwd, ".rymoux/conversations", id + ".md"), "## [用户]\n");
  };
  const main = await store.create({ cwd: one }, "codex"), side = await store.create({ cwd: one, parentId: main.id }, "codex"), other = await store.create({ cwd: two }, "codex"), linked = await store.create({ cwd: three }, "codex"), worktree = await store.create({ cwd: join(root, "不在了") }, "codex");
  await store.save({ ...worktree, worktree: { path: join(root, "不在了"), branch: "b", baseCommit: "c", repoRoot: tree } });
  const foreign = "00000000-0000-4000-8000-000000000000";
  await old(one, main.id, side.id); await old(two, other.id, foreign); await old(tree, worktree.id);
  await mkdir(join(three, ".rymoux"), { recursive: true }); await mkdir(outside);
  await writeFile(join(outside, linked.id + ".md"), "别人的");
  await symlink(outside, join(three, ".rymoux/conversations"));
  const { runner } = await createApp({ store: new Store(join(root, "data")), port: 4317, token: "t" });
  onTestFinished(() => runner.close());
  expect([existsSync(join(one, ".rymoux")), existsSync(join(tree, ".rymoux"))]).toEqual([false, false]);
  expect(await readdir(join(two, ".rymoux/conversations"))).toEqual([foreign + ".md"]);
  expect(await readdir(outside)).toEqual([linked.id + ".md"]);
  expect((await store.list())).toHaveLength(5);
});
