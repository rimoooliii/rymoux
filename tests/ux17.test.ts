// UX17: specs used for a project, a conversation or one message, and read by agents; the project's conversations
// listed for agents; Codex's file citations shown as files; scratch output left out of a reply's deliveries.
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { createApp } from "../src/server/index.js";
import { listSessionsTool, listSpecsTool, readSpecTool } from "../src/server/specs.js";
import { record, Store } from "../src/server/store.js";
import type { Runtime } from "../src/server/types.js";
import { RenderMarkdown } from "../src/web/Message.js";
import { isScratch } from "../src/web/Files.js";
import { remove } from "./here.js";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "rymoux-ux17-")); });
afterEach(async () => { await remove(root); });

test("specs: used for the project, for one conversation or for one message; agents list and read them", async () => {
  const store = new Store(join(root, "data"));
  await store.init();
  const project = join(root, "book");
  await mkdir(project, { recursive: true });
  const prompts: string[] = [];
  const port = 49000 + Math.floor(Math.random() * 900);
  const { app, runner } = await createApp({ store, port, token: "t", factory: (config, emit): Runtime => ({
    alive: true, async start() { return config.id + "-" + Math.random(); }, async cancel() {}, respond() {}, kill() {},
    async prompt(_id, input) { prompts.push(input.text); emit({ type: "text", text: "好" }); return "end_turn"; },
  }) });
  const call = async (path: string, method = "GET", body?: unknown) => (await app.request(path, { method, headers: { host: "127.0.0.1:" + port, cookie: "rymoux=t", "content-type": "application/json" },
    ...(body !== undefined && { body: JSON.stringify(body) }) })).json() as Promise<any>;
  const style = await call("/api/specs", "POST", { name: "写作规范", text: "短句，少从句。" });
  const review = await call("/api/specs", "POST", { name: "审稿清单", text: "先查单位和量纲。" });
  const once = await call("/api/specs", "POST", { name: "引用格式", text: "用作者-年份。" });
  expect((await call("/api/specs", "POST", { name: "写作规范", text: "重复" })).error).toBe("已有同名的规范");
  await call("/api/projects", "PUT", { path: project, specs: [style.id] });
  const a = await store.create({ cwd: project }, "claude");
  const b = await store.create({ cwd: project }, "claude");
  await call(`/api/sessions/${b.id}`, "PATCH", { specs: [review.id] });
  await call(`/api/sessions/${a.id}/turns`, "POST", { text: "写一段", specs: [once.id] });
  await vi.waitFor(() => expect(runner.isRunning(a.id)).toBe(false));
  await call(`/api/sessions/${b.id}/turns`, "POST", { text: "看看" });
  await vi.waitFor(() => expect(runner.isRunning(b.id)).toBe(false));
  const [first, second] = prompts;
  expect(first).toContain("<规范 name=\"写作规范\">\n短句，少从句。");
  expect(first).toContain("这条消息按以下规范处理：\n<规范 name=\"引用格式\">");
  expect(first).not.toContain("审稿清单");
  expect(second).toContain("写作规范");
  expect(second).toContain("<规范 name=\"审稿清单\">");
  expect(second).not.toContain("引用格式");
  expect((await store.messages(a.id))[0].specs).toEqual([once.id]);
  const listed = await listSpecsTool(store, b.id);
  expect(listed.specs.map(({ name, in_use }) => [name, in_use])).toEqual([["写作规范", true], ["审稿清单", true], ["引用格式", false]]);
  expect((await readSpecTool(store, { name: "引用格式" })).text).toBe("用作者-年份。");
  // The project's conversations, for an agent the user let look.
  const elsewhere = await store.create({ cwd: root, title: "别处" }, "claude");
  await store.append(elsewhere.id, record("user", "x"));
  const sessions = await listSessionsTool(store, a.id, {});
  expect(new Set(sessions.sessions.map(({ session_id }) => session_id))).toEqual(new Set([a.id, b.id]));
  expect((await listSessionsTool(store, a.id, { scope: "all" })).sessions.some(({ session_id }) => session_id === elsewhere.id)).toBe(true);
  runner.close();
});

test("a Codex file citation is a file to open; scratch output is not a delivery", () => {
  const html = renderToStaticMarkup(createElement(RenderMarkdown, { text: "PDF 定稿\n\n:codex-file-citation{path=\"/Users/me/book/output/pdf/paper.pdf\" purpose=\"output\"}" }));
  expect(html).toContain('class="file-cite"');
  expect(html).toContain('data-path="/Users/me/book/output/pdf/paper.pdf"');
  expect(html).toContain(">paper.pdf<");
  expect(html).not.toContain("codex-file-citation");
  expect(isScratch("tmp/pdfs/edit1.png")).toBe(true);
  expect(isScratch("output/pdf/paper.pdf")).toBe(false);
});
