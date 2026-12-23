import { randomBytes } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { webkit } from "playwright";
import { AcpRuntime } from "../src/server/acp.js";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";

async function freePort() {
  const socket = createServer();
  await new Promise<void>((resolve, reject) => socket.once("error", reject).listen(0, "127.0.0.1", resolve));
  const port = (socket.address() as AddressInfo).port;
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  return port;
}

const root = await mkdtemp(join(tmpdir(), "rymoux-shots-"));
const out = "docs/shots";
const token = randomBytes(32).toString("hex");
try {
  await mkdir(out, { recursive: true });
  const port = await freePort();
  const store = new Store(root);
  const { app, runner } = await createApp({ store, port, token, factory: (config, emit) => new AcpRuntime(config, emit) });
  const origin = `http://127.0.0.1:${port}`;
  const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const running = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, () => resolve(running));
  });
  try {
    const browser = await webkit.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1320, height: 1000 } });
      page.setDefaultTimeout(10_000);
      const mermaidChunks: string[] = [];
      const attemptedNetwork: string[] = [];
      await page.route("https://figure-test.invalid/**", route => route.abort());
      page.on("request", (request) => {
        if (/\/assets\/mermaid.*\.js$/.test(request.url())) mermaidChunks.push(request.url());
        if (request.url().includes("figure-test.invalid")) attemptedNetwork.push(request.url());
      });
      await page.goto(origin + "/dev/typography");
      await page.locator(".typography-pair .katex-display").first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      for (const scheme of ["light", "dark"] as const) {
        await page.locator(`.typography-pair[data-appearance=${scheme}]`).screenshot({ path: `${out}/typography-${scheme}.png` });
      }
      await page.goto(origin + "/dev/render");
      const table = page.locator(".replay-grid section").last().locator("article").last();
      await table.locator("tbody tr").last().waitFor();
      const columns = await table.locator("tbody tr").evaluateAll((rows) => rows.map((row) => row.children.length));
      if (columns.some((count) => count !== 3) || await table.locator(".katex-error").count()) throw new Error("表格公式回放失败");
      if (!await table.getByText("紧束缚近似（LCAO）", { exact: true }).first().isVisible()) throw new Error("中文强调回放失败");
      await table.screenshot({ path: `${out}/table-math-after.png` });

      await page.goto(`${origin}/?token=${token}`);
      await page.getByRole("heading", { name: "今天写点什么？" }).waitFor();
      await page.screenshot({ path: `${out}/empty.png` });
      const session = await store.create({ title: "晶格周期势与能带" }, "google");
      const examples = (await readFile("fixtures/math-cases.md", "utf8")).split("\n<!-- CASE -->\n");
      await store.append(session.id, record("user", "比较布洛赫电子的两种近似，保留 $E_n(\\mathbf k)$ 的推导。"));
      await store.append(session.id, record("assistant", examples.at(-2)!, { runtimeId: "google", roleName: "通用", status: "complete" }));
      await store.append(session.id, record("assistant", examples.at(-1)!, { runtimeId: "google", roleName: "通用", status: "complete" }));
      await page.reload();
      await page.getByRole("button", { name: session.title }).first().click();
      await page.locator(".thread table").waitFor();
      await page.screenshot({ path: `${out}/conversation.png` });
      await page.getByRole("button", { name: "设置", exact: true }).click();
      await page.getByRole("region", { name: "设置" }).waitFor();
      await page.screenshot({ path: `${out}/settings.png` });
      await page.getByRole("button", { name: "关闭", exact: true }).click();
      await page.getByRole("button", { name: "角色", exact: true }).click();
      await page.getByRole("region", { name: "角色管理" }).waitFor();
      await page.screenshot({ path: `${out}/roles.png` });
      await page.getByRole("button", { name: "关闭", exact: true }).click();
      await runner.start(session, "permission", {
        id: "google", label: "Antigravity", kind: "acp", command: process.execPath,
        args: ["--import", import.meta.resolve("tsx"), join(process.cwd(), "tests/fake-agent.ts")],
      });
      await page.getByText("Write fixture", { exact: true }).waitFor();
      await page.screenshot({ path: `${out}/permission.png` });
      const permission = runner.snapshot(session.id)?.permissions[0];
      if (permission) runner.respond(session.id, permission.requestId, null);
      await runner.settle();

      const directory = join(root, "Quantum");
      await mkdir(directory);
      await store.saveProject(await realpath(directory), { name: "量子材料" });
      await store.save({ ...(await store.get(session.id))!, cwd: directory });
      const side = await store.create({ title: "侧栏推导评审", cwd: directory, parentId: session.id }, "codex");
      await store.append(side.id, record("user", "核对近自由电子近似的适用条件。"));
      await store.append(side.id, record("assistant", "核对结论：应区分布里渊区边界与远离边界的近似。", { runtimeId: "codex", status: "complete" }));
      const settings = await store.settings();
      await store.saveSettings({ ...settings, configCache: { ...settings.configCache, google: [
        { id: "model", name: "模型", category: "model", type: "select", currentValue: "gemini-neon",
          options: [{ value: "gemini-neon", name: "Gemini Neon" }, { value: "gemini-carbon", name: "Gemini Carbon" }] },
        { id: "effort", name: "推理强度", category: "thought_level", type: "select", currentValue: "high",
          options: [{ value: "low", name: "低" }, { value: "high", name: "高" }] },
      ] } });
      await page.reload();
      const primary = page.locator(".app > .main");
      await primary.getByRole("button", { name: "协作侧栏" }).waitFor();
      await page.getByRole("button", { name: "量子材料", exact: true }).waitFor();
      if (await page.getByRole("button", { name: "Quantum", exact: true }).count()) throw new Error("同一工作目录重复形成项目");
      await page.screenshot({ path: `${out}/projects.png` });
      await primary.locator(".model-menu summary").click();
      await primary.getByRole("combobox", { name: "模型", exact: true }).waitFor();
      if (await primary.getByRole("combobox", { name: "模型", exact: true }).locator("option").count() !== 2) throw new Error("模型选择器混入其他 Agent");
      await page.screenshot({ path: `${out}/agent-model.png` });
      await primary.locator(".model-menu summary").click();
      await primary.getByRole("button", { name: "协作侧栏" }).click();
      const panel = page.getByRole("complementary", { name: "协作侧栏" });
      await panel.getByText("只读", { exact: true }).waitFor();
      await panel.getByText("核对结论：应区分布里渊区边界与远离边界的近似。").waitFor();
      await page.screenshot({ path: `${out}/collaboration.png` });
      const count = (await store.messages(session.id)).length;
      await panel.getByRole("button", { name: "发送到主窗口" }).click();
      const draft = await primary.getByRole("textbox", { name: "消息" }).inputValue();
      if (!draft.startsWith("> 核对结论") || (await store.messages(session.id)).length !== count) throw new Error("发送到主窗口没有仅填入草稿");
      await page.screenshot({ path: `${out}/collaboration-draft.png` });
      await page.setViewportSize({ width: 940, height: 900 });
      if (await panel.evaluate((element) => getComputedStyle(element).position) !== "fixed") throw new Error("窄窗口未切换为抽屉");
      await page.screenshot({ path: `${out}/collaboration-drawer.png` });
      await page.setViewportSize({ width: 1320, height: 1000 });
      await panel.getByRole("button", { name: "隐藏侧栏" }).click();
      const paragraph = primary.locator(".message.assistant .markdown p").last();
      await paragraph.scrollIntoViewIfNeeded();
      const selected = await paragraph.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
        return range.toString().trim();
      });
      await primary.locator(".selection-quote").click();
      const sideDraft = await panel.getByRole("textbox", { name: "消息" }).inputValue();
      if (!selected || !sideDraft.includes("> " + selected) || (await store.messages(side.id)).length !== 2) throw new Error("选中内容没有仅填入侧栏草稿");
      await page.screenshot({ path: `${out}/collaboration-selection.png` });

      await page.setViewportSize({ width: 1440, height: 780 });
      const divider = page.getByRole("separator", { name: "调整侧栏宽度" });
      await page.waitForFunction(() => Math.abs((document.querySelector(".collaboration-divider")?.getBoundingClientRect().width ?? 0) - 8) < 0.05);
      const split = (await divider.boundingBox())!;
      await page.mouse.move(split.x + 4, 330);
      await page.mouse.down();
      if (!await divider.evaluate((element) => getComputedStyle(document.body).userSelect === "none" && element.hasPointerCapture(1))) {
        throw new Error("拖动分隔线时缺少鼠标捕获或文字选择保护");
      }
      await page.mouse.move(split.x + 80, 333, { steps: 6 });
      await page.mouse.up();
      const storedWidth = await page.evaluate(() => Number(localStorage.getItem("rymoux.sideWidth")));
      if (storedWidth >= 520 || storedWidth < 360 || await page.evaluate(() => Boolean(document.getSelection()?.toString()))) {
        throw new Error("拖动没有保存宽度，或选中了文字");
      }
      await divider.dblclick();
      await page.waitForFunction(() => Number(localStorage.getItem("rymoux.sideWidth")) === 520);
      await page.waitForFunction(() => Math.abs((document.querySelector(".collaboration-pane")?.getBoundingClientRect().width ?? 0) - 520) < 0.05);
      await page.setViewportSize({ width: 1160, height: 780 });
      await page.waitForFunction(() => document.querySelector(".app")?.classList.contains("sidebar-hidden"));
      await page.waitForFunction(() => document.querySelector(".app")?.classList.contains("collaboration-split"));
      await page.setViewportSize({ width: 1000, height: 780 });
      await page.getByRole("button", { name: "关闭协作侧栏遮罩" }).click({ position: { x: 50, y: 200 } });
      await page.waitForFunction(() => !document.querySelector(".app")?.classList.contains("sidebar-hidden"));

      for (const appearance of ["light", "dark"] as const) {
        await page.evaluate((theme) => { document.documentElement.dataset.appearance = theme; document.documentElement.dataset.desktop = "macos"; }, appearance);
        for (const width of [1440, 1180, 1000]) {
          await page.setViewportSize({ width, height: 780 });
          await primary.getByRole("button", { name: "协作侧栏" }).waitFor();
          await page.waitForFunction(() => {
            const sidebar = document.querySelector(".sidebar")!.getBoundingClientRect();
            const right = document.querySelector(".collaboration-pane")!;
            return sidebar.width === 264 && (getComputedStyle(right).visibility === "hidden" || right.getBoundingClientRect().width === 0);
          });
          await page.screenshot({ path: `${out}/ux2-${width}-closed-${appearance}.png` });
          await primary.getByRole("button", { name: "协作侧栏" }).click();
          await panel.waitFor();
          await page.waitForFunction((size) => {
            const main = document.querySelector(".app > .main")!.getBoundingClientRect();
            const sidebar = document.querySelector(".sidebar")!.getBoundingClientRect();
            const right = document.querySelector(".collaboration-pane")!;
            const rect = right.getBoundingClientRect();
            if ((size === 1440 ? sidebar.width !== 264 : sidebar.width !== 0) || Math.abs(rect.right - size) > 0.5
              || Math.abs(rect.width - 520) > 0.5) return false;
            return size === 1000 ? getComputedStyle(right).position === "fixed" : main.width >= 480 && rect.left >= main.right;
          }, width);
          const fits = await primary.evaluate((main) => {
            const boxes = [".chat-toolbar", ".thread", ".composer"].map((selector) => main.querySelector(selector)!.getBoundingClientRect());
            const bounds = main.getBoundingClientRect();
            return boxes.every((box) => box.left >= bounds.left - .5 && box.right <= bounds.right + .5)
              && Math.abs(boxes[1].width - boxes[2].width) <= .5;
          });
          if (!fits) throw new Error(`主区标题、消息或输入框越界 ${width} ${appearance}`);
          await page.screenshot({ path: `${out}/ux2-${width}-open-${appearance}.png` });
          await panel.getByRole("button", { name: "隐藏侧栏" }).click();
        }
      }
      await page.evaluate(() => { document.documentElement.dataset.appearance = "light"; });

      const pictures = join(directory, "figures", "out");
      await mkdir(pictures, { recursive: true });
      await copyFile("fixtures/figure-asset.svg", join(pictures, "fixture.svg"));
      const fixtureText = await readFile("fixtures/figure-cases.md", "utf8");
      await store.append(session.id, record("assistant", fixtureText.replace("{{WORKSPACE_IMAGE}}", join(directory, "figures", "out", "fixture.svg")) +
        "\n\n[外部资料](https://ux2-link.test/reference) · [目录外链接](../private.pdf)", {
        runtimeId: "google", status: "complete", figures: ["figures/out/fixture.svg"],
      }));
      if (mermaidChunks.length) throw new Error("没有 Mermaid 图时提前下载了绘图模块");
      await page.setViewportSize({ width: 1320, height: 1160 });
      await page.reload();
      const graphic = primary.getByRole("group", { name: "SVG 图形" });
      await graphic.getByRole("img", { name: "SVG 图形" }).waitFor();
      await primary.getByRole("img", { name: "工作目录中的费曼示意图" }).waitFor();
      await primary.getByRole("img", { name: "同一目录的绝对路径" }).waitFor();
      await primary.getByRole("region", { name: "本轮生成的图" }).getByRole("img").waitFor();
      await page.context().route("https://ux2-link.test/reference", (route) => route.fulfill({ body: "<h1>External reference</h1>", contentType: "text/html" }));
      const popup = page.waitForEvent("popup");
      await primary.getByRole("link", { name: "外部资料" }).click();
      const external = await popup;
      await external.getByRole("heading", { name: "External reference" }).waitFor();
      await external.close();
      if (await primary.getByRole("link", { name: "目录外链接" }).count() || await primary.getByText("[blocked]", { exact: false }).count()) {
        throw new Error("被禁止的链接没有保留为普通文字");
      }
      if (await primary.getByRole("img", { name: "工作目录外的图片" }).count()) throw new Error("显示了工作目录外的图片");
      await primary.getByText("干涉条纹", { exact: true }).waitFor();
      if (!mermaidChunks.length) throw new Error("Mermaid 模块未按需加载");
      if (!await graphic.getByRole("img").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)) throw new Error("测试 SVG 未加载");
      if (attemptedNetwork.length || await page.evaluate(() => "v1Onload" in window || "v1Script" in window)) throw new Error("SVG 执行了代码或发出外链请求");
      await graphic.getByRole("button", { name: "源码", exact: true }).click();
      await graphic.locator(".figure-source").waitFor();
      await graphic.getByRole("button", { name: "复制", exact: true }).click();
      await graphic.getByText("已复制源码", { exact: true }).waitFor();
      await graphic.getByRole("button", { name: "保存到工作目录" }).click();
      await graphic.getByText(/已保存到 figures\/out\//).waitFor();
      await graphic.getByRole("button", { name: "源码", exact: true }).click();
      await primary.getByRole("button", { name: "放大图形：figures/out/fixture.svg" }).first().click();
      await page.getByRole("dialog", { name: "figures/out/fixture.svg" }).waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("dialog", { name: "figures/out/fixture.svg" }).waitFor({ state: "hidden" });
      await primary.locator(".message.assistant").last().screenshot({ path: `${out}/figures.png` });
      await store.append(session.id, record("assistant", "~~~~svg\n<svg><unclosed>\n~~~~", { runtimeId: "google", status: "complete" }));
      await page.reload();
      await primary.getByText("SVG 无法解析", { exact: true }).waitFor();
    } finally { await browser.close(); }
  } finally {
    runner.close();
    server.close();
    if ("closeAllConnections" in server) server.closeAllConnections();
  }
} finally { await rm(root, { recursive: true, force: true }); }
