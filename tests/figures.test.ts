import { mkdtemp, mkdir, readFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createApp } from "../src/server/index.js";
import { maxSvgBytes } from "../src/server/files.js";
import { Store } from "../src/server/store.js";
import { workspaceImagePath } from "../src/web/Figure.js";
import { remove } from "./here.js";

test("normalizes workspace images and rejects absolute paths outside the workspace", () => {
  const origin = "http://127.0.0.1:4317";
  const cwd = "/Users/me/Physics";
  expect(workspaceImagePath("figures/one.svg", cwd, origin)).toBe("figures/one.svg");
  expect(workspaceImagePath(cwd + "/figures/My%20Plot.svg", cwd, origin)).toBe("figures/My Plot.svg");
  expect(workspaceImagePath(origin + "/figures/one.svg", cwd, origin)).toBe("figures/one.svg");
  expect(workspaceImagePath(cwd + "2/private.svg", cwd, origin)).toBeUndefined();
  expect(workspaceImagePath(cwd + "/../private.svg", cwd, origin)).toBeUndefined();
  expect(workspaceImagePath("https://external.invalid/asset.svg", cwd, origin)).toBeUndefined();
});

test("saves unique SVGs only under the workspace and serves them with the image sandbox", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-figure-"));
  const cwd = join(root, "work");
  const data = new Store(join(root, "data"));
  try {
    await mkdir(cwd);
    const { app } = await createApp({ store: data, port: 4317, token: "fixture" });
    const session = await data.create({ cwd }, "google");
    // Exercise the old layout as well as the new isolated folders in win3-files.
    delete session.fileArea;
    await data.save(session);
    const headers = { host: "127.0.0.1:4317", cookie: "rymoux=fixture", "content-type": "image/svg+xml" };
    const path = "/api/sessions/" + session.id;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" onload="window.v1Onload=true"><script>window.v1Script=true</script><rect width="40" height="40"/><image href="https://figure-test.invalid/external.png"/></svg>';
    const save = (body: string, base = path) => app.request(base + "/figures", { method: "POST", headers, body });
    const first = await save(svg);
    const second = await save(svg);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const file = (await first.json()).path as string;
    expect(file).toMatch(/^figures\/out\/.+\.svg$/);
    expect((await second.json()).path).not.toBe(file);
    expect(await readFile(join(cwd, file), "utf8")).toBe(svg);
    const served = await app.request(path + "/files?path=" + encodeURIComponent(file), { headers });
    expect(served.headers.get("content-type")).toBe("image/svg+xml");
    expect(served.headers.get("content-security-policy")).toContain("sandbox");
    expect((await save("<html>blocked</html>")).status).toBe(400);
    expect((await save("x".repeat(maxSvgBytes + 1))).status).toBe(413);
    const escaped = join(root, "escaped");
    await mkdir(escaped);
    await symlink(root, join(escaped, "figures"), "junction");
    const escapedSession = await data.create({ cwd: escaped }, "google");
    delete escapedSession.fileArea;
    await data.save(escapedSession);
    expect((await save(svg, "/api/sessions/" + escapedSession.id)).status).toBe(400);
    const side = await data.create({ cwd, parentId: session.id }, "codex");
    expect((await save(svg, "/api/sessions/" + side.id)).status).toBe(201);
  } finally { await remove(root); }
});
