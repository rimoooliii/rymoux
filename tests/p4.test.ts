import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { expect, test, vi } from "vitest";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";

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
        handoff: { recentTurns: 4, maxChars: 5000 } }) });
    expect(patch.status).toBe(200);
    expect(await store.settings()).toMatchObject({ activeRuntimeId: "codex", debugProtocolLog: true });
  } finally { await rm(root, { recursive: true, force: true }); }
});
