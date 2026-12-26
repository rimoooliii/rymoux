import { mkdtemp, readdir, appendFile, stat, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { AcpRuntime, mapUpdate } from "../src/server/acp.js";
import { createApp, watchNotices } from "../src/server/index.js";
import { Conflict, Runner } from "../src/server/runner.js";
import { record, Store } from "../src/server/store.js";
import { repository, remove, waitForAgent } from "./here.js";

const config = { id: "google", label: "Fake", kind: "acp" as const,
  command: process.execPath, args: ["--import", import.meta.resolve("tsx"), repository("tests/fake-agent.ts")] };
let store: Store;
let root: string;
let runner: Runner;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "rymoux-test-"));
  store = new Store(root);
  await store.init();
  runner = new Runner(store, (settings, emit) => new AcpRuntime(settings, emit), 120);
});
afterEach(async () => {
  runner.close();
  await remove(root);
});

test("native notices distinguish waiting, resolution, completion, failure and cancellation, named by session", async () => {
  const session = await store.create({}, "google");
  const states: string[] = [];
  const labels: string[] = [];
  const stop = watchNotices(runner, store, (id, state, label) => { expect(id).toBe(session.id); states.push(state); labels.push(label); });
  await runner.start(session, "permission", config);
  await waitForAgent(runner, session.id, "permission");
  await vi.waitFor(() => expect(states).toEqual(["start", "permission"]));
  expect(labels[1]).toBe((await store.get(session.id))!.title);
  runner.respond(session.id, runner.snapshot(session.id)!.permissions[0].requestId, "a");
  await runner.settle();
  await vi.waitFor(() => expect(states).toEqual(["start", "permission", "clear", "complete"]));
  await store.save({ ...(await store.get(session.id))!, title: "量子线路与容错复习", titleLocked: true });
  await runner.start(session, "cancel", config);
  await waitForAgent(runner, session.id, "text");
  expect(runner.snapshot(session.id)?.text).toContain("native-");
  await runner.stopAndWait(session.id);
  await vi.waitFor(() => expect(states.slice(4)).toEqual(["start", "clear"]));
  await runner.start(session, "exit", config);
  await runner.settle();
  await vi.waitFor(() => expect(states.slice(6)).toEqual(["start", "failed"]));
  expect(labels.at(-1)).toBe("量子线路与容错复习");
  stop();
});

test("notices use the session title, which a first question already provides", async () => {
  const session = await store.create({}, "google");
  const labels: string[] = [];
  const stop = watchNotices(runner, store, (_id, state, label) => { if (state === "permission") labels.push(label); });
  process.env.RYMOUX_FAKE_BEHAVIOR = "permission";
  try {
    await runner.start(session, "请用九比特  Shor 码解释比特翻转和相位翻转如何同时被纠正，并画出线路图", config);
    await waitForAgent(runner, session.id, "permission");
    await vi.waitFor(() => expect(labels).toHaveLength(1));
  } finally { delete process.env.RYMOUX_FAKE_BEHAVIOR; }
  const { title } = (await store.get(session.id))!;
  expect(title).not.toBe("新会话");
  expect(labels[0]).toBe(title);
  expect(labels[0]).toContain("Shor");
  runner.respond(session.id, runner.snapshot(session.id)!.permissions[0].requestId, "a");
  await runner.settle();
  stop();
});

test("a pending main approval stays visible while a side turn runs independently", async () => {
  const main = await store.create({}, config.id);
  const side = await store.create({ parentId: main.id }, config.id);
  await runner.start(main, "permission", config);
  await waitForAgent(runner, main.id, "permission");
  expect(runner.activity()[main.id]?.state).toBe("permission");
  await runner.start(side, "cancel", config);
  await waitForAgent(runner, side.id, "text");
  expect(runner.snapshot(side.id)?.text).toContain("native-");
  expect(runner.activity()).toMatchObject({ [main.id]: { state: "permission" }, [side.id]: { state: "running", parentId: main.id } });
  runner.respond(main.id, runner.snapshot(main.id)!.permissions[0].requestId, "r");
  await runner.finished(main.id);
  expect(runner.snapshot(main.id)).toBeUndefined();
  expect(runner.activity()[side.id]?.state).toBe("running");
  await runner.stopAndWait(side.id);
  expect(runner.activity()).toEqual({});
  expect((await store.messages(side.id)).at(-1)?.status).toBe("cancelled");
});

test("maps unmodified Antigravity ACP replay messages", async () => {
  const raw = await readFile(new URL("../fixtures/acp/google.ndjson", import.meta.url), "utf8");
  const events = raw.trim().split("\n").flatMap((line) => {
    const packet = JSON.parse(line) as { method?: string; params?: { update: SessionUpdate } };
    return packet.method === "session/update" && packet.params ? [mapUpdate(packet.params.update)] : [];
  });
  expect(events.some((event) => event?.type === "tool")).toBe(true);
  expect(events.some((event) => event?.type === "config")).toBe(true);
  expect(events.flatMap((event) => event?.type === "text" ? [event.text] : []).join("")).toContain("RULES-LOADED-7731");
});

test("persists history and truncates only the torn final JSONL record", async () => {
  const session = await store.create({}, "google");
  const message = record("user", "测试");
  await store.append(session.id, message);
  await appendFile(join(store.sessionDir(session.id), "messages.jsonl"), '{"partial":');
  expect(await store.messages(session.id)).toEqual([message]);
  await store.append(session.id, record("assistant", "ok"));
  expect(await store.messages(session.id)).toHaveLength(2);
  if (process.platform !== "win32") {
    expect((await stat(store.root)).mode & 0o777).toBe(0o700);
    expect((await stat(join(store.sessionDir(session.id), "messages.jsonl"))).mode & 0o777).toBe(0o600);
  }
});

test("streams, denies and allows permission, and reuses the same native session", async () => {
  const session = await store.create({}, "google");
  for (const choice of ["r", "a"]) {
    await runner.start(session, "permission", config);
    await expect(runner.start(session, "other", config)).rejects.toBeInstanceOf(Conflict);
    await waitForAgent(runner, session.id, "permission");
    expect(runner.snapshot(session.id)?.permissions).toHaveLength(1);
    const request = runner.snapshot(session.id)!.permissions[0];
    expect(runner.respond(session.id, request.requestId, "invalid")).toBe(false);
    expect(runner.respond(session.id, request.requestId, choice)).toBe(true);
    await runner.settle();
    expect((await store.messages(session.id)).at(-1)).toMatchObject({ content: "native-1:" + choice + "done", status: "complete" });
  }
});

test("confirmed cancellation keeps the running native session", async () => {
  const session = await store.create({}, "google");
  await runner.start(session, "cancel", config);
  await waitForAgent(runner, session.id, "text");
  expect(runner.snapshot(session.id)?.text).toBe("native-1:");
  await runner.stop(session.id);
  await runner.settle();
  const before = (await store.messages(session.id)).at(-1);
  expect(before).toMatchObject({ status: "cancelled", content: "native-1:" });
  await runner.start(session, "normal", config);
  await runner.settle();
  expect((await store.messages(session.id)).at(-1)?.content).toBe("native-1:done");
});

test("two main chats on the same Agent keep permissions, streams and cancellation separate", async () => {
  const a = await store.create({}, config.id);
  const b = await store.create({}, config.id);
  await runner.start(a, "permission", config);
  await waitForAgent(runner, a.id, "permission");
  expect(runner.snapshot(a.id)?.permissions).toHaveLength(1);
  await runner.start(b, "cancel", config);
  await waitForAgent(runner, b.id, "text");
  expect(runner.snapshot(b.id)?.text).toContain("native-");
  expect(runner.activity()).toMatchObject({ [a.id]: { state: "permission" }, [b.id]: { state: "running" } });
  const request = runner.snapshot(a.id)!.permissions[0];
  expect(runner.respond(b.id, request.requestId, "a")).toBe(false);
  await runner.stopAndWait(b.id);
  expect((await store.messages(b.id)).at(-1)?.status).toBe("cancelled");
  expect(runner.isBusy("main")).toBe(true);
  expect(runner.respond(a.id, request.requestId, "a")).toBe(true);
  await runner.settle();
  expect((await store.messages(a.id)).at(-1)?.content).toBe("native-1:adone");
  await Promise.all([a, b].map(chat => runner.start(chat, "normal", config)));
  await runner.settle();
  for (const chat of [a, b]) {
    expect((await store.messages(chat.id)).at(-1)).toMatchObject({ content: "native-1:done", session: "resumed" });
  }
  expect(runner.busy).toBe(false);
});

test("writable main sessions share one folder (also through a path alias); the second is told who else is writing", async () => {
  const a = await store.create({ cwd: root, title: "甲" }, config.id);
  const b = await store.create({ cwd: root + "/." }, config.id);
  const warnings: string[] = [];
  const stop = runner.subscribe(b.id, (event) => { if (event.type === "warning") warnings.push(event.message); });
  await runner.start(a, "cancel", config);
  await waitForAgent(runner, a.id, "text");
  expect(runner.snapshot(a.id)?.text).toContain("native-");
  await runner.start(b, "normal", config);
  await runner.finished(b.id);
  expect(runner.isRunning(b.id)).toBe(false);
  expect((await store.messages(b.id)).at(-1)?.status).toBe("complete");
  expect(warnings.some((message) => message.includes("「甲」也在修改这个目录"))).toBe(true);
  stop();
  await runner.stopAndWait(a.id);
});

test("kills an unresponsive Agent and reconnects after an unexpected exit", async () => {
  const session = await store.create({}, "google");
  await runner.start(session, "hang", config);
  await waitForAgent(runner, session.id, "text");
  expect(runner.snapshot(session.id)?.text).toBe("native-1:");
  await runner.stop(session.id);
  await runner.settle();
  expect((await store.messages(session.id)).at(-1)).toMatchObject({ status: "cancelled", error: expect.stringContaining("已强制终止") });
  expect(runner.activity()[session.id]).toBeUndefined();
  await runner.start(session, "exit", config);
  await runner.settle();
  expect((await store.messages(session.id)).at(-1)?.status).toBe("failed");
  await runner.start(session, "normal", config);
  await runner.settle();
  expect((await store.messages(session.id)).at(-1)).toMatchObject({ content: "native-1:done", status: "complete" });
});

test("marks one interrupted message on restart", async () => {
  const session = await store.create({}, "google");
  await store.save({ ...session, inFlight: true });
  await store.append(session.id, record("user", "waiting"));
  await new Store(root).init();
  await new Store(root).init();
  expect(await store.messages(session.id)).toMatchObject([{ role: "user" }, { status: "interrupted" }]);
});

test("rejects the wrong Host or missing token, and leaves protocol logs off", async () => {
  const { app } = await createApp({ store, port: 4317, token: "fixture-token" });
  expect((await app.request("/api/status", { headers: { host: "example.test" } })).status).toBe(403);
  expect((await app.request("/api/status", { headers: { host: "127.0.0.1:4317" } })).status).toBe(401);
  const landing = await app.request("/?token=fixture-token", { headers: { host: "127.0.0.1:4317" } });
  expect(landing.headers.get("set-cookie")).toMatch(/HttpOnly.*SameSite=Strict/);
  expect(landing.headers.get("cache-control")).toBe("no-store");
  const location = landing.headers.get("location")!;
  expect(location).toMatch(/^\/\?launch=[a-f0-9-]{36}$/);
  const again = await app.request("/?token=fixture-token", { headers: { host: "127.0.0.1:4317" } });
  expect(again.headers.get("location")).not.toBe(location);
  const entry = await app.request(location, { headers: { host: "127.0.0.1:4317" } });
  expect(entry.headers.get("cache-control")).toBe("no-store");
  const headers = { host: "127.0.0.1:4317", cookie: "rymoux=fixture-token", "content-type": "application/json" };
  const created = await app.request("/api/sessions", { method: "POST", headers, body: "{}" });
  expect(created.status).toBe(201);
  const session = await created.json() as { id: string };
  expect((await app.request("/api/sessions/" + session.id, { headers })).status).toBe(200);
  expect(await readdir(root)).not.toContain("logs");
});
