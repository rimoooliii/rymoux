// UX19: words separated by spaces, one matching for the page and the agents, excerpts without Markdown or TeX source,
// collected cards among the results; a card taken back; the third turn names the conversation again; shortcuts; the
// retired summarising routes are gone.
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { searchHistory } from "../src/server/historyTools.js";
import { createApp } from "../src/server/index.js";
import { library, writeCard } from "../src/server/knowledge.js";
import { matchMessage, searchTerms } from "../src/server/match.js";
import { searchAll, type Piece } from "../src/server/search.js";
import { record, Store } from "../src/server/store.js";
import type { SessionSummary } from "../src/server/types.js";
import { neighbour, shortcutFor } from "../src/web/shortcuts.js";
import { remove } from "./here.js";

let root: string, store: Store;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "rymoux-ux19-")); store = new Store(join(root, "data")); await store.init(); });
afterEach(async () => { await remove(root); });
const read = (pieces: Piece[]) => pieces.map(({ text, tex }) => text ?? "⟨" + tex + "⟩").join("");
const marked = (pieces: Piece[]) => pieces.filter(({ hit }) => hit).map(({ text, tex }) => text ?? tex);

test("a query splits at spaces, but the spaces inside a formula do not split it", () => {
  const words = (query: string) => searchTerms(query).map(({ value, tex }) => (tex ? "TeX " : "") + value);
  expect(words("群论 特征标")).toEqual(["群论", "特征标"]);
  expect(words("  Schur　Lemma ")).toEqual(["schur", "lemma"]);
  expect(words("\\frac{a}{b} + c^2")).toEqual(["TeX \\frac{a}{b}+c^2"]);
  expect(words("能量 E = m c^2 推导")).toEqual(["能量", "TeX E=mc^2", "推导"]);
  expect(words("$\\chi_V (g)$ 群论")).toEqual(["TeX \\chi_V(g)", "群论"]);
  expect(words("")).toEqual([]);
  expect(words("$")).toEqual([]);
  // Every word in the message or the title, at least one of them in the message.
  const terms = searchTerms("群论 特征标");
  expect(matchMessage(terms, "特征标是迹", "群论入门")).toHaveLength(1);
  expect(matchMessage(terms, "群论里的特征标", "别的")).toHaveLength(2);
  expect(matchMessage(terms, "特征标是迹", "别的")).toBeUndefined();
  expect(matchMessage(terms, "你好", "群论特征标")).toBeUndefined();
});

test("the page and search_history find the same messages; a title that holds every word finds its conversation", async () => {
  const main = await store.create({ title: "群论入门", cwd: root }, "claude");
  const other = await store.create({ title: "量子力学", cwd: root }, "claude");
  const named = await store.create({ title: "群论与特征标", cwd: root }, "claude");
  await store.append(main.id, record("user", "**特征标**怎么算？"));
  await store.append(main.id, record("assistant", "先看共轭类。"));
  await store.append(main.id, record("assistant", "特征标满足 $\\chi(g) = \\mathrm{tr}\\, D(g)$。"));
  await store.append(other.id, record("user", "特征标和自旋"));
  await store.append(named.id, record("user", "开始吧"));
  for (const query of ["群论 特征标", "特征标 群论", "特征标", "群论 \\chi(g)=\\mathrm{tr}\\,D(g)", "没有的词 特征标"]) {
    const page = await searchAll(store, query);
    const tool = await searchHistory(store, main.id, { query, limit: 20 });
    expect(tool.hits.flatMap(({ message_id }) => message_id ?? []).sort()).toEqual(page.groups.flatMap(({ hits }) => hits.map(({ messageId }) => messageId)).sort());
    expect(new Set(tool.hits.map(({ session_id }) => session_id))).toEqual(new Set(page.groups.map(({ sessionId }) => sessionId)));
  }
  const both = await searchAll(store, "群论 特征标");
  expect(both).toMatchObject({ messages: 2, sessions: 2 });
  expect(both.groups.find(({ sessionId }) => sessionId === named.id)).toMatchObject({ total: 0, hits: [] });
  expect(marked(both.groups.find(({ sessionId }) => sessionId === main.id)!.title)).toEqual(["群论"]);
});

test("excerpts show words, not Markdown or TeX; a formula is a piece of its own", async () => {
  const { id } = await store.create({ title: "讲义" }, "claude");
  await store.append(id, record("assistant", [
    "## 群论的 **特征标**", "", ":::detail[特征标 $\\chi_V(g)$ 是 :key[迹]]", "| 类 | 值 |", "|---|---|", "| `e` | [维数](https://example.com/a) |", ":::",
    "", "\\[ \\chi(g) = \\sum_i D_{ii}(g) \\]", "", ":remember[用中文]",
  ].join("\n")));
  const excerpt = (await searchAll(store, "群论 特征标")).groups[0].hits[0].excerpt;
  expect(read(excerpt)).toContain("群论的 特征标");
  expect(excerpt).toContainEqual({ tex: "\\chi_V(g)" });
  expect(marked(excerpt)).toEqual(["群论", "特征标", "特征标"]);
  const text = excerpt.map(({ text }) => text ?? "").join("");
  expect(text).not.toMatch(/[*#|$\\`]|:::|:key|remember|https?:/);
  // A formula found by its source is marked as a whole.
  const formula = (await searchAll(store, "\\chi(g)=\\sum_i D_{ii}")).groups[0].hits[0].excerpt;
  expect(marked(formula)).toEqual(["\\chi(g) = \\sum_i D_{ii}(g)"]);
  // Words far apart: a passage around each.
  const far = await store.create({ title: "长文" }, "claude");
  await store.append(far.id, record("user", "甲词" + "，中间很多字".repeat(60) + "乙词"));
  expect(read((await searchAll(store, "甲词 乙词")).groups[0].hits[0].excerpt)).toMatch(/^甲词.{30,60} … .+乙词$/);
});

test("collected cards are found, said to be cards and whether checked, by the page and by search_history in its scope", async () => {
  const main = await store.create({ title: "群论入门", cwd: root }, "claude");
  const elsewhere = await store.create({ title: "别处" }, "claude");
  const message = record("user", "正文"), far = record("user", "正文");
  await store.append(main.id, message); await store.append(elsewhere.id, far);
  const card = { kind: "文字" as const, topic: "表示论", tags: ["复习"], links: [] };
  const checked = await writeCard(store, { ...card, sessionId: main.id, messageId: message.id, title: "正交关系", text: "**特征标**正交：$\\langle\\chi,\\chi\\rangle=1$", verified: true });
  const unchecked = await writeCard(store, { ...card, sessionId: elsewhere.id, messageId: far.id, title: "群论的特征标表", text: "行是表示", verified: false });
  const { cards } = await searchAll(store, "群论 特征标");
  expect(new Map(cards.map(({ id, verified }) => [id, verified]))).toEqual(new Map([[checked.id, true], [unchecked.id, false]]));
  expect(read(cards.find(({ id }) => id === checked.id)!.excerpt)).toBe("特征标正交：⟨\\langle\\chi,\\chi\\rangle=1⟩");
  const project = await searchHistory(store, main.id, { query: "群论 特征标" });
  expect(project.cards).toEqual([expect.objectContaining({ card: "正交关系", checked: "已核对", session_id: main.id, message_id: message.id })]);
  expect((await searchHistory(store, main.id, { query: "群论 特征标", scope: "all" })).cards?.map(({ checked }) => checked).sort()).toEqual(["已核对", "未核对"].sort());
});

test("撤销 takes back the card just collected with its picture; a card changed since stays", async () => {
  const { app, runner } = await createApp({ store, port: 4317, token: "t" });
  const call = (path: string, method: string, body?: object) => app.request("/api/knowledge" + path, { method, body: body && JSON.stringify(body),
    headers: { host: "127.0.0.1:4317", cookie: "rymoux=t", "content-type": "application/json" } });
  const { id: sessionId } = await store.create({ title: "图" }, "claude");
  const message = record("user", "一张图");
  await store.append(sessionId, message);
  const input = { sessionId, messageId: message.id, kind: "图片", title: "图", topic: "", tags: [], links: [], verified: false, text: "",
    png: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=" };
  const first = await (await call("", "POST", input)).json();
  expect((await call("/" + first.id + "?hash=" + first.hash, "DELETE")).status).toBe(200);
  expect((await library(store)).cards).toEqual([]);
  await expect(access(join(store.root, "knowledge", first.id + ".png"))).rejects.toMatchObject({ code: "ENOENT" });
  const second = await (await call("", "POST", input)).json();
  const [card] = (await library(store)).cards;
  await writeCard(store, { ...card, topic: "补上主题" });
  expect((await call("/" + second.id + "?hash=" + second.hash, "DELETE")).status).toBe(400);
  expect((await library(store)).cards).toHaveLength(1);
  runner.close();
});

test("the third turn names the conversation again within its own reply, once; a name the user gave stays", async () => {
  const prompts: string[] = [];
  let reply = "";
  const { app, runner } = await createApp({ store, port: 4317, token: "t", factory: (_, emit) => ({
    alive: true, start: async () => "native", restore: async () => true, cancel: async () => {}, kill() {}, respond() {},
    async prompt(_id, input) { prompts.push(input.text); emit({ type: "text", text: reply }); return "end_turn"; },
  }) });
  const call = (path: string, method: string, body: object) => app.request("/api/sessions/" + path, { method, body: JSON.stringify(body),
    headers: { host: "127.0.0.1:4317", cookie: "rymoux=t", "content-type": "application/json" } });
  const turn = async (id: string, text: string, answer: string) => {
    reply = answer;
    expect((await call(id + "/turns", "POST", { text })).status).toBe(202);
    await runner.settle();
    return { title: (await store.get(id))!.title, asked: prompts.at(-1)!.includes("RYMOUX_TITLE:"), content: (await store.messages(id)).at(-1)!.content };
  };
  const a = (await store.create({}, "claude")).id;
  expect(await turn(a, "你好", "RYMOUX_TITLE: 你好\n你好！")).toEqual({ title: "你好", asked: true, content: "你好！" });
  expect(await turn(a, "讲讲特征标", "好的")).toEqual({ title: "你好", asked: false, content: "好的" });
  // A background report is not a turn of the user's.
  await store.append(a, record("user", "报告", { origin: "delegation" }));
  // The model may leave the title out: the next turn asks again.
  expect(await turn(a, "正交关系呢", "忘了写")).toEqual({ title: "你好", asked: true, content: "忘了写" });
  expect(prompts.at(-1)).toContain("现在的名字是「你好」");
  const calls = prompts.length;
  expect(await turn(a, "再讲", "RYMOUX_TITLE: 群表示特征标正交关系\n正文")).toEqual({ title: "群表示特征标正交关系", asked: true, content: "正文" });
  expect(prompts).toHaveLength(calls + 1);
  expect(await turn(a, "继续", "第五轮")).toEqual({ title: "群表示特征标正交关系", asked: false, content: "第五轮" });
  const b = (await store.create({}, "claude")).id;
  await turn(b, "你好", "RYMOUX_TITLE: 你好\n你好！");
  await call(b, "PATCH", { title: "我起的名字" });
  await turn(b, "二", "二");
  expect(await turn(b, "三", "三")).toEqual({ title: "我起的名字", asked: false, content: "三" });
  runner.close();
});

test("shortcuts: the Claude app's keys, and the sessions in the sidebar's order", () => {
  const press = (key: string, held = "", code = "") => shortcutFor({ key, code, metaKey: held.includes("⌘"), ctrlKey: held.includes("⌃"), shiftKey: held.includes("⇧"), altKey: held.includes("⌥") });
  expect([press("b", "⌘"), press(".", "⌘"), press("A", "⌘⇧"), press("k", "⌘"), press(";", "⌘"), press("D", "⌘⇧")]).toEqual(["sidebar", "side", "side", "search", "sideChat", "changes"]);
  expect([press("}", "⌘⇧", "BracketRight"), press("{", "⌘⇧", "BracketLeft"), press("Tab", "⌃"), press("Tab", "⌃⇧")]).toEqual(["next", "previous", "next", "previous"]);
  expect([press("b"), press("."), press("b", "⌃"), press("b", "⌘⌥"), press("b", "⌘⇧"), press("m", "⌘⇧")]).toEqual(Array(6).fill(undefined));
  expect([press("j", "⌘"), press("J", "⌘⇧"), press("`", "⌃", "Backquote"), press("`", "⌘", "Backquote")]).toEqual(["code", "main", "terminal", undefined]);
  const session = (id: string, extra: Partial<SessionSummary> = {}) => ({ id, empty: false, ...extra }) as SessionSummary;
  const sessions = [session("loose"), session("book", { projectPath: "/book" }), session("new", { empty: true }), session("pin", { pinned: true })];
  const projects = [{ path: "/book", name: "book", order: 0, collapsed: false }];
  const walk = (step: 1 | -1, from?: string) => neighbour(step, from, sessions, projects);
  expect([walk(1, "pin"), walk(1, "book"), walk(1, "loose"), walk(-1, "pin"), walk(1), walk(-1)]).toEqual(["book", "loose", "pin", "loose", "pin", "loose"]);
  expect(neighbour(1, undefined, [], [])).toBeUndefined();
});

test("the retired summarising routes are gone; existing memory stays readable", async () => {
  const { app, runner } = await createApp({ store, port: 4317, token: "t" });
  const headers = { host: "127.0.0.1:4317", cookie: "rymoux=t", "content-type": "application/json" };
  for (const path of ["/preview", "/generate"]) expect((await app.request("/api/projects/memory/history" + path, { method: "POST", headers, body: "{}" })).status).toBe(404);
  expect((await app.request("/api/projects/memory/history?path=/", { headers })).status).toBe(404);
  runner.close();
});
