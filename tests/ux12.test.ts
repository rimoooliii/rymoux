import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";

const headers = { host: "127.0.0.1:4317", cookie: "rymoux=" + randomBytes(16).toString("hex"), "content-type": "application/json" };
let root: string, path: string, store: Store, server: Awaited<ReturnType<typeof createApp>>;
let main: string, side: string;
const request = (route: string, data?: object) => server.app.request("/api/" + route, {
  headers, method: data ? "POST" : "GET", body: data && JSON.stringify(data),
});
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "rymoux-ux12-")));
  path = join(root, "book");
  await mkdir(path);
  await writeFile(join(path, "AGENTS.md"), "手写规则");
  store = new Store(join(root, "data"));
  server = await createApp({ store, port: 4317, token: headers.cookie.slice(7), factory: (_, emit) => ({
    alive: true, options: [], start: async () => "local", kill() {}, cancel: async () => {}, respond() {},
    async prompt() { emit({ type: "text", text: "回复" }); return "end_turn"; },
  }) });
  main = (await store.create({ title: "物理", cwd: path }, "google")).id;
  side = (await store.create({ title: "数学", cwd: path, parentId: main }, "google")).id;
  await store.append(main, record("user", "群表示 Alpha"));
  await store.append(side, record("assistant", "不可约表示 Alpha", { sentContext: "hidden" }));
});
afterEach(async () => { server.runner.close(); await rm(root, { recursive: true }); });

test("all visible history is searched, grouped by conversation, and links to its own side tab", async () => {
  const match = await (await request("search?q=alpha")).json();
  expect(match).toMatchObject({ messages: 2, sessions: 2 });
  const message = (await store.messages(side))[0];
  expect(match.groups).toContainEqual(expect.objectContaining({ sessionId: side, parentId: main, total: 1,
    hits: [expect.objectContaining({ messageId: message.id, excerpt: [{ text: "不可约表示 " }, { text: "Alpha", hit: true }] })] }));
  expect((await (await request("search?q=hidden")).json()).messages).toBe(0);
  await store.supersede(side, [message.id]);
  expect((await (await request("search?q=alpha")).json()).messages).toBe(1);
  // Many messages in one conversation: a few at first, every one of them when it is opened up.
  for (let i=0; i<61; i++) await store.append(main, record("user", "关键词" + i));
  const [group] = (await (await request("search?q=" + encodeURIComponent("关键词"))).json()).groups;
  expect(group).toMatchObject({ sessionId: main, total: 61 });
  expect(group.hits).toHaveLength(3);
  expect((await (await request("search?q=" + encodeURIComponent("关键词") + "&session=" + main)).json()).groups[0].hits).toHaveLength(61);
  // Many conversations: page by page.
  for (let i=0; i<21; i++) await store.append((await store.create({ cwd: path }, "google")).id, record("user", "分页词"));
  const page = async (offset: number) => (await (await request("search?q=" + encodeURIComponent("分页词") + "&offset=" + offset)).json());
  const [one, two] = [await page(0), await page(20)];
  expect([one.sessions, one.groups.length, two.groups.length]).toEqual([21, 20, 1]);
  expect(new Set([...one.groups, ...two.groups].map((g: { sessionId: string }) => g.sessionId)).size).toBe(21);
});

test("knowledge cards keep relative links, local PNG, provenance and external edits", async () => {
  const messageId = (await store.messages(side))[0].id;
  const source = { sessionId: side, messageId, topic: "群表示", title: "表示", kind: "公式", text: "$A^2=I$", verified: false, tags: ["群论"], links: [] };
  const { id } = await (await request("knowledge", source)).json();
  const file = join(root,"data","knowledge",id + ".md");
  const markdown = await readFile(file, "utf8");
  expect(markdown).toContain("rymoux://message/" + side + "/" + messageId);
  expect(markdown).toContain("#群论");
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const next = await (await request("knowledge", { ...source, png, kind: "图片", verified: true, links: [id] })).json();
  const image = await readFile(join(root,"data","knowledge",next.id+".md"),"utf8");
  expect(image).toContain("](" + id + ".md)");
  expect(image).toContain("](" + next.id + ".png)");
  expect((await request("knowledge/" + next.id + "/image")).headers.get("content-type")).toBe("image/png");
  const card = (await (await request("knowledge")).json()).cards.find((c:{id:string})=>c.id===id);
  await writeFile(file, markdown + "外部修改");
  expect((await request("knowledge", { ...card, verified:true })).status).toBe(400);
  expect((await readFile(file,"utf8"))).toContain("外部修改");
  expect((await request("knowledge", { ...source, links:["../a"] })).status).toBe(400);
  expect((await request("knowledge", { ...source, messageId:main })).status).toBe(400);
});
