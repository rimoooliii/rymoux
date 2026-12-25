import { mkdtemp, mkdir, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createApp } from "../src/server/index.js";
import { Runner } from "../src/server/runner.js";
import { defaultSettings, Store } from "../src/server/store.js";
import { remove } from "./here.js";

test("records new and modified figures once per turn and responds to the figure preference", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-ux2-"));
  const cwd = join(root, "work");
  const folder = join(cwd, "figures", "out");
  const store = new Store(join(root, "data"));
  const prompts: string[] = [];
  let starts = 0;
  const probeConfig = defaultSettings.runtimes[2];
  const runner = new Runner(store, (_, emit) => ({
    alive: true,
    async start() { starts++; return "native-" + starts; },
    async prompt(_, input) {
      prompts.push(input.text);
      if (prompts.length === 1) {
        await writeFile(join(folder, "edited.svg"), "updated");
        await utimes(join(folder, "edited.svg"), new Date(), new Date());
        await writeFile(join(folder, "explicit.svg"), "placeholder");
        await writeFile(join(cwd, "tool.png"), "placeholder");
        emit({ type: "tool", id: "draw", title: "绘图", paths: [join(cwd, "tool.png")] });
        emit({ type: "text", text: "![图][shown]\n\n[shown]: figures/out/explicit.svg" });
      } else {
        emit({ type: "tool", id: "read", title: "读取图", paths: [join(cwd, "tool.png"), join(cwd, "escape.png")] });
        emit({ type: "text", text: "没有生成新图。" });
      }
      return "end_turn";
    },
    async cancel() {},
    respond() {},
    kill() {},
  }));
  try {
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "existing.svg"), "unchanged");
    await writeFile(join(folder, "edited.svg"), "original");
    await utimes(join(folder, "edited.svg"), new Date(0), new Date(0));
    await writeFile(join(root, "outside.png"), "outside");
    await symlink(join(root, "outside.png"), join(cwd, "escape.png"));
    const { app } = await createApp({ store, port: 4317, token: "fixture" });
    const headers = { host: "127.0.0.1:4317", cookie: "rymoux=fixture", "content-type": "application/json" };
    const settings = async () => (await app.request("/api/settings", { headers })).json();
    expect((await settings()).proactiveFigures).toBe(true);
    const session = await store.create({ cwd }, probeConfig.id);
    // This fixture exercises the original project-root figures/out directory.
    delete session.fileArea;
    await store.save(session);
    await runner.start(session, "画图", probeConfig);
    await runner.settle();
    expect((await store.messages(session.id)).at(-1)?.figures?.sort()).toEqual(["figures/out/edited.svg", "tool.png"]);
    expect(prompts[0]).toContain("要主动画图");
    expect(prompts[0]).toContain("只在当前工作目录内进行");

    const patch = await app.request("/api/settings", { method: "PATCH", headers, body: JSON.stringify({ proactiveFigures: false }) });
    expect(patch.ok).toBe(true);
    expect((await settings()).proactiveFigures).toBe(false);
    await utimes(join(cwd, "tool.png"), new Date(0), new Date(0));
    await runner.start(session, "确认", probeConfig);
    await runner.settle();
    expect((await store.messages(session.id)).at(-1)?.figures).toBeUndefined();
    expect(prompts[1]).not.toContain("要主动画图");
    expect(prompts[1]).toContain("画法：");
    expect(prompts[1]).toContain("角色设定已更新");
    expect((await store.messages(session.id)).at(-1)?.session).toBe("resumed");
    expect(starts).toBe(1);
  } finally { runner.close(); await remove(root); }
});
