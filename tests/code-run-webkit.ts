// CODE1 in a real page, second part: running a file, results that are out of date or left over, a failed run handed to
// the agent, and taking a turn back in a folder without Git. Run after npm run build with node --import tsx.
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import type { Runtime } from "../src/server/types.js";

const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await mkdtemp(join(tmpdir(), "rymoux-run-webkit-"));
const project = join(root, "oscillator"), trash = join(root, "trash");
for (const folder of ["src", "results"]) await mkdir(join(project, folder), { recursive: true });
await mkdir(trash);
// Stands in for the Mac app's Trash command.
await writeFile(join(root, "app"), `#!/bin/sh\nshift\nmv "$@" "${trash}"\n`); await chmod(join(root, "app"), 0o755);
process.env.RYMOUX_EXECUTABLE = join(root, "app");
// A shell of its own: neither the user's configuration nor their name on the screenshots.
process.env.SHELL = "/bin/zsh"; process.env.ZDOTDIR = root;
await writeFile(join(root, ".zshrc"), "PS1='oscillator %% '\n");
const file = join(project, "src/levels.py");
await writeFile(file, `# 谐振子能级，取 hbar = 1
omega = 2.0
name = "levels"

energies = [(n + 0.5) * omega for n in range(6)]
for n, energy in enumerate(energies):
    print(f"E{n} = {energy}")

with open(f"results/{name}.csv", "w") as table:
    table.write("n,E\\n" + "".join(f"{n},{e}\\n" for n, e in enumerate(energies)))
bars = "".join(f'<path d="M40 {170 - 12 * e}H260" stroke="#2d5b8a" stroke-width="2"/>' for e in energies)
with open(f"results/{name}.svg", "w") as figure:
    figure.write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 180">{bars}</svg>')
`);
const store = new Store(join(root, "data"));
await store.init();
const meta = await store.create({ cwd: project, title: "谐振子能级" }, "claude");
await store.append(meta.id, record("user", "算前 6 个能级"));
await store.append(meta.id, record("assistant", "写好了，运行 `src/levels.py` 就能得到表格和图。", { runtimeId: "claude", status: "complete", files: ["src/levels.py"] }));
const prompts: string[] = [];
const { app, runner } = await createApp({ store, port, token: "t", factory: (config, emit): Runtime => ({
  alive: true, async start() { return config.id; }, async restore() { return true; }, async cancel() {}, respond() {}, kill() {},
  async prompt(_id, input) {
    prompts.push(input.text);
    await writeFile(file, (await readFile(file, "utf8")).replace("import missing_library\n", "").replace(/omega = [\d.]+/, "omega = 4.0"));
    await writeFile(join(project, "src/extra.py"), "print('多出来的文件')\n");
    emit({ type: "text", text: "修好了，去掉了用不到的库，频率改成了 4。" });
    return "end_turn";
  },
}) });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
const shot = async (page: import("playwright").Page, name: string) => { await page.waitForTimeout(250); await page.screenshot({ path: resolve(`tasks/evidence/CODE1-${name}.png`) }); };
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(8000);
  const problems: string[] = [];
  page.on("pageerror", (error) => { if (!/ResizeObserver loop completed/.test(String(error))) problems.push(error.stack || String(error)); });
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  await page.locator('.nav-main[title="谐振子能级"]').click();
  const main = page.locator(".pane-slot:not([hidden]) > .main"), code = page.locator(".code-pane"), editor = code.locator(".cm-content"), dialog = page.locator(".dialog");
  const state = (text: string) => code.locator(".run-state", { hasText: text }).waitFor();
  const change = async (from: string, to: string) => { await writeFile(file, (await readFile(file, "utf8")).replace(from, to)); await page.evaluate(() => window.dispatchEvent(new Event("focus"))); };
  await main.locator(".file-row", { hasText: "levels.py" }).click();
  await editor.locator(".cm-line", { hasText: "omega = 2.0" }).waitFor();
  // The first run asks for the command, later ones do not.
  await code.locator(".run-button", { hasText: "运行" }).click();
  assert.equal(await dialog.locator("input").inputValue(), "python3 src/levels.py");
  await dialog.locator("button", { hasText: "运行" }).click();
  await state("完成");
  assert.match(await code.locator(".run-output pre").innerText(), /E0 = 1\.0[\s\S]*E5 = 11\.0/);
  await code.locator(".result-files button", { hasText: "levels.svg" }).waitFor();
  await shot(page, "run");
  // Edited by hand: the results are marked until the next run.
  await editor.locator(".cm-line", { hasText: "omega = 2.0" }).click();
  await page.keyboard.press("End"); await page.keyboard.press("Backspace"); await page.keyboard.type("5");
  await code.locator(".result-stale").waitFor();
  await code.locator(".run-button", { hasText: "运行" }).click();
  await code.locator(".run-output pre", { hasText: "E0 = 1.25" }).waitFor();
  await state("完成");
  await code.locator(".result-stale").waitFor({ state: "detached" });
  // Results under a new name leave the old ones behind: cleared in one go, to the Trash.
  await change('name = "levels"', 'name = "omega25"');
  await editor.locator(".cm-line", { hasText: "omega25" }).waitFor();
  await code.locator(".run-button", { hasText: "运行" }).click();
  await code.locator(".result-old", { hasText: "旧结果 2 个" }).click();
  await dialog.locator("label", { hasText: "levels.csv" }).waitFor();
  await shot(page, "old-results");
  await dialog.locator("button", { hasText: "就用这一版" }).click();
  await code.locator(".result-old").waitFor({ state: "detached" });
  assert.deepEqual((await readdir(trash)).sort(), ["levels.csv", "levels.svg"]);
  assert.deepEqual((await readdir(join(project, "results"))).sort(), ["omega25.csv", "omega25.svg"]);
  // A figure among the results opens in the column.
  await code.locator(".result-files button", { hasText: "omega25.svg" }).click();
  await code.locator(".picture img").waitFor();
  await shot(page, "result-figure");
  await code.locator(".side-tab", { hasText: "levels.py" }).click();
  // A run that does not end by itself.
  await change("omega = 2.5", "import time; time.sleep(60)\nomega = 2.5");
  await editor.locator(".cm-line", { hasText: "sleep" }).waitFor();
  await code.locator(".run-button", { hasText: "运行" }).click();
  await state("运行中");
  await code.locator(".run-button", { hasText: "停止" }).click();
  await state("已停止");
  // A failed run goes to the agent with its output; its turn can be taken back although the folder has no Git.
  await change("import time; time.sleep(60)\n", "import missing_library\n");
  await editor.locator(".cm-line", { hasText: "missing_library" }).waitFor();
  await code.locator(".run-button", { hasText: "运行" }).click();
  await state("失败（退出码 1）");
  await shot(page, "run-failed");
  await code.locator(".run-button", { hasText: "交给 AI" }).click();
  await main.locator("article.assistant", { hasText: "修好了" }).waitFor();
  assert.match(prompts.at(-1)!, /python3 src\/levels\.py[\s\S]*No module named 'missing_library'/);
  await editor.locator(".cm-line", { hasText: "omega = 4.0" }).waitFor();
  await main.locator(".turn-changes", { hasText: "撤回" }).click();
  await dialog.locator(".undo-files", { hasText: "src/extra.py" }).waitFor();
  await shot(page, "undo");
  await dialog.locator("button", { hasText: "撤回" }).click();
  await editor.locator(".cm-line", { hasText: "omega = 2.5" }).waitFor();
  assert.deepEqual(await readdir(join(project, "src")), ["levels.py"]);
  await main.locator(".turn-changes", { hasText: "恢复" }).click();
  await dialog.locator("button", { hasText: "恢复" }).click();
  await editor.locator(".cm-line", { hasText: "omega = 4.0" }).waitFor();
  await main.locator(".turn-changes", { hasText: /^改动$/ }).click();
  await page.locator(".changes-pane .change-row", { hasText: "extra.py" }).waitFor();
  // Results as what they are: a table, a page with its own script (which cannot reach Rymoux), and the terminal.
  await code.locator(".result-files button", { hasText: "omega25.csv" }).click();
  await code.locator(".table-preview thead th", { hasText: "E" }).last().waitFor();
  assert.equal(await code.locator(".table-preview tbody tr").count(), 6);
  await shot(page, "table");
  await writeFile(join(project, "page.html"), `<!doctype html><meta charset="utf-8"><h1>能级图</h1><p id="r">…</p><script type="module" src="./page.js"></script>`);
  await writeFile(join(project, "page.js"), `const r = document.getElementById("r"); try { document.cookie; r.textContent = "能读到"; } catch { r.textContent = "脚本在沙盒里运行"; }`);
  await code.locator('button[aria-label="文件列表"]').click();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await code.locator(".tree-row", { hasText: "page.html" }).click();
  await code.locator(".run-button", { hasText: "预览" }).click();
  await code.frameLocator(".code-frame").locator("#r", { hasText: "脚本在沙盒里运行" }).waitFor();
  await code.locator(".side-tab", { hasText: "levels.py" }).click();
  await code.locator('button[aria-label="终端"]').click();
  const screen = code.locator(".xterm-rows");
  await screen.locator("div", { hasText: /[%$#]/ }).first().waitFor();
  await page.keyboard.type("sed -i '' 's/omega = 4.0/omega = 6.0/' src/levels.py && echo $((40+2)) 完成");
  await page.keyboard.press("Enter");
  await screen.locator("div", { hasText: "42 完成" }).first().waitFor();
  await editor.locator(".cm-line", { hasText: "omega = 6.0" }).waitFor();
  await shot(page, "terminal");
  // Put away and brought back: the same shell, with its output.
  await code.locator('button[aria-label="终端"]').click();
  await code.locator('button[aria-label="终端"]').click();
  await screen.locator("div", { hasText: "42 完成" }).first().waitFor();
  await page.keyboard.type("exit"); await page.keyboard.press("Enter");
  await code.locator(".terminal-view").waitFor({ state: "detached" });
  assert.deepEqual(problems, []);
  console.log("CODE1 run WebKit: ok");
} finally {
  await browser.close();
  server.close();
  runner.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  // The server may still be finishing a write of its own.
  await runner.settle();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
