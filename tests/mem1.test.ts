// MEM1: originals instead of summaries. The summarising pipeline is off (no core memory in prompts, memory files
// untouched); search_history and read_history over the original conversations; :remember[…] written only on the
// user's click and undoable; one-click cards; documents a turn delivers; hidden build folders are not figures.
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { figureSnapshot, fileSnapshot, turnFigures, turnFiles } from "../src/server/conversation.js";
import { forget, remember, remembered } from "../src/server/conventions.js";
import { historyGuidance } from "../src/server/delegateText.js";
import { readHistory, searchHistory } from "../src/server/historyTools.js";
import { createApp } from "../src/server/index.js";
import { library, writeCard } from "../src/server/knowledge.js";
import { record, Store } from "../src/server/store.js";
import type { Runtime } from "../src/server/types.js";
import { splitConventions } from "../src/web/Message.js";
import { repository } from "./here.js";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "rymoux-mem1-")); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function seeded() {
  const store = new Store(join(root, "data"));
  await store.init();
  const book = join(root, "book"), other = join(root, "other");
  await mkdir(book, { recursive: true }); await mkdir(other, { recursive: true });
  const main = await store.create({ cwd: book, title: "散射长度" }, "claude");
  await store.append(main.id, record("user", "π-π 散射长度的领头阶结论是什么？"));
  await store.append(main.id, record("assistant", "结论：$a_0^0 = \\frac{7 m_\\pi}{32\\pi f_\\pi^2}$，约为 0.16。", { runtimeId: "claude", status: "complete" }));
  const side = await store.create({ cwd: book, parentId: main.id, title: "核对" }, "codex");
  await store.append(side.id, record("user", "核对一下 a_0^0"));
  await store.append(side.id, record("assistant", "侧栏核对：散射长度的数值 0.16 与 Weinberg 的结果一致。", { runtimeId: "codex", status: "complete" }));
  const elsewhere = await store.create({ cwd: other, title: "别的项目" }, "claude");
  await store.append(elsewhere.id, record("user", "散射长度在别的项目里也出现了"));
  // A fresh store indexes the history at start.
  const reopened = new Store(join(root, "data"));
  await reopened.init();
  return { store: reopened, main, side, elsewhere, book };
}

test("search_history: the current project by default, this conversation with its side sessions, or all; TeX with any spacing; the current request is no hit", async () => {
  const { store, main, side, elsewhere } = await seeded();
  const project = await searchHistory(store, main.id, { query: "散射长度" });
  expect(new Set(project.hits.map(({ session_id }) => session_id))).toEqual(new Set([main.id, side.id]));
  expect(project.hits[0]).toMatchObject({ title: expect.any(String), date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), message_id: expect.any(String), excerpt: expect.stringContaining("散射长度") });
  const all = await searchHistory(store, main.id, { query: "散射长度", scope: "all" });
  expect(all.hits.some(({ session_id }) => session_id === elsewhere.id)).toBe(true);
  const conversation = await searchHistory(store, side.id, { query: "0.16", scope: "session" });
  expect(new Set(conversation.hits.map(({ session_id }) => session_id))).toEqual(new Set([main.id, side.id]));
  const tex = await searchHistory(store, main.id, { query: "\\frac{7m_\\pi}{32 \\pi f_\\pi^2}" });
  expect(tex.hits).toHaveLength(1);
  expect(tex.hits[0].excerpt).toContain("\\frac{7 m_\\pi}{32\\pi f_\\pi^2}");
  const question = (await store.messages(main.id))[0];
  const excluded = await searchHistory(store, main.id, { query: "领头阶结论" }, question.id);
  expect(excluded.hits).toEqual([]);
});

test("read_history: the messages around a hit, a whole conversation page by page with its side sessions, capped", async () => {
  const { store, main, side } = await seeded();
  const [hit] = (await searchHistory(store, main.id, { query: "Weinberg" })).hits;
  const around = await readHistory(store, main.id, { session_id: hit.session_id, message_id: hit.message_id, before: 1, after: 0 });
  expect(around.messages.map(({ speaker }) => speaker)).toEqual(["用户", "助手·Codex"]);
  expect(around.messages[1].text).toContain("Weinberg");
  // No session id: the caller's own conversation, with its side sessions listed.
  const whole = await readHistory(store, main.id, {});
  expect(whole.messages).toHaveLength(2);
  expect(whole.side_sessions).toEqual([{ session_id: side.id, title: "核对", kind: "侧栏" }]);
  await store.append(main.id, record("assistant", "长".repeat(20_000), { runtimeId: "claude", status: "complete" }));
  const long = await readHistory(store, main.id, {});
  expect(long.messages.reduce((sum, { text }) => sum + text.length, 0)).toBeLessThanOrEqual(12_000);
  expect(long.messages.at(-1)!.truncated).toContain("start=");
  expect(historyGuidance).toContain("先用 search_history 查原文");
});

test("the MCP bridge lists the history tools to every agent and the delegation tools to main sessions only", async () => {
  const list = (env: Record<string, string>) => new Promise<string[]>((resolve, reject) => {
    const child = spawn(process.execPath, ["--disable-warning=DEP0205", "--import", import.meta.resolve("tsx"), repository("src/server/mcpBridge.ts")],
      { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
      const line = out.split("\n").find((row) => row.includes("\"tools\":["));
      if (line) { child.kill(); resolve(JSON.parse(line).result.tools.map(({ name }: { name: string }) => name)); }
    });
    child.on("error", reject);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }) + "\n");
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }) + "\n");
  });
  expect(await list({ RYMOUX_TOOLS: "history" })).toEqual(["search_history", "read_history", "list_sessions", "list_specs", "read_spec"]);
  expect(await list({ RYMOUX_TOOLS: "side" })).toEqual(["search_history", "read_history", "list_sessions", "list_specs", "read_spec", "save_spec"]);
  expect(await list({})).toEqual(["delegate", "delegate_wait", "delegate_status", "delegate_message", "delegate_cancel", "search_history", "read_history", "list_sessions", "list_specs", "read_spec", "save_spec"]);
}, 30_000);

test("conventions: :remember lines become tags; 记下 adds the line under ## 约定, once; 撤销 takes it out; nothing else changes", async () => {
  expect(splitConventions("答案如下。\n\n:remember[公式编号一律用 (章.式)]\n")).toEqual({ body: "答案如下。\n", conventions: ["公式编号一律用 (章.式)"] });
  expect(splitConventions("没有约定。").conventions).toEqual([]);
  await writeFile(join(root, "AGENTS.md"), "# 项目\n\n- 先读 memory/\n\n## 写作\n\n正文。\n");
  expect(await remember(root, "公式编号一律用 (章.式)")).toEqual({ added: true });
  expect(await remember(root, "公式编号一律用 (章.式)")).toEqual({ added: false });
  expect(await remember(root, "图注用中文")).toEqual({ added: true });
  expect(await readFile(join(root, "AGENTS.md"), "utf8")).toBe("# 项目\n\n- 先读 memory/\n\n## 写作\n\n正文。\n\n## 约定\n\n- 公式编号一律用 (章.式)\n- 图注用中文\n");
  expect(await remembered(root, "图注用中文")).toBe(true);
  expect(await forget(root, "公式编号一律用 (章.式)")).toEqual({ removed: true });
  expect(await readFile(join(root, "AGENTS.md"), "utf8")).toBe("# 项目\n\n- 先读 memory/\n\n## 写作\n\n正文。\n\n## 约定\n\n- 图注用中文\n");
  await expect(remember(root, "")).rejects.toThrow();
});

test("cards: saved in one click without topic or tags; cards made by the earlier form still load", async () => {
  const { store, main } = await seeded();
  const message = (await store.messages(main.id))[1];
  const quick = await writeCard(store, { sessionId: main.id, messageId: message.id, kind: "文字", title: "散射长度结论", topic: "", tags: [], text: message.content, verified: false, links: [] });
  const old = await writeCard(store, { sessionId: main.id, messageId: message.id, kind: "文字", title: "旧卡片", topic: "手征", tags: ["文字", "手征"], text: "旧内容", verified: true, links: [] });
  const { cards, skipped } = await library(store);
  expect(skipped).toEqual([]);
  expect(cards.find(({ id }) => id === quick.id)).toMatchObject({ topic: "", tags: [], source: "散射长度 · 2" });
  expect(cards.find(({ id }) => id === old.id)).toMatchObject({ topic: "手征", tags: ["文字", "手征"] });
});

test("documents a turn delivers: created or rewritten documents, text files only when new, code it wrote; hidden folders and figures left out", async () => {
  await mkdir(join(root, "notes"), { recursive: true }); await mkdir(join(root, ".build"), { recursive: true }); await mkdir(join(root, "figures", ".preview"), { recursive: true });
  await writeFile(join(root, "notes", "old.md"), "old"); await writeFile(join(root, "report.docx"), "v1"); await writeFile(join(root, "main.ts"), "x");
  const before = await fileSnapshot(root);
  const figuresBefore = await figureSnapshot(root);
  const started = Date.now();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await writeFile(join(root, "notes", "old.md"), "edited");
  await writeFile(join(root, "report.docx"), "v2");
  const later = new Date(Date.now() + 2000);
  await utimes(join(root, "report.docx"), later, later);
  await writeFile(join(root, "summary.pdf"), "%PDF"); await writeFile(join(root, "notes", "new.md"), "new");
  await writeFile(join(root, ".build", "x.pdf"), "%PDF"); await writeFile(join(root, "main.ts"), "y");
  await writeFile(join(root, "figures", ".preview", "p.png"), "png"); await writeFile(join(root, "figures", "a.svg"), "<svg/>");
  const files = await turnFiles(root, before, [], "见[摘要](summary.pdf)。");
  expect(new Set(files)).toEqual(new Set(["report.docx", "notes/new.md", "main.ts"]));
  expect(await turnFigures(root, figuresBefore, [join(root, "figures", ".preview", "p.png")], started, "")).toEqual(["figures/a.svg"]);
});

test("the summarising pipeline is off: no core memory goes into a prompt, and the memory files stay byte for byte", async () => {
  const store = new Store(join(root, "data"));
  await store.init();
  const project = join(root, "project");
  await mkdir(join(project, "memory"), { recursive: true });
  const core = "# 项目\n\n<!-- rymoux:core -->\n核心记忆：旧的四层总结\n<!-- /rymoux:core -->\n";
  await writeFile(join(project, "AGENTS.md"), core);
  await writeFile(join(project, "memory", "current.md"), "<!-- rymoux:core -->\n当前进度\n<!-- /rymoux:core -->\n");
  execFileSync("git", ["init", "-q"], { cwd: project });
  const prompts: string[] = [];
  const port = 47000 + Math.floor(Math.random() * 2000);
  const { app, runner } = await createApp({ store, port, token: "t", factory: (config, emit): Runtime => ({
    alive: true, async start() { return config.id + "-1"; }, async cancel() {}, respond() {}, kill() {},
    async prompt(_id, input) { prompts.push(input.text); emit({ type: "text", text: "好" }); return "end_turn"; },
  }) });
  const call = (path: string, body?: unknown) => app.request(path, { method: body ? "POST" : "GET", headers: { host: "127.0.0.1:" + port, cookie: "rymoux=t", "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  const meta = await store.create({ cwd: project }, "claude");
  await call(`/api/sessions/${meta.id}/turns`, { text: "你好" });
  await vi.waitFor(() => expect(runner.isRunning(meta.id)).toBe(false));
  expect(prompts[0]).not.toContain("项目核心记忆");
  expect(prompts[0]).toContain("search_history");
  expect(await readFile(join(project, "AGENTS.md"), "utf8")).toBe(core);
  // The panel only opens files under memory/.
  expect((await call("/api/projects/memory/open", { path: project, name: "AGENTS.md" })).status).toBe(400);
  runner.close();
});
