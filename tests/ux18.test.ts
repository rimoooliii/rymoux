// UX18: agents save specs into the library (never workers), an update keeps the text before it; Young tableaux are
// drawn; a colour mark written slightly wrong never shows its code.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createApp } from "../src/server/index.js";
import { listSpecs, saveSpec, saveSpecTool } from "../src/server/specs.js";
import { Store } from "../src/server/store.js";
import { displayTitle, titleFrom } from "../src/server/title.js";
import type { Runtime } from "../src/server/types.js";
import { inkMarkdown, inkMarks } from "../src/web/ink.js";
import { RenderMarkdown, splitConventions } from "../src/web/Message.js";
import { specFromFile } from "../src/web/Specs.js";
import { youngTableaux } from "../src/web/tableau.js";
import { remove } from "./here.js";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "rymoux-ux18-")); });
afterEach(async () => { await remove(root); });
const html = (text: string, streaming = false) => renderToStaticMarkup(createElement(RenderMarkdown, { text, streaming }));
const words = (text: string, streaming = false) => html(text, streaming).replace(/<annotation[\s\S]*?<\/annotation>/g, "").replace(/<[^>]+>/g, "");

test("save_spec: a new spec, no silent overwrite, an update that keeps the text before it", async () => {
  const store = new Store(join(root, "data"));
  await store.init();
  expect(await saveSpecTool(store, { name: "论文写作规范", text: "短句。" })).toMatchObject({ saved: "论文写作规范", updated: false });
  await expect(saveSpecTool(store, { name: "论文写作规范", text: "长句。" })).rejects.toThrow("update=true");
  expect((await listSpecs(store))[0]).toMatchObject({ text: "短句。", by: "agent" });
  expect(await saveSpecTool(store, { name: "论文写作规范", text: "长句。", update: true })).toMatchObject({ updated: true });
  const [spec] = await listSpecs(store);
  expect(spec).toMatchObject({ text: "长句。", previous: { text: "短句。" } });
  // The user's own edit takes the authorship back; going back to the text before is an edit like any other.
  await saveSpec(store, { id: spec.id, name: spec.name, text: spec.previous!.text });
  const [restored] = await listSpecs(store);
  expect(restored).toMatchObject({ text: "短句。", previous: { text: "长句。" } });
  expect(restored.by).toBeUndefined();
  await expect(saveSpecTool(store, { name: "空" })).rejects.toThrow("需要内容");
});

test("a Markdown file becomes a spec: named by its front matter, its title or its file name", () => {
  expect(specFromFile("a.md", "---\nname: 审稿清单\ndescription: x\n---\n# 标题\n正文")).toEqual({ name: "审稿清单", text: "# 标题\n正文" });
  expect(specFromFile("SKILL.md", "# 论文写作规范\n\n- 短句")).toEqual({ name: "论文写作规范", text: "# 论文写作规范\n\n- 短句" });
  expect(specFromFile("引用格式.markdown", "\uFEFF用作者-年份。")).toEqual({ name: "引用格式", text: "用作者-年份。" });
});

test("Young tableaux: \\cline arrays, ytableau, \\young and \\yng are drawn as boxes; the reply's own TeX stays for copying", () => {
  const source = "\\begin{array}{|c|c|}\\hline\n1&2\\\\\\hline3\\\\\\cline{1-1}\n\\end{array}";
  const page = html("$$t_1=" + source + "$$");
  expect(page).not.toContain("<mtext>\\cline");
  expect(page.match(/class="stretchy fbox"/g)).toHaveLength(3);
  expect(page.match(/<annotation[^>]*>([\s\S]*?)<\/annotation>/)![1].replace(/&amp;/g, "&")).toContain("\\cline{1-1}");
  const boxes = (tex: string) => (youngTableaux(tex).match(/\\boxed/g) ?? []).length;
  expect(boxes("\\begin{ytableau}1&2&4\\\\3&5\\end{ytableau}")).toBe(5);
  expect(boxes("\\begin{ytableau}\\none&1\\\\2\\end{ytableau}")).toBe(2);
  expect(boxes("\\young(12{10},3)")).toBe(4);
  expect(boxes("\\yng(3,2) + \\ydiagram{1}")).toBe(6);
  expect(boxes("\\begin{array}{|c|c|}\\hline&\\\\\\hline\\\\\\cline{1-1}\\end{array}")).toBe(3);
  for (const tex of ["\\young(12{10},3)", "\\yng(3,2)", "\\begin{ytableau}i_1&\\alpha\\\\ \\end{ytableau}"]) expect(html("$" + tex + "$")).not.toMatch(/katex-error|<mtext>\\/);
  // A table that is not a tableau keeps its layout; an array without partial lines is not touched.
  expect(youngTableaux("\\begin{array}{c|cc}a&b&c\\\\\\cline{2-3}d&e&f\\end{array}")).toBe("\\begin{array}{c|cc}a&b&c\\\\\\hline d&e&f\\end{array}");
  expect(youngTableaux("\\begin{array}{|c|}\\hline1\\\\\\hline\\end{array}")).toBe("\\begin{array}{|c|}\\hline1\\\\\\hline\\end{array}");
});

test("colour marks written slightly wrong are still marks, and never show their code", () => {
  const marked = (text: string) => [...html(text).matchAll(/<span class="ink ink-(\w+)"[^>]*>([^<]*)/g)].map((match) => match[1] + ":" + match[2]);
  expect(marked("原因是: key[必须封闭。]")).toEqual(["key:必须封闭。"]);
  expect(words(": key[一整组构成基。]")).toBe("一整组构成基。");
  expect(words("结论：key[成立]，且::ok[已验证]。")).toBe("结论：成立，且：已验证。");
  expect(html("取 :term[区间 $[0,1)$ 内] 的点")).toMatch(/<span class="ink ink-term"[^>]*>区间/);
  expect(words("取 :term[区间 $[0,1)$ 内] 的点")).not.toContain("term[");
  expect(words("能量 :key[$$E=mc^2$$] 守恒")).not.toContain("key[");
  // Never closed, still arriving, or running over paragraphs: the words stay, the code does not.
  expect(words("还在写 :key[没有写完", true)).toBe("还在写 没有写完");
  expect(words("a :key[第一段\n\n第二段] b")).not.toMatch(/key\[|\]/);
  // Code stays code, and other text is untouched.
  expect(inkMarks("`x: key[0]` 与 monkey[1]、key[2]")).toBe("`x: key[0]` 与 monkey[1]、key[2]");
  expect(inkMarkdown("原因是: key[封闭]", "plain")).toBe("原因是封闭");
});

test("a conversation about a web page is named by its subject: the title line may follow a remark, an address is no name", async () => {
  const store = new Store(join(root, "data"));
  await store.init();
  const port = 48000 + Math.floor(Math.random() * 900);
  const replies = [
    ["我会先核对视频标题和字幕。RYMOUX", "_TITLE", ": 纸飞机为什么能", "飞得更远\n\n这是一期访谈。"],
    ["RYMOUX_TITLE: 康普顿散射推导\n正文"],
    ["`RYMOUX_TITLE:` 是标题标记，R", "ymoux 用它命名。"],
    ["先看网页。RYMOUX_TITLE: 双摆的小角近似"],
  ];
  const { app, runner } = await createApp({ store, port, token: "t", factory: (_config, emit): Runtime => ({
    alive: true, async start() { return "n" + Math.random(); }, async cancel() {}, respond() {}, kill() {},
    async prompt(_id, input) { for (const text of replies[Number(/第(\d)问/.exec(input.text)![1])]) emit({ type: "text", text }); return "end_turn"; },
  }) });
  const ask = async (index: number, text: string) => {
    const meta = await store.create({}, "claude");
    await app.request(`/api/sessions/${meta.id}/turns`, { method: "POST", headers: { host: "127.0.0.1:" + port, cookie: "rymoux=t", "content-type": "application/json" }, body: JSON.stringify({ text: `${text} 第${index}问` }) });
    await vi.waitFor(async () => { expect(runner.isRunning(meta.id)).toBe(false); expect((await store.messages(meta.id)).at(-1)?.role).toBe("assistant"); });
    return [(await store.get(meta.id))!.title, (await store.messages(meta.id)).at(-1)!.content];
  };
  expect(await ask(0, "https://www.youtube.com/watch?v=x 总结视频内容")).toEqual(["纸飞机为什么能飞得更远", "我会先核对视频标题和字幕。\n\n这是一期访谈。"]);
  expect(await ask(1, "推导")).toEqual(["康普顿散射推导", "正文"]);
  expect((await ask(2, "标记是什么"))[1]).toBe("`RYMOUX_TITLE:` 是标题标记，Rymoux 用它命名。");
  expect(await ask(3, "https://arxiv.org/abs/1")).toEqual(["双摆的小角近似", "先看网页。"]);
  // Without a title from the model, the address is left out.
  expect(titleFrom("https://www.youtube.com/watch?v=abcdefghijk。 总结视频内容，")).toBe("视频内容总结");
  expect(titleFrom("https://arxiv.org/abs/2401.01234")).toBe("arxiv.org 网页");
  expect(displayTitle({ title: "https://www.yout" } as never, "https://www.youtube.com/watch?v=1。 总结视频内容")).toBe("视频内容总结");
  // An older reply that kept its title line does not show it.
  expect(splitConventions("先看字幕。RYMOUX_TITLE: 某标题\n\n正文").body).toBe("先看字幕。\n\n\n正文");
});
