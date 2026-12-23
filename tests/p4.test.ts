import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { expect, test, vi } from "vitest";
import { DeepSeekRuntime } from "../src/server/deepseek.js";
import { saveAttachment } from "../src/server/files.js";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import type { RunEvent } from "../src/server/types.js";

test("DeepSeek goes through a fake HTTP endpoint, streams text, injects project memory and omits PDFs", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "rymoux-deepseek-test-"));
  const out: RunEvent[] = [];
  const key = "credential-for-fake-service";
  const store = new Store(join(cwd, "store"));
  vi.stubEnv("DEEPSEEK_API_KEY", key);
  try {
    await writeFile(join(cwd, "AGENTS.md"), "Use unit convention X.");
    await writeFile(join(cwd, "note.pdf"), "private pdf marker");
    await writeFile(join(cwd, "note.txt"), "text note marker");
    let transmitted = "";
    const fake = new Hono();
    fake.get("/models", (c) => {
      expect(c.req.header("authorization")).toBe("Bearer " + key);
      return c.json({ data: [{ id: "deepseek-flash" }] });
    });
    fake.post("/chat/completions", async (c) => {
      transmitted = JSON.stringify(await c.req.json());
      return streamSSE(c, async (stream) => {
        await stream.writeSSE({ data: JSON.stringify({ choices: [{ delta: { content: "first " } }] }) });
        await stream.writeSSE({ data: JSON.stringify({ choices: [{ delta: { content: "second" } }] }) });
        await stream.writeSSE({ data: "[DONE]" });
      });
    });
    const config = { id: "deepseek", label: "DeepSeek", kind: "openai-chat" as const, baseUrl: "http://fake.deepseek" };
    const { runner } = await createApp({
      store, port: 4317, token: "app-token", factory: (settings, emit) => new DeepSeekRuntime(settings, (event) => { out.push(event); emit(event); }, (resource, options) =>
        Promise.resolve(fake.request(String(resource), options))),
    });
    const session = await store.create({ cwd }, "deepseek");
    await store.append(session.id, record("user", "past user"));
    await store.append(session.id, record("assistant", "past reply"));
    await runner.start(session, "input", config, [
      await saveAttachment(cwd, "attachments", new File(["<h1>HTML source</h1>"], "page.html", { type: "text/html" })),
      await saveAttachment(cwd, "attachments", new File(["opaque file marker"], "opaque.custom")),
      { path: "note.pdf", kind: "file", mimeType: "application/pdf", name: "note.pdf", size: 18 },
      { path: "note.txt", kind: "file", mimeType: "text/plain", name: "note.txt", size: 16 },
    ]);
    await runner.settle();
    expect(transmitted).toContain("Use unit convention X.");
    expect(transmitted).toContain('"role":"assistant","content":"past reply"');
    expect(transmitted).toContain("text note marker");
    expect(transmitted).toContain("<h1>HTML source</h1>");
    expect(transmitted).not.toContain("opaque file marker");
    expect(transmitted).not.toContain("private pdf marker");
    expect(out.some((event) => event.type === "warning" && event.message.includes("note.pdf"))).toBe(true);
    expect((await store.messages(session.id)).at(-1)).toMatchObject({ status: "complete", content: "first second" });
    expect(await readFile(join(store.sessionDir(session.id), "messages.jsonl"), "utf8")).not.toContain(key);
  } finally {
    vi.unstubAllEnvs();
    await rm(cwd, { recursive: true, force: true });
  }
});

test("exports Markdown and JSONL through authenticated downloads and updates settings", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-export-test-"));
  const store = new Store(root);
  try {
    const { app } = await createApp({ store, port: 4317, token: "fixture-token" });
    const session = await store.create({ title: "Math session" }, "google");
    await store.append(session.id, record("assistant", "Energy is $E$."));
    const headers = { host: "127.0.0.1:4317", cookie: "rymoux=fixture-token", "content-type": "application/json" };
    const markdown = await app.request("/api/sessions/" + session.id + "/export?format=md", { headers });
    expect(markdown.status).toBe(200);
    expect(await markdown.text()).toContain("Energy is $E$.");
    const jsonl = await app.request("/api/sessions/" + session.id + "/export?format=jsonl", { headers });
    expect(JSON.parse(await jsonl.text())).toMatchObject({ content: "Energy is $E$." });
    const patch = await app.request("/api/settings", { method: "PATCH", headers,
      body: JSON.stringify({ activeRuntimeId: "codex", debugProtocolLog: true,
        handoff: { recentTurns: 4, maxChars: 5000, memoryMaxChars: 2000 } }) });
    expect(patch.status).toBe(200);
    expect(await store.settings()).toMatchObject({ activeRuntimeId: "codex", debugProtocolLog: true });
  } finally { await rm(root, { recursive: true, force: true }); }
});
