import { system } from "../src/system/index.js";
import { mkdir, writeFile, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import { titleFrom } from "../src/server/title.js";
import { writeTranscript } from "../src/server/conversation.js";
import { remove } from "./here.js";

test("automatic titles put the topic first in questions, quotations and worker tasks", () => {
  expect(titleFrom("> 请帮我核对狄拉克方程\n\n为什么？")).toBe("狄拉克方程核对");
  expect(titleFrom("#d8 · 检查引用格式")).toBe("引用格式检查");
  expect(titleFrom("如何证明群的同态定理？")).toBe("群的同态定理证明");
  expect(titleFrom("对称性与守恒律")).toBe("对称性与守恒律");
  expect(titleFrom("分析力学基础")).toBe("分析力学基础");
  expect(titleFrom("计算机视觉")).toBe("计算机视觉");
  expect(titleFrom("分析相对论的基本原理与经典力学的联系及应用场景").length).toBeLessThanOrEqual(16);
});

test("deletion removes a single message, prior agent context, pins, search hits and transcript copies across restarts", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "rymoux-history-")));
  const store = new Store(join(root, "data"));
  const prompts: string[] = [];
  const starts: string[] = [];
  const { app, runner } = await createApp({ store, port: 4317, token: "fixture", factory: (_, emit) => ({
    alive: true, start: async () => { const id = randomUUID(); starts.push(id); return id; },
    cancel: async () => {}, kill() {}, respond() {},
    async prompt(id, input) {
      prompts.push(JSON.stringify({ id, input }));
      if (input.text.includes("RYMOUX_TITLE:")) emit({ type: "text", text: "RYMOUX_TITLE: 请解释群表示\n" });
      emit({ type: "text", text: "保留结论" });
      return "end_turn";
    },
  }) });
  const call = async (path: string, method = "GET", data?: object) => app.request("/api/sessions" + path, {
    method, headers: { host: "127.0.0.1:4317", cookie: "rymoux=fixture", "content-type": "application/json" },
    body: data && JSON.stringify(data),
  });
  try {
    const main = await store.create({ cwd: root }, "google");
    const side = await store.create({ cwd: root, parentId: main.id }, "google");
    const turn = async (id: string, text: string) => {
      expect((await call("/" + id + "/turns", "POST", { text })).status).toBe(202);
      await runner.settle();
    };
    const unique = "删除样本" + randomUUID();
    await turn(main.id, unique);
    await turn(side.id, "核验群表示");
    expect((await store.get(side.id))?.title).toBe("群表示解释");
    expect(prompts.at(-1)).toContain(unique);
    const first = (await store.messages(main.id))[0];
    await call("/" + main.id, "PATCH", { pin: first.id });
    await store.append(main.id, record("user", "后续问题"));
    await store.append(main.id, record("assistant", "后续结论", { sentContext: unique }));
    // A legacy transcript may still exist. Deleted text must also leave that copy.
    if (system.sessionFolders) {
      await mkdir(join(root,".rymoux","conversations"),{recursive:true});
      await writeFile(join(root,".rymoux","conversations",main.id+".md"), unique);
    }
    const route = "/" + main.id + "/messages/" + first.id;
    expect((await call(route, "DELETE")).status).toBe(200);
    expect((await call(route, "DELETE")).status).toBe(404);
    expect((await store.get(main.id))?.pinnedMessageIds).toEqual([]);
    for (const id of [main.id, side.id]) {
      expect((await store.get(id))?.bindings).toEqual({});
      expect(await readFile(join(store.sessionDir(id), "messages.jsonl"), "utf8")).not.toContain(unique);
    }
    const transcript = await readFile(join(root, ".rymoux", "conversations", main.id + ".md"), "utf8");
    expect(transcript).not.toContain(unique);
    expect(transcript).toContain("后续问题");
    expect(await store.summaries(unique)).toEqual([]);
    const cold = new Store(store.root);
    await cold.init();
    expect(await cold.summaries(unique)).toEqual([]);
    expect((await cold.messages(main.id)).map(m => m.content)).toEqual(["保留结论", "后续问题", "后续结论"]);
    prompts.length = 0;
    await turn(side.id, "继续验证");
    await turn(main.id, "补充推导");
    expect(starts).toHaveLength(4);
    await call("/" + main.id, "PATCH", { runtimeId: "deepseek" });
    await turn(main.id, "换模型");
    expect(prompts).toHaveLength(3);
    expect(prompts.join("")).not.toContain(unique);
    expect(prompts.at(-1)).toContain("后续问题");
    const last = (await store.messages(side.id)).at(-1)!;
    expect((await call("/" + side.id + "/messages/" + last.id, "DELETE")).status).toBe(200);
    expect((await store.messages(side.id)).some(m => m.id === last.id)).toBe(false);
    const manual = await store.create({ title: "请保留原名", cwd: root }, "google");
    const one = record("user", "单条");
    await store.append(manual.id, one);
    await writeTranscript(manual, [one], {}, {});
    expect((await call("/" + manual.id + "/messages/" + one.id, "DELETE")).status).toBe(200);
    expect((await store.get(manual.id))?.title).toBe("请保留原名");
    expect(await store.messages(manual.id)).toEqual([]);
  } finally { runner.close(); await remove(root); }
});
