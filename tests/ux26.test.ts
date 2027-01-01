// UX26 (0.6.6): several conversations in one folder keep their work apart: what a reply delivers, what it changed and what
// taking it back touches are its own, also for files that only a program wrote; so are the results under the code.
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { commandRules, onlyLooks } from "../src/server/approvals.js";
import { createApp, outdated } from "../src/server/index.js";
import { Store } from "../src/server/store.js";
import { news, parts, titleGuidance, told, written, type Situation } from "../src/server/guidance.js";
import type { RunEvent, Runtime } from "../src/server/types.js";

let root: string, project: string;
beforeEach(async () => { root = await realpath(await mkdtemp(join(tmpdir(), "rymoux-ux26-"))); project = join(root, "tides"); await mkdir(project); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Each conversation's turn is a script of its own, by the first word of the message. */
async function setup(scripts: Record<string, (emit: (event: RunEvent) => void) => Promise<void>>) {
  const store = new Store(join(root, "data"));
  await store.init();
  const { app, runner } = await createApp({ store, port: 4317, token: "t", factory: (config, emit): Runtime => ({
    alive: true, async start() { return config.id + "-" + Math.random(); }, async restore() { return true; }, async cancel() {}, respond() {}, kill() {},
    async prompt(_id, input) { const name = Object.keys(scripts).find((key) => input.text.includes(key)); if (name) await scripts[name](emit); return "end_turn"; },
  }) });
  const call = async (path: string, method = "GET", body?: unknown) => {
    const response = await app.request("/api/sessions/" + path, { method, headers: { host: "127.0.0.1:4317", cookie: "rymoux=t", "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() as any };
  };
  const send = async (id: string, text: string) => expect((await call(id + "/turns", "POST", { text })).status).toBe(202);
  const reply = async (id: string) => (await store.messages(id)).findLast(({ role }) => role === "assistant")!;
  const conversation = () => store.create({ cwd: project }, "claude");
  return { store, runner, call, send, reply, conversation };
}
/** A command that writes files, as an agent runs one: no tool names them. */
const command = async (emit: (event: RunEvent) => void, id: string, line: string, files: Record<string, string>, ms = 700) => {
  emit({ type: "tool", id, title: line, command: line, kind: "execute", status: "in_progress" });
  await pause(ms);
  for (const [name, text] of Object.entries(files)) await writeFile(join(project, name), text);
  emit({ type: "tool", id, status: "completed" });
};

test("two conversations at work at once: each reply has the files its own programs wrote, and takes back only those", async () => {
  await writeFile(join(project, "notes.md"), "潮汐\n");
  const { runner, call, send, reply, conversation } = await setup({
    // One ends while the other goes on: neither the one that ends first nor the one that ends last takes the other's.
    甲: async (emit) => { await command(emit, "1", "python3 moon.py", { "moon.csv": "1\n", "moon.png": "a" }, 0); emit({ type: "text", text: "月相算好了。" }); await pause(2600); },
    乙: async (emit) => { await pause(1400); await command(emit, "1", "python3 sun.py", { "sun.csv": "2\n" }, 0); emit({ type: "text", text: "太阳那份也好了。" }); },
  });
  const [a, b] = [await conversation(), await conversation()];
  await send(a.id, "甲"); await send(b.id, "乙");
  await vi.waitFor(() => expect(runner.isRunning(b.id)).toBe(false), 8000);
  expect((await reply(b.id)).files).toEqual(["sun.csv"]);
  await vi.waitFor(() => expect(runner.isRunning(a.id)).toBe(false), 8000);
  expect((await reply(a.id)).files).toEqual(["moon.png", "moon.csv"]);
  const names = async (id: string) => (await call(id + "/changes?message=" + (await reply(id)).id)).body.files.map(({ path }: { path: string }) => path).sort();
  expect([await names(a.id), await names(b.id)]).toEqual([["moon.csv", "moon.png"], ["sun.csv"]]);
  // The results under the code: each conversation's own.
  expect((await call(a.id + "/results")).body.files.sort()).toEqual(["moon.csv", "moon.png"]);
  expect((await call(b.id + "/results")).body.files).toEqual(["sun.csv"]);
  const undone = await call(a.id + "/undo", "POST", { message: (await reply(a.id)).id, choice: "all" });
  expect(undone.body.paths.sort()).toEqual(["moon.csv", "moon.png"]);
  expect(await readFile(join(project, "sun.csv"), "utf8")).toBe("2\n");
}, 20_000);

test("both had a program running when the file was written: it goes to the one that speaks of it", async () => {
  const { runner, send, reply, conversation } = await setup({
    甲: async (emit) => { await command(emit, "1", "python3 all.py", { "tide-table.csv": "1\n" }, 300); await pause(300); emit({ type: "text", text: "潮汐表在 `tide-table.csv`。" }); },
    乙: async (emit) => { await command(emit, "1", "python3 long.py", { "harbour.csv": "2\n" }, 500); emit({ type: "text", text: "港口的在 `harbour.csv`。" }); await pause(400); },
  });
  const [a, b] = [await conversation(), await conversation()];
  await send(a.id, "甲"); await send(b.id, "乙");
  await vi.waitFor(() => { expect(runner.isRunning(a.id) || runner.isRunning(b.id)).toBe(false); }, 8000);
  expect([(await reply(a.id)).files, (await reply(b.id)).files]).toEqual([["tide-table.csv"], ["harbour.csv"]]);
}, 20_000);

test("what the user writes by hand while an agent works is not the agent's; alone, a program in the background still counts", async () => {
  const { runner, call, send, reply, conversation } = await setup({
    甲: async (emit) => { await pause(700); await writeFile(join(project, "late.csv"), "3\n"); emit({ type: "text", text: "好" }); },
  });
  await writeFile(join(project, "mine.py"), "x = 1\n");
  const [a, b] = [await conversation(), await conversation()];
  await send(a.id, "甲");
  const { hash } = (await call(b.id + "/code?path=mine.py")).body;
  expect((await call(b.id + "/code", "PUT", { path: "mine.py", text: "x = 2\n", hash })).status).toBe(200);
  await call(b.id + "/code", "POST", { path: "fresh.py" });
  await vi.waitFor(() => expect(runner.isRunning(a.id)).toBe(false), 8000);
  const { id, files } = await reply(a.id);
  expect(files).toEqual(["late.csv"]);
  expect((await call(a.id + "/changes?message=" + id)).body.files.map(({ path }: { path: string }) => path)).toEqual(["late.csv"]);
  // Editing code in one conversation makes no other's results old.
  expect([(await call(a.id + "/results")).body.stale, (await call(b.id + "/results")).body.files]).toEqual([false, []]);
}, 20_000);

test("reading a part of a file and asking where a program is need no question; anything else of sed does", () => {
  for (const line of ["sed -n 1,40p src/a.py", "sed -n '1,40p;80,120p' src/a.py", "cd src && sed -n 12p a.py | head", "command -v python3", "/bin/zsh -lc \"rg -n tide src && sed -n '1,220p' src/a.py\""]) expect(onlyLooks(line, "/work"), line).toBe(true);
  for (const line of ["sed -i '' s/a/b/ a.py", "sed -n -i 1,4p a.py", "sed -n 1,4p -i a.py", "sed -n '1,4w out.txt' a.py", "sed -n '/x/e' a.py", "sed 1,4p a.py", "sed -n 1,4p ../b.py", "sed -n 1,4p .env", "sed -n 1,4p /etc/hosts", "command python3 x.py", "command -v"]) expect(onlyLooks(line, "/work"), line).toBe(false);
  // Beside work that is allowed by name they are not asked about either.
  expect(commandRules("sed -n 1,9p a.py && npm test", "/work")).toEqual(["npm test"]);
});

test("a program older than Rymoux knows it comes with the command that updates it", async () => {
  const program = async (name: string, version: string) => { const path = join(root, name); await writeFile(path, `#!/bin/sh\necho ${version}\n`); await chmod(path, 0o755); return path; };
  const old = await program("old", "0.99.12"), same = await program("same", "adapter 0.120.1"), later = await program("later", "0.121.0");
  const ask = (command: string) => ({ command, run: "update " + command, version: "0.120.1" });
  expect(await outdated([ask(old), ask(same), ask(later), ask(join(root, "gone")), { command: old, run: "never" }])).toEqual(["update " + old]);
});

const everything: Situation = { academic: true, figures: true, proactive: true, ink: true, layers: true, language: true, folder: "rymoux-files/2026-12-28-3f9a2b", project: true, writes: true,
  tiers: "可用档次（不填用默认档「经济」）：\n- 主力：难度高、需要判断力、改错代价大的调研或改动；能联网、能改文件\n- 经济：大量阅读和检索、机械改动、跑测试；能联网、能改文件", role: "直接回答，不确定时说明。", specs: [] };

test("what Rymoux says on its own account stays short: with everything on, for a side conversation, and at the least", () => {
  // Until 0.6.5 it was 3780 characters. To add something, make something else shorter, or say it when it is needed.
  expect((titleGuidance + written(parts(everything))).length).toBeLessThan(1550);
  expect(written(parts({ ...everything, tiers: undefined, writes: false })).length).toBeLessThan(950);
  expect(written(parts({ ...everything, academic: false, figures: false, ink: false, layers: false, folder: undefined, tiers: undefined })).length).toBeLessThan(430);
});

test("an agent's session hears a rule once, then only what is new, what changed and what no longer holds", () => {
  const before = told(parts(everything));
  expect(news(parts(everything), before)).toBe("");
  const now = parts({ ...everything, ink: false, role: "只挑错" });
  expect(news(now, before)).toBe("以下要求有更新，其余不变：\n只挑错\n这些要求不再适用：颜色标记");
  // One that has only read so far may write now: it learns where files go.
  expect(news(parts(everything), told(parts({ ...everything, writes: false })))).toMatch(/^以下要求有更新，其余不变：\n文件：[^\n]*\n本会话的文件夹：[^\n]*$/);
  // A session from before was told the same in other words: all of it, once.
  expect(news(parts(everything), undefined)).toContain("以前给过的要求不再适用：\n公式：");
});

test("a side conversation is not told the rules twice, and the built-in role no longer repeats them; one the user wrote stays", async () => {
  const seen: string[] = [], store = new Store(join(root, "data"));
  await store.init();
  await store.saveRoles([{ id: "general", name: "通用", instructions: "数学公式请用 `$...$`（行内）和 `$$...$$`（独立）书写。直接回答，不确定时说明。" }, { id: "mine", name: "我的", instructions: "数学公式请用 `$...$`" }]);
  const { app, runner } = await createApp({ store, port: 4317, token: "t", factory: (_config, emit): Runtime => ({ alive: true, async start() { return "s" + seen.length; }, async restore() { return true; }, async cancel() {}, respond() {}, kill() {},
    async prompt(_id, input) { seen.push(input.text); emit({ type: "text", text: "好" }); return "end_turn"; } }) });
  expect((await store.roles()).map(({ instructions }) => instructions)).toEqual(["直接回答，不确定时说明。", "数学公式请用 `$...$`"]);
  const post = (path: string, body: unknown) => app.request("/api/sessions" + path, { method: "POST", headers: { host: "127.0.0.1:4317", cookie: "rymoux=t", "content-type": "application/json" }, body: JSON.stringify(body) });
  const main = await store.create({ cwd: project, title: "潮汐" }, "claude");
  const ask = async (id: string, text: string) => { expect((await post(`/${id}/turns`, { text })).status).toBe(202); await vi.waitFor(() => expect(runner.isRunning(id)).toBe(false)); return seen.at(-1)!; };
  await ask(main.id, "一天几次潮");
  const side = await (await post("", { parentId: main.id, runtimeId: "codex" })).json() as { id: string };
  const first = await ask(side.id, "核对一下");
  expect(first).toContain("一天几次潮");
  expect(first.split("只在工作目录里查找文件")).toHaveLength(2);
  expect(await ask(side.id, "再说说")).toBe("<request>\n再说说\n</request>");
});
