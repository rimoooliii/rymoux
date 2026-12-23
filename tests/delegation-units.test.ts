import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { Locks } from "../src/server/locks.js";
import { judge } from "../src/server/runner.js";
import { normalizeDelegation, resolveTier, tierGuide, defaultDelegation, dshFlash } from "../src/server/tiers.js";
import { parseTasks } from "../src/server/delegate.js";
import { changesSince, diffSince, restore, takeSnapshot } from "../src/server/workspace.js";
import { remove } from "./here.js";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "rymoux-units-")); });
afterEach(async () => { await remove(root); });

test("tiers: DLG1 profiles become tiers, unknown names fall back to the default tier, and the guide never names a model", () => {
  const migrated = normalizeDelegation({ primary: { runtimeId: "codex" }, economy: { runtimeId: "dsh" } });
  expect(migrated.tiers.map(({ name, runtimeId, model }) => [name, runtimeId, model])).toEqual([["主力", "codex", undefined], ["经济", "dsh", dshFlash]]);
  expect(migrated).toMatchObject({ defaultTier: "economy", maxTasks: 10, concurrency: 4, timeLimitMinutes: 30, autoContinue: true, autoContinueRounds: 5 });
  expect(normalizeDelegation({ ...defaultDelegation, maxTasks: 0, concurrency: "x", defaultTier: "gone" })).toMatchObject({ maxTasks: 10, concurrency: 4, defaultTier: "economy" });
  expect(resolveTier(migrated, "主力").tier.id).toBe("primary");
  expect(resolveTier(migrated, "economy").tier.id).toBe("economy");
  const missing = resolveTier(migrated, "超级");
  expect(missing.tier.id).toBe("economy");
  expect(missing.note).toBe("没有名为「超级」的档次，已用默认档「经济」执行");
  const guide = tierGuide(migrated);
  expect(guide).toContain("- 主力：");
  expect(guide).toContain("能联网、能改文件");
  expect(guide).not.toMatch(/flash|deepseek|codex/i);
  expect(tierGuide({ ...migrated, tiers: migrated.tiers.map((tier) => ({ ...tier, model: "something-else" })) })).toBe(guide);
});

test("tasks: depends_on takes positions in this call or earlier ids; limits and missing goals are refused", () => {
  const tasks = parseTasks({ tasks: [{ goal: "a", writes: "src" }, { goal: "b", depends_on: ["1", "d2"], verify: false, done_when: " npm test " }] }, 7, 10);
  expect(tasks[0]).toMatchObject({ goal: "a", writes: ["src"], verify: true, dependsOn: [] });
  expect(tasks[1]).toMatchObject({ dependsOn: ["d7", "d2"], verify: false, doneWhen: "npm test" });
  expect(() => parseTasks({ tasks: [{ goal: "a", depends_on: ["1"] }] }, 1, 10)).toThrow("不是本次的其他任务");
  expect(() => parseTasks({ tasks: [{ goal: "a" }, { goal: "b" }] }, 1, 1)).toThrow("每次最多下派 1 项");
  expect(() => parseTasks({ tasks: [{ scope: ["x"] }] }, 1, 10)).toThrow("缺少 goal");
});

test("locks: overlapping folders and files exclude each other until released", () => {
  const locks = new Locks();
  expect(locks.acquire("/p", { item: "d1", parent: "m", label: "#d1", paths: ["src"] })).toBe(true);
  expect(locks.acquire("/p", { item: "d2", parent: "m", label: "#d2", paths: ["src/a.ts"] })).toBe(false);
  expect(locks.acquire("/p", { item: "d3", parent: "m", label: "#d3", paths: ["docs"] })).toBe(true);
  expect(locks.acquire("/other", { item: "d4", parent: "m", label: "#d4", paths: ["src"] })).toBe(true);
  expect(locks.holder("/p", ["src/deep/x.ts"])?.item).toBe("d1");
  expect(locks.holder("/p", ["srcx"])).toBeUndefined();
  locks.release("d1");
  expect(locks.acquire("/p", { item: "d2", parent: "m", label: "#d2", paths: ["src/a.ts"] })).toBe(true);
});

test("worker rules: edits only inside writes, web only when allowed, no secrets for web workers, never third-party MCP", () => {
  const policy = { item: "d1", writes: ["src"], web: true, label: "#d1" };
  const ask = (kind: string, paths: string[] = [], extra = {}) => judge(policy, "/p", { requestId: "1", title: kind, kind, paths, options: [], ...extra }).allow;
  expect(ask("edit", ["/p/src/a.ts"])).toBe(true);
  expect(ask("edit", ["/p/README.md"])).toBe(false);
  expect(ask("edit", ["src/a.ts", "/p/other.ts"])).toBe(false);
  expect(ask("delete", [])).toBe(false);
  expect(ask("read", ["/p/README.md"])).toBe(true);
  expect(ask("read", ["/p/.env"])).toBe(false);
  expect(ask("read", ["/p/keys/id_ed25519"])).toBe(false);
  expect(ask("fetch")).toBe(true);
  expect(ask("other", [], { title: "web_search" })).toBe(true);
  expect(ask("execute", [], { command: "git status" })).toBe(true);
  expect(ask("other", [], { mcp: { server: "ext", tool: "x" } })).toBe(false);
  expect(ask("switch_mode")).toBe(false);
  const offline = { ...policy, web: false, writes: [] };
  expect(judge(offline, "/p", { requestId: "1", title: "fetch", kind: "fetch", options: [] }).allow).toBe(false);
  expect(judge(offline, "/p", { requestId: "1", title: "read", kind: "read", paths: ["/p/.env"], options: [] }).allow).toBe(true);
  expect(judge(offline, "/p", { requestId: "1", title: "edit", kind: "edit", paths: ["/p/src/a.ts"], options: [] })).toEqual({ allow: false, reason: "这是只读任务" });
});

for (const kind of ["git", "files"] as const) {
  test(`snapshots in a ${kind === "git" ? "Git" : "non-Git"} folder: changes, reverse patch and restore`, async () => {
    const folder = join(root, "work");
    await mkdir(join(folder, "src"), { recursive: true });
    await mkdir(join(folder, "node_modules", "x"), { recursive: true });
    await writeFile(join(folder, "src", "a.ts"), "one\ntwo\n");
    await writeFile(join(folder, "keep.md"), "keep\n");
    await writeFile(join(folder, "node_modules", "x", "i.js"), "ignored\n");
    if (kind === "git") {
      const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, stdio: "pipe" });
      git("init", "-q"); git("config", "core.autocrlf", "false"); git("-c", "user.email=t@x", "-c", "user.name=t", "add", "-A"); git("-c", "user.email=t@x", "-c", "user.name=t", "commit", "-qm", "init");
    }
    const snapshot = await takeSnapshot(folder, join(root, "store"));
    expect(snapshot.kind).toBe(kind);
    await writeFile(join(folder, "src", "a.ts"), "one\nTWO\nthree\n");
    await writeFile(join(folder, "src", "new.ts"), "fresh\n");
    await rm(join(folder, "keep.md"));
    const { changed, after } = await changesSince(snapshot);
    expect(changed.sort((a, b) => a.path.localeCompare(b.path))).toEqual([
      { path: "keep.md", status: "deleted" }, { path: "src/a.ts", status: "modified" }, { path: "src/new.ts", status: "added" }]);
    const diff = await diffSince(snapshot, ["src/a.ts", "src/new.ts"], after);
    expect(diff.files.sort((a, b) => a.path.localeCompare(b.path))).toEqual([{ path: "src/a.ts", added: 2, removed: 1 }, { path: "src/new.ts", added: 1, removed: 0 }]);
    expect(diff.patch).toContain("+++ b/src/a.ts");
    expect(diff.patch).toContain("diff --git a/src/new.ts b/src/new.ts");
    // The reverse patch undoes the worker's changes.
    await writeFile(join(root, "reverse.diff"), diff.reverse);
    execFileSync("git", ["-c", "core.autocrlf=false", "apply", join(root, "reverse.diff")], { cwd: folder, stdio: "pipe" });
    expect(await readFile(join(folder, "src", "a.ts"), "utf8")).toBe("one\ntwo\n");
    await expect(readFile(join(folder, "src", "new.ts"), "utf8")).rejects.toThrow();
    // Restoring a path puts back what the snapshot had: a deleted file returns, an added one goes.
    await writeFile(join(folder, "stray.txt"), "x\n");
    expect(await restore(snapshot, ["keep.md", "stray.txt"])).toEqual([]);
    expect(await readFile(join(folder, "keep.md"), "utf8")).toBe("keep\n");
    await expect(readFile(join(folder, "stray.txt"), "utf8")).rejects.toThrow();
    expect((await changesSince(snapshot)).changed).toEqual([]);
  });
}
