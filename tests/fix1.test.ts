// FIX1: background task reports apart from the conversation, the project's academic writing switch, a new
// conversation's project roles before its first message, the advanced settings round trip, command review and
// recovery points.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { review } from "../src/system/bash.js";
import { buildHandoff } from "../src/server/handoff.js";
import { createApp } from "../src/server/index.js";
import { academicWriting } from "../src/server/project.js";
import { record, Store } from "../src/server/store.js";
import type { Message, Runtime } from "../src/server/types.js";
import { recoveryPoint, takeSnapshot } from "../src/server/workspace.js";
import { remove } from "./here.js";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "rymoux-fix1-")); });
afterEach(async () => { await remove(root); });

async function app() {
  const store = new Store(join(root, "data"));
  await store.init();
  const prompts: { runtime: string; text: string }[] = [];
  let starts = 0;
  const port = 45000 + Math.floor(Math.random() * 2000);
  const created = await createApp({ store, port, token: "t", factory: (config, emit): Runtime => ({
    alive: true, async start() { starts++; return config.id + "-" + starts; }, async cancel() {}, respond() {}, kill() {},
    async prompt(_id, input) { prompts.push({ runtime: config.id, text: input.text }); emit({ type: "text", text: "回复 " + prompts.length }); return "end_turn"; },
  }) });
  const call = (path: string, init: { method?: string; body?: unknown } = {}) => created.app.request(path, { method: init.method ?? "GET",
    headers: { host: "127.0.0.1:" + port, cookie: "rymoux=t", "content-type": "application/json" }, ...(init.body !== undefined && { body: JSON.stringify(init.body) }) });
  return { ...created, store, prompts, call };
}

const report = "【Rymoux · 下派结果】#d1 已结束（自动续第 1 轮，最多 5 轮）。\n```json\n{\"done\":[{\"id\":\"d1\",\"status\":\"done\",\"summary\":\"找到了出错的那一行\"}],\"pending\":[]}\n```\n全部下派项都已结束。";

test("a session with an automatic-continuation report: switching models hands it over as a background report, export leaves it out", async () => {
  const { store, runner, prompts, call } = await app();
  const settings = await store.settings();
  await store.saveSettings({ ...settings, handoff: { ...settings.handoff, recentTurns: 1 } });
  const meta = await store.create({ title: "排错" }, "claude");
  await store.append(meta.id, record("user", "第三章的公式为什么不对？"));
  await store.append(meta.id, record("assistant", "我派人去查。", { runtimeId: "claude", status: "complete" }));
  await store.append(meta.id, record("user", report, { origin: "delegation" }));
  await store.append(meta.id, record("assistant", "结果说明是符号写反了。", { runtimeId: "claude", status: "complete" }));
  expect((await call(`/api/sessions/${meta.id}`, { method: "PATCH", body: { runtimeId: "codex" } })).status).toBe(200);
  expect((await call(`/api/sessions/${meta.id}/turns`, { method: "POST", body: { text: "那就改过来" } })).status).toBe(202);
  await vi.waitFor(() => expect(runner.isRunning(meta.id)).toBe(false));
  const handoff = prompts.at(-1)!.text;
  expect(prompts.at(-1)!.runtime).toBe("codex");
  // The report is labelled as such, and it does not open a turn of its own: the one recent turn still holds the question.
  expect(handoff).toContain("[后台任务报告] 【Rymoux · 下派结果】");
  expect(handoff).not.toContain("[用户] 【Rymoux");
  expect(handoff).toContain("[用户] 第三章的公式为什么不对？");
  const whole = await (await call(`/api/sessions/${meta.id}/export?format=md`)).text();
  expect(whole).toContain("第三章的公式为什么不对？");
  expect(whole).toContain("结果说明是符号写反了。");
  expect(whole).not.toContain("下派结果");
  const reportId = (await store.messages(meta.id)).find(({ origin }) => origin === "delegation")!.id;
  const picked = await (await call(`/api/sessions/${meta.id}/export?format=md&ids=${reportId}`)).text();
  expect(picked).toContain("后台任务报告");
  runner.close();
});

test("history counting: a report belongs to the turn before it", () => {
  const messages: Message[] = [record("user", "问题一"), record("assistant", "答一"), record("user", "问题二"), record("assistant", "答二"),
    record("user", report, { origin: "delegation" }), record("assistant", "看了结果")];
  const text = buildHandoff({ role: { id: "r", name: "r", instructions: "" }, cwd: "/tmp", messages, pinned: [], request: "继续",
    budget: { maxChars: 20_000, memoryMaxChars: 0, recentTurns: 1 } }).text;
  expect(text).toContain("问题二");
  expect(text).not.toContain("问题一");
  expect(text).toContain("[后台任务报告]");
});

test("academic writing: on without a folder and in a book, off in a code project, the template's and the user's choice win; fixed per session", async () => {
  const book = join(root, "book"), code = join(root, "code"), template = join(root, "template");
  for (const folder of [book, code, join(template, ".aiclient")]) await mkdir(folder, { recursive: true });
  await writeFile(join(code, "package.json"), "{}");
  await writeFile(join(template, "Cargo.toml"), "");
  await writeFile(join(template, ".aiclient", "project.json"), JSON.stringify({ academicWriting: true }));
  expect(await academicWriting(undefined)).toBe(true);
  expect(await academicWriting(book)).toBe(true);
  expect(await academicWriting(code)).toBe(false);
  expect(await academicWriting(template)).toBe(true);
  expect(await academicWriting(code, true)).toBe(true);
  // The project's AGENTS.md from the older physics-book template already carries the figure guidance: it is not sent twice.
  await writeFile(join(book, "AGENTS.md"), "## 对话内图形\n\nRymoux 会在对话中直接显示图片，不要说无法显示。\n");
  const { store, runner, prompts, call } = await app();
  const inCode = await store.create({ cwd: code }, "claude");
  const inBook = await store.create({ cwd: book }, "claude");
  for (const meta of [inCode, inBook]) {
    await call(`/api/sessions/${meta.id}/turns`, { method: "POST", body: { text: "你好" } });
    await vi.waitFor(() => expect(runner.isRunning(meta.id)).toBe(false));
  }
  const [codePrompt, bookPrompt] = prompts.map(({ text }) => text);
  expect(codePrompt).not.toContain("学术正文");
  expect(codePrompt).not.toContain("要主动画图");
  expect(codePrompt).toContain("表格里的公式不要用 |");
  expect(bookPrompt).toContain("学术正文");
  expect(bookPrompt).not.toContain("Rymoux 会在对话中直接显示图片");
  expect((await store.get(inCode.id))?.replyRules).toEqual({ academic: false, figures: true, language: true });
  // Turning the switch on reaches new sessions only: the running one keeps its prompt (and its cache).
  await call("/api/projects", { method: "PUT", body: { path: code, academicWriting: true } });
  expect(((await (await call("/api/projects")).json()) as Record<string, { academicWriting: boolean }>)[await import("node:fs/promises").then(({ realpath }) => realpath(code))].academicWriting).toBe(true);
  await call(`/api/sessions/${inCode.id}/turns`, { method: "POST", body: { text: "再来" } });
  await vi.waitFor(() => expect(runner.isRunning(inCode.id)).toBe(false));
  expect(prompts.at(-1)!.text).not.toContain("角色设定已更新");
  const fresh = await store.create({ cwd: code }, "claude");
  await call(`/api/sessions/${fresh.id}/turns`, { method: "POST", body: { text: "你好" } });
  await vi.waitFor(() => expect(runner.isRunning(fresh.id)).toBe(false));
  expect(prompts.at(-1)!.text).toContain("学术正文");
  runner.close();
});

test("a new conversation picks its project's own role before the first message", async () => {
  const project = join(root, "project");
  await mkdir(join(project, ".aiclient"), { recursive: true });
  await writeFile(join(project, ".aiclient", "roles.json"), JSON.stringify([{ id: "reviewer", name: "审稿人", instructions: "只挑错" }]));
  const { runner, prompts, call, store } = await app();
  const info = await (await call("/api/project?cwd=" + encodeURIComponent(project))).json() as { roles: { id: string }[]; academicWriting: boolean };
  expect(info.roles.map(({ id }) => id)).toEqual(["reviewer"]);
  const created = await (await call("/api/sessions", { method: "POST", body: { cwd: project, runtimeId: "claude", roleId: "reviewer" } })).json() as { id: string; roleId: string };
  expect(created.roleId).toBe("reviewer");
  await call(`/api/sessions/${created.id}/turns`, { method: "POST", body: { text: "看看第一章" } });
  await vi.waitFor(() => expect(runner.isRunning(created.id)).toBe(false));
  expect(prompts.at(-1)!.text).toContain("只挑错");
  expect((await store.messages(created.id)).at(-1)?.roleName).toBe("审稿人");
  runner.close();
});

test("advanced settings: what the page reads back saves as it changed, without the tiers getting in the way", async () => {
  const { call, store, runner } = await app();
  const loaded = await (await call("/api/settings")).json() as Record<string, any>;
  expect(loaded.delegation).toBeDefined();
  // The whole object, as the page used to send it, is refused; the changed fields alone are saved.
  expect((await call("/api/settings", { method: "PATCH", body: { ...loaded, handoff: { ...loaded.handoff, recentTurns: 3 } } })).status).toBe(400);
  const saved = await call("/api/settings", { method: "PATCH", body: { handoff: { ...loaded.handoff, recentTurns: 3 }, debugProtocolLog: true } });
  expect(saved.status).toBe(200);
  const after = await store.settings();
  expect(after.handoff.recentTurns).toBe(3);
  expect(after.debugProtocolLog).toBe(true);
  expect(after.delegation).toEqual(loaded.delegation);
  runner.close();
});

test("command review: Git state and recursive deletes are refused through rx, shells and substitutions; read-only Git passes", () => {
  const refused = ["git checkout -- a.txt", "rx git restore a", "git -C sub reset --hard", "npm test && git stash", "bash -lc 'git clean -fd'",
    "echo $(git commit -am x)", "git switch main", "git merge x", "git rebase main", "git pull", "git push", "git branch -D old", "git apply p.diff",
    "rm -rf build", "rx rm -r src", "find . -name '*.o' -delete", "cat list | xargs rm -R", "eval git reset --hard"];
  const allowed = ["git status", "git diff HEAD -- a.txt", "git log --oneline | head", "rx git show HEAD:a.txt", "git blame a.txt", "git branch",
    "git stash list", "rm a.txt", "rx npm test", "grep -r 'git checkout' docs"];
  for (const command of refused) expect(review(command), command).toBeTruthy();
  for (const command of allowed) expect(review(command), command).toBeUndefined();
});

test("recovery points: a commit of the whole work tree (untracked files, not ignored ones) under refs/rymoux/, newest 20 kept, branches and index untouched", async () => {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q"); git("config", "core.autocrlf", "false");
  await writeFile(join(root, ".gitignore"), "secret.txt\n");
  await writeFile(join(root, "a.txt"), "a\n");
  git("add", "-A"); git("-c", "user.email=t@x", "-c", "user.name=t", "commit", "-qm", "init");
  await writeFile(join(root, "new.txt"), "untracked\n");
  await writeFile(join(root, "secret.txt"), "ignored\n");
  const head = git("rev-parse", "HEAD"), status = git("status", "--porcelain");
  for (let i = 0; i < 22; i++) await recoveryPoint(await takeSnapshot(root, join(root, ".scratch")), "p" + String(i).padStart(2, "0"));
  const refs = git("for-each-ref", "--format=%(refname)", "refs/rymoux/").trim().split("\n");
  expect(refs).toHaveLength(20);
  expect(refs.some((ref) => ref.endsWith("-p00") || ref.endsWith("-p01"))).toBe(false);
  expect(git("show", refs.at(-1) + ":new.txt")).toBe("untracked\n");
  expect(() => execFileSync("git", ["show", refs.at(-1) + ":secret.txt"], { cwd: root, stdio: "pipe" })).toThrow();
  expect(git("rev-parse", "HEAD")).toBe(head);
  expect(git("status", "--porcelain").replace(/\?\? \.scratch\/\n/, "")).toBe(status);
});
