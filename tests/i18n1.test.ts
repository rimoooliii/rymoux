// I18N1: the two languages of the interface, what the server says put into English where it is shown, files written in
// the interface language, and the one sentence new conversations get.
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { builtIn, fromBuiltIn, inLanguage, say, sayIn, setLanguage, titled } from "../src/i18n/index.js";
import { english } from "../src/i18n/english.js";
import { fromServer } from "../src/i18n/fromServer.js";
import { exportSession } from "../src/server/export.js";
import { folderGuide } from "../src/server/sessionFolder.js";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import { titleFrom } from "../src/server/title.js";
import type { Runtime } from "../src/server/types.js";
import { quotedText, splitQuoted } from "../src/web/quoted.js";

const han = /[\u3400-\u9fff]/;
afterEach(() => setLanguage("zh"));

test("both languages have the same texts with the same gaps, and the Chinese is what the code says", () => {
  for (const [key, value] of Object.entries({ ...english, ...fromServer })) for (const text of typeof value === "string" ? [value] : value) {
    const gaps = (from: string) => [...new Set(from.match(/\{\w+\}/g))].sort();
    expect(gaps(text), key).toEqual(gaps(key));
    expect(text.trim() || key, key).toBeTruthy();
  }
  expect(say("新会话")).toBe("新会话");
  expect(say("收藏@@动作")).toBe("收藏");
  expect(say("{count} 个文件", { count: 3 })).toBe("3 个文件");
  setLanguage("en");
  expect(say("新会话")).toBe("New conversation");
  expect(say("收藏")).toBe("Collection");
  expect(say("收藏@@动作")).toBe("Add to collection");
  expect([say("{count} 个文件", { count: 1 }), say("{count} 个文件", { count: 3 })]).toEqual(["1 file", "3 files"]);
});

test("npm run check finds no Chinese without its English", () => {
  expect(() => execFileSync(process.execPath, ["--import", "tsx", "scripts/check-text.ts"], { stdio: "pipe" })).not.toThrow();
});

test("what the server says is put into English where it is shown, also inside other texts; the user's own words are left", () => {
  expect(inLanguage("会话不存在")).toBe("会话不存在");
  setLanguage("en");
  expect(inLanguage("会话不存在")).toBe("This conversation does not exist");
  expect(inLanguage("已按下派规则拒绝：rm -rf build（递归删除）")).toBe("Refused under the task’s rules: rm -rf build (Recursive deletion)");
  expect(inLanguage("超过 30 分钟，交给「主力」档接着做")).toBe("Took longer than 30 minutes; the Principal tier carries on");
  expect(inLanguage("3 条观察 · 改了 1 个文件 · 检查通过")).toBe("3 observations · 1 file changed · checks passed");
  expect(inLanguage("PDF 导出失败：Pandoc 转换失败\n! LaTeX Error")).toBe("PDF export failed: Pandoc could not convert it\n! LaTeX Error");
  expect(inLanguage("角动量耦合怎么做")).toBe("角动量耦合怎么做");
  expect([titled("新会话"), titled("设置")]).toEqual(["New conversation", "设置"]);
  expect([builtIn("经济"), builtIn("精读"), fromBuiltIn("Associate"), fromBuiltIn("Close reader")]).toEqual(["Associate", "精读", "经济", "Close reader"]);
});

test("a quoted passage of code is read back whichever language it was quoted in", () => {
  const quote = { text: "return n\n", code: { path: "src/levels.py", from: 10, to: 11 } };
  for (const language of ["zh", "en"] as const) {
    setLanguage(language);
    const { quotes, text } = splitQuoted(quotedText(quote) + "\n\nWhy?");
    expect(quotes).toEqual([{ text: "return n", code: quote.code }]);
    expect(text).toBe("Why?");
  }
});

test("an exported file and its fixed words follow the language; the conversation does not", async () => {
  const session = { id: "x", title: "新会话", runtimeId: "claude", roleId: "general", configChoices: {}, pinnedMessageIds: [], updatedAt: "" };
  const messages = [record("user", "Why is the trace a class function?"), record("assistant", "Because 迹 is cyclic.")];
  const zh = String((await exportSession("md", session, messages, "")).body), en = String((await exportSession("md", session, messages, "", undefined, "en")).body);
  expect(zh).toContain("# 新会话\n\n## 用户");
  expect(en).toContain("# New conversation\n\n## You");
  expect(en).toContain("Because 迹 is cyclic.");
  expect(sayIn("en", "〔图：{label}〕", { label: "a" })).toBe("[Figure: a]");
});

test("English names have room for whole words and nothing Chinese before them; Chinese names are as before", () => {
  expect(titleFrom("What does the character of a representation tell us about its structure?")).toBe("What does the character of a");
  expect(titleFrom("Please explain the Compton cross section")).toBe("Compton cross section");
  expect(titleFrom("> `src/levels.py`:10–11\n> ```py\n> return n\n> ```\n\nWhere does zero come from?")).toBe("Where does zero come from");
  expect(titleFrom("为什么特征标是类函数")).toBe("特征标是类函数");
});

test("new conversations are asked to keep to the user's language, once; those that began before are not", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-i18n1-"));
  const store = new Store(join(root, "data"));
  await store.init();
  const prompts: string[] = [];
  const { runner } = await createApp({ store, port: 46901, token: "t", factory: (config, emit): Runtime => ({
    alive: true, async start() { return "s"; }, async cancel() {}, respond() {}, kill() {},
    async prompt(_id, input) { prompts.push(input.text); emit({ type: "text", text: "ok" }); return "end_turn"; } }) });
  const claude = (await store.settings()).runtimes.find(({ id }) => id === "claude")!, sentence = "语言：回复、会话标题和折叠标题都使用用户消息的语言。";
  const send = async (id: string) => { await runner.start((await store.get(id))!, "hello", claude); await vi.waitFor(() => expect(runner.isRunning(id)).toBe(false)); return prompts.at(-1)!; };
  const fresh = await store.create({}, "claude");
  const first = await send(fresh.id);
  expect(first.split(sentence)).toHaveLength(2);
  expect(await send(fresh.id)).not.toContain(sentence);
  // Fixed on its first turn, before this rule existed: the instructions are the same but for the sentence, and for the
  // conversation's own folder (0.5.32), which it does not have either.
  const ours = folderGuide((await store.get(fresh.id))!.folder!, false);
  expect(first).toContain(ours);
  const earlier = first.replace(sentence, "").replace(ours, "").replace("放到本会话文件夹的 figures/，再在回复中引用。", "放到 figures/out/，再在回复中用 ![说明](figures/out/文件名.svg) 引用。");
  const old = await store.create({}, "claude");
  await store.save({ ...(await store.get(old.id))!, replyRules: { academic: true, figures: true } });
  expect((await send(old.id)).replace(/\s+/g, "")).toBe(earlier.replace(/\s+/g, ""));
  runner.close();
  await runner.settle();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
