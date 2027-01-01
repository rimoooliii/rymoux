// STEER1: a message written while a reply is running breaks it off and is answered next. The content is made up.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { Runner } from "../src/server/runner.js";
import { Store } from "../src/server/store.js";
import type { RunEvent, Runtime } from "../src/server/types.js";
import { toolRunning } from "../src/web/cutIn.js";

const note = "你的上一条回复进行到一半";
async function setUp() {
  const root = await mkdtemp(join(tmpdir(), "rymoux-steer1-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const store = new Store(root), asked: string[] = [];
  await store.init();
  let end: ((how: string) => void) | undefined, say: (event: RunEvent) => void = () => {};
  const runner = new Runner(store, (_config, emit): Runtime => {
    say = emit;
    return { alive: true, async start() { return "native"; }, async cancel() { end?.("cancelled"); }, respond() {}, kill() {},
      async prompt(_id, { text }) { asked.push(text); return new Promise((resolve) => { end = resolve; }); } };
  });
  const session = await store.create({ title: "天气小程序" }, "codex"), config = (await store.settings()).runtimes.find(({ id }) => id === "codex")!;
  /** Sends and waits until the agent is at it. */
  const send = async (text: string) => { const before = asked.length; await runner.start((await store.get(session.id))!, text, config); await expect.poll(() => asked.length).toBe(before + 1); };
  return { store, runner, session, asked, send, say: (text: string) => say({ type: "text", text }), end: (how: string) => end!(how), replies: async () => (await store.messages(session.id)).filter(({ role }) => role === "assistant") };
}

test("the reply ends where it was, and the agent is told what became of it", async () => {
  const { runner, session, asked, send, say, end, replies } = await setUp();
  await send("写七天天气页");
  say("先搭页面，再");
  await runner.stopAndWait(session.id, true);
  expect(runner.isRunning(session.id)).toBe(false);
  expect(await replies()).toMatchObject([{ content: "先搭页面，再", status: "cancelled", cut: true }]);
  await send("图标用 SVG");
  const request = asked[1].slice(asked[1].indexOf("<request>"));
  expect(request).toContain(note); expect(request).toContain("再把没做完的接着做完");
  expect(request.indexOf(note)).toBeLessThan(request.indexOf("图标用 SVG"));
  end("end_turn"); await runner.settle();
  // Said once: the reply to it went to its end.
  await send("好了吗");
  expect(asked[2].slice(asked[2].indexOf("<request>"))).not.toContain(note);
  end("end_turn"); await runner.settle();
  expect((await replies()).map(({ cut }) => cut)).toEqual([true, undefined, undefined]);
});

test("a plain stop is no such message, and a reply that had just ended was not broken off", async () => {
  const { runner, session, asked, send, end, replies } = await setUp();
  await send("写七天天气页");
  await runner.stopAndWait(session.id);
  await send("换个话题");
  expect(asked[1]).not.toContain(note);
  const cut = (end("end_turn"), runner.stopAndWait(session.id, true));
  await cut;
  await runner.stopAndWait(session.id, true); // nothing is running
  expect((await replies()).map(({ status, cut }) => [status, cut])).toEqual([["cancelled", undefined], ["complete", undefined]]);
});

test("a running tool is waited for; one that asks the user, thinking and writing are not", () => {
  const tool = (status: string) => ({ id: status, title: "npm test", status }), ask = { requestId: "1", title: "npm install", options: [] };
  for (const status of ["in_progress", "inProgress", "pending"]) expect(toolRunning({ tools: [tool("completed"), tool(status)], permissions: [] })).toBe(true);
  for (const status of ["completed", "failed", "declined"]) expect(toolRunning({ tools: [tool(status)], permissions: [] })).toBe(false);
  expect(toolRunning({ tools: [], permissions: [] })).toBe(false);
  expect(toolRunning({ tools: [tool("pending")], permissions: [ask] })).toBe(false);
});
