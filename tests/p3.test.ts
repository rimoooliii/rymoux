import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createApp } from "../src/server/index.js";
import { Store } from "../src/server/store.js";
import { loadProject, projectMacros } from "../src/server/project.js";
import type { Attachment } from "../src/server/types.js";
import { remove } from "./here.js";

test("uploads source as inert text and retains binary files without enabling arbitrary workspace reads", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-uploads-"));
  const store = new Store(root);
  try {
    const { app } = await createApp({ store, port: 4317, token: "fixture" });
    const session = await store.create({}, "google");
    // Existing conversations retain the configured uploads directory and dated names.
    delete session.fileArea;
    await store.save(session);
    const base = "/api/sessions/" + session.id;
    const headers = { host: "127.0.0.1:4317", cookie: "rymoux=fixture" };
    const upload = async (file: File) => {
      const body = new FormData();
      body.append("file", file);
      const result = await app.request(base + "/attachments", { method: "POST", body, headers });
      expect(result.status).toBe(201);
      return await result.json() as Attachment;
    };
    const get = (path: string) => app.request(base + "/files?path=" + encodeURIComponent(path), { headers });
    const source = "<script>window.untrusted = true</script><h1>网页</h1>";
    for (const [name, mime] of [["网页.HTML", "text/html"], ["file.js", "application/javascript"], ["file.ts", "video/mp2t"], ["page.htm", ""]]) {
      const saved = await upload(new File([source], name, { type: mime }));
      expect(saved).toMatchObject({ name, mimeType: "text/plain", kind: "file" });
      expect(saved.path.endsWith("." + name.split(".").at(-1)!.toLowerCase())).toBe(true);
      const response = await get(saved.path);
      expect(response.headers.get("content-type")).toMatch(/^text\/plain/);
      expect(response.headers.get("content-disposition")).toBe("attachment");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("content-security-policy")).toContain("sandbox");
      expect(await response.text()).toBe(source);
    }
    const bytes = new Uint8Array([0, 255, 128, 1]);
    for (const name of ["sample.docx", "sample.xlsx", "sample.pptx", "sample.zip", "custom.abc", "noextension", "tool.command"]) {
      const file = await upload(new File([bytes], name));
      expect(file).toMatchObject({ name, kind: "file", size: bytes.length });
      expect(file.path).toMatch(/^attachments\/[^/]+\.(docx|xlsx|pptx|zip|bin)$/);
      expect(new Uint8Array(await (await get(file.path)).arrayBuffer())).toEqual(bytes);
    }
    const folder = join(store.sessionDir(session.id), "attachments");
    await writeFile(join(folder, "local.html"), source);
    await symlink(join(folder, "local.html"), join(folder, "2026-12-13_123456_1.html"));
    expect((await get("attachments/2026-12-13_123456_1.html")).status).toBe(400);
  } finally { await remove(root); }
});

test("uploads to the configured directory, rejects traversal, symlinks and oversized or unsupported files", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-files-"));
  const cwd = join(root, "workspace");
  const store = new Store(join(root, "store"));
  try {
    await mkdir(join(cwd, ".aiclient"), { recursive: true });
    await writeFile(join(cwd, ".aiclient/project.json"), JSON.stringify({ attachmentsDir: "media/attachments", katexMacros: "macros.tex" }));
    await writeFile(join(cwd, "macros.tex"), "\\providecommand{\\dd}{\\mathrm d}");
    await writeFile(join(root, "outside.txt"), "SECRET");
    await symlink(join(root, "outside.txt"), join(cwd, "escaped.txt"));
    await writeFile(join(cwd, "untrusted.html"), "<script>throw new Error()</script>");
    const { app } = await createApp({ store, port: 4317, token: "test-token" });
    const session = await store.create({ cwd }, "google");
    // Existing conversations retain the configured uploads directory and dated names.
    delete session.fileArea;
    await store.save(session);
    const base = "/api/sessions/" + session.id;
    const headers = { host: "127.0.0.1:4317", cookie: "rymoux=test-token" };
    const payload = new FormData();
    payload.append("file", new File(["notes"], "../untrusted.txt", { type: "text/plain" }));
    const saved = await app.request(base + "/attachments", { method: "POST", body: payload, headers });
    expect(saved.status).toBe(201);
    const data = await saved.json() as { path: string; name: string };
    expect(data.path).toMatch(/^media\/attachments\/\d{4}-\d{2}-\d{2}_\d{6}_\d+\.txt$/);
    expect(data.name).toBe("untrusted.txt");
    expect(await readFile(join(cwd, data.path), "utf8")).toBe("notes");
    const requestFile = (name: string) => app.request(base + "/files?path=" + encodeURIComponent(name), { headers });
    expect((await requestFile("../outside.txt")).status).toBe(400);
    expect((await requestFile("escaped.txt")).status).toBe(400);
    expect((await requestFile("untrusted.html")).status).toBe(400);
    expect(await (await requestFile(data.path)).text()).toBe("notes");
    expect((await app.request(base + "/attachments", { method: "POST", body: "x",
      headers: { ...headers, "content-length": String(51 * 1024 * 1024) } })).status).toBe(413);
    expect(await projectMacros(cwd)).toContain("providecommand");
    await rm(join(cwd, ".aiclient/project.json"));
    expect(await loadProject(cwd)).toMatchObject({ attachmentsDir: "attachments", injectForNoFileAccess: ["AGENTS.md"] });
    expect(await projectMacros(cwd)).toBe("");
  } finally { await remove(root); }
});
