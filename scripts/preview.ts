// Local screenshot harness: node --import tsx scripts/preview.ts <outDir> [chrome path]
// Starts the real server on fixture data and captures key layouts in Chromium.
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { chromium, type Page } from "playwright";
import { execFileSync } from "node:child_process";
import { snapshotTree } from "../src/git/changes.js";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import type { Runtime } from "../src/server/types.js";
import { oscillator, configCache, feynmanSvg, shortAnswer } from "./preview-data.js";

const out = process.argv[2] ?? "/tmp/rymoux-preview";
const executablePath = process.argv[3] ?? process.env.CHROME;
const root = await mkdtemp(join(tmpdir(), "rymoux-preview-"));
const work = join(root, "workspace", "qed-notes");
await mkdir(join(work, "figures/out"), { recursive: true });
await writeFile(join(work, "figures/out/feynman.svg"), feynmanSvg);
// A Git repository with uncommitted work, and one turn's before/after trees, for the changes view.
const git = (...args: string[]) => execFileSync("git", args, { cwd: work, stdio: "pipe" });
const notes = ["\\section{Compton 散射}", "微分截面由 Klein--Nishina 公式给出：", "\\begin{equation}", "  \\frac{d\\sigma}{d\\Omega} = \\frac{\\alpha^2}{2m^2}\\left(\\frac{\\omega'}{\\omega}\\right)^2\\left(\\frac{\\omega'}{\\omega}+\\frac{\\omega}{\\omega'}-\\sin^2\\theta\\right)", "\\end{equation}", "低能极限下回到 Thomson 截面。", ""];
await writeFile(join(work, "notes.tex"), notes.join("\n"));
git("init", "-q"); git("-c", "user.email=p@x", "-c", "user.name=p", "add", "-A"); git("-c", "user.email=p@x", "-c", "user.name=p", "commit", "-qm", "init");
const before = await snapshotTree(work);
notes.splice(5, 1, "在 $\\omega \\ll m$ 时 $\\omega' \\to \\omega$，回到 Thomson 截面 $\\sigma_T = 8\\pi\\alpha^2/3m^2$。", "高能时截面按 $\\ln(2\\omega/m)/\\omega$ 下降。");
await writeFile(join(work, "notes.tex"), notes.join("\n"));
await writeFile(join(work, "derivation.md"), "# 推导要点\n\n1. 两个树图：s 道和 u 道。\n2. 对极化求和用完备关系。\n");
const after = await snapshotTree(work);
await mkdir(out, { recursive: true });
const token = randomBytes(16).toString("hex");
const port = 4400 + Math.floor(Math.random() * 400);
const store = new Store(join(root, "data"));
// A message containing "后台" keeps its turn running, to show background activity in the sidebar.
const dummy = (): Runtime => ({ alive: false, start: async () => "x", cancel: async () => {}, respond() {}, kill() {},
  prompt: async (_id, input) => { if (input.text.includes("后台")) await new Promise((resolve) => setTimeout(resolve, 60000)); return "end_turn"; } });
const { app } = await createApp({ store, port, token, factory: dummy });
const settings = await store.settings();
await store.saveSettings({ ...settings, activeRuntimeId: "google", configCache });

const main = await store.create({ title: "弹簧振子与示意图", cwd: work }, "google");
await store.append(main.id, record("user", "用弹簧振子举例，配一张图"));
await store.append(main.id, record("assistant", oscillator, { runtimeId: "google", model: "gemini-4-neon", roleName: "经理", status: "complete",
  tools: [{ id: "1", title: "python3 figures/src/feynman.py", status: "completed" }, { id: "2", title: "写入 figures/out/feynman.svg", status: "completed" }] }));
await store.append(main.id, record("user", "图里的顶点 $-ie\\gamma^\\mu$ 表示什么"));
await store.append(main.id, record("assistant", shortAnswer, { runtimeId: "google", model: "gemini-4-neon", roleName: "经理", status: "complete" }));
const wide = ["> 下面这张表是示例引文，用来看表格在引用块里的排版：", ">",
  "> | 步骤 | 写法 | 说明 |", "> |---|---|---|",
  "> | 展开势能 | $V(x)\\approx V(0)+\\tfrac12 V''(0)x^2$ | 线性项为零，$V'(0)=0$，因为原点是平衡点；高次项记为 $\\mathcal O(x^3)$ ✓ |",
  "> | 读出频率 | $\\omega_0^2=V''(0)/m$ | 与劲度系数的定义一致；$(k/m)^{1/2}$ 的量纲是 $\\mathrm{s}^{-1}$，$\\overline{x^2}=A^2/2$ ✓ |",
  "", "这样写可以吗？$\\overline{E}=\\frac{1}{4}kA^2+\\frac{1}{4}m\\omega_0^2A^2=\\frac{1}{2}kA^2+\\frac{3\\lambda}{8}A^4+\\mathcal O(\\lambda^2A^6/k)$"].join("\n");
await store.append(main.id, record("user", wide));
await store.append(main.id, record("assistant", ["可以：:ok[两步的写法都成立]。再补一个词 :term[简谐近似]：它只保留到二次项，因此 :key[$\\overline{E}=\\frac12 kA^2$ 在 $\\lambda A^2\\ll k$ 时成立]。",
  "", "注意 :warn[振幅变大时不能丢掉 $\\lambda$ 项]，否则频率会偏离测量值。"].join("\n"), { runtimeId: "codex", model: "gpt-6.2-sol", roleName: "通用", status: "complete", usage: { input: 18342, cached: 15106, output: 612 }, changes: { before, after } }));
const layeredReply = [
  "可以，按四步走。结论是 :key[$e^+e^-\\to\\mu^+\\mu^-$ 的角分布为 $1+\\cos^2\\theta$（高能极限）]，阈值附近变得各向同性。",
  "",
  ":::detail[振幅只有一个 $s$ 道光子交换图，$\\mathcal M = \\frac{e^2}{s}\\,[\\bar v\\gamma^\\mu u][\\bar u\\gamma_\\mu v]$]",
  "QED 顶点因子为 $-ie\\gamma^\\mu$，光子传播子在费曼规范下为 $-ig_{\\mu\\nu}/q^2$，$q^2=s$。两个顶点和传播子相乘：",
  "$$i\\mathcal M = (-ie)^2\\,\\frac{-i g_{\\mu\\nu}}{s}\\,[\\bar v(p')\\gamma^\\mu u(p)]\\,[\\bar u(k)\\gamma^\\nu v(k')].$$",
  "$q_\\mu q_\\nu$ 项由 Ward 恒等式消去，所以规范选择不影响结果。",
  ":::",
  "",
  ":::detail[对极化求和后，$\\overline{|\\mathcal M|^2}=\\frac{e^4}{4s^2}L^{\\mu\\nu}H_{\\mu\\nu}$]",
  "用完备关系 $\\sum_s u\\bar u=\\slashed p+m$，每条费米子线变成一个迹：",
  "$$L^{\\mu\\nu}=\\operatorname{tr}[(\\slashed p'-m_e)\\gamma^\\mu(\\slashed p+m_e)\\gamma^\\nu].$$",
  "因子 $1/4$ 来自对两个入射粒子的自旋取平均。:warn[保留 $m_\\mu$ 时不能丢掉 $\\beta^2$ 项]。",
  ":::",
  "",
  ":::detail[在质心系缩并后得到 $\\overline{|\\mathcal M|^2}=e^4(2-\\beta^2\\sin^2\\theta)$]",
  "电流守恒使两个张量的时间分量为零，空间部分 $L^{ij}=2s(\\delta^{ij}-\\hat z^i\\hat z^j)$。",
  ":::",
  "",
  "下一步是对立体角积分得到总截面。你想先看积分，还是先画角分布？",
].join("\n");
await store.append(main.id, record("user", "把 e+e- → μ+μ- 的截面推导一遍"));
await store.append(main.id, record("assistant", layeredReply, { runtimeId: "claude", model: "claude-opus-5-5", roleName: "通用", status: "complete" }));
const other = await store.create({ title: "晶格周期势与能带", cwd: work }, "claude");
await store.append(other.id, record("user", "比较近自由电子与紧束缚近似"));
await store.append(other.id, record("assistant", "两种近似的出发点相反。", { runtimeId: "claude", status: "complete" }));
const loose = await store.create({ title: "GPT-6.3 发布了吗" }, "codex");
await store.append(loose.id, record("user", "6.3 astra 发布了吗"));
await store.append(loose.id, record("assistant", "尚未正式发布。", { runtimeId: "codex", status: "complete" }));
const side = await store.create({ title: "费曼图评审", cwd: work, parentId: main.id }, "codex");
await store.append(side.id, record("user", "图里的顶点表示什么"));
await store.append(side.id, record("assistant", "画对了。这是 QED 中电子和正电子湮灭成缪子对的唯一树图，过程为 $e^-e^+ \\to \\gamma^* \\to \\mu^-\\mu^+$。", { runtimeId: "codex", model: "gpt-6.2-sol", roleName: "通用", status: "complete", session: "new" }));
await store.save({ ...(await store.get(side.id))!, bindings: { codex: { runtimeId: "codex", nativeSessionId: "t", cwd: work, roleHash: "x", agentsMdMtime: 0, inFlight: false, lastSyncedSeq: 2 } } });
const second = await store.create({ title: "推导检查", cwd: work, parentId: main.id }, "claude");
await store.append(second.id, record("user", "检查一下截面公式"));

const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await chromium.launch(executablePath ? { executablePath } : {});
async function shot(name: string, width: number, height: number, act: (page: Page) => Promise<void>) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
  await page.goto(`http://127.0.0.1:${port}/?token=${token}`);
  await page.waitForLoadState("networkidle");
  if (process.env.CSS) await page.addStyleTag({ content: process.env.CSS });
  await act(page);
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(out, name + ".png") });
  await page.close();
}
const openMain = async (page: Page) => {
  await page.getByRole("button", { name: "弹簧振子与示意图" }).first().click();
  await page.locator(".thread .katex").first().waitFor();
};
const openSide = async (page: Page) => {
  await openMain(page);
  await page.getByRole("button", { name: "打开协作侧栏" }).click();
  await page.waitForTimeout(400);
  await page.waitForTimeout(500);
};
try {
  const only = process.env.ONLY?.split(",");
  const jobs: [string, number, number, (page: Page) => Promise<void>][] = [
    ["empty", 1280, 820, async (page) => { await page.getByRole("button", { name: "新会话" }).first().click(); }],
    ["drawer-820", 820, 760, openSide],
    ["main-1280", 1280, 820, openMain],
    ["main-scrolled", 1280, 820, async (page) => { await openMain(page); await page.locator(".scroller").first().evaluate((node) => { node.scrollTop = 520; }); }],
    ["both-1160", 1160, 780, openSide],
    ["both-1440", 1440, 900, openSide],
    ["both-980", 980, 760, openSide],
    ["mode-menu", 1280, 820, async (page) => { await openMain(page); await page.locator(".main .mode-pill").first().click(); }],
    ["model-menu", 1280, 820, async (page) => { await openMain(page); await page.locator(".main .model-pill").first().click(); }],
    ["select", 1280, 820, async (page) => { await openMain(page); await page.locator(".main .title-button").first().click();
      await page.getByRole("menuitem", { name: /选择消息导出/ }).click(); await page.locator(".thread .message").nth(1).click(); await page.locator(".thread .message").nth(3).click({ modifiers: ["Shift"] }); }],
    ["jump", 1280, 820, async (page) => { await openMain(page); await page.locator(".scroller").first().evaluate((node) => { node.scrollTop = 0; node.dispatchEvent(new Event("scroll")); }); }],
    ["error", 1280, 820, async (page) => { await openMain(page); await page.route("**/export?*", (route) => route.fulfill({ status: 500, contentType: "application/json",
      body: JSON.stringify({ error: "Command failed: pandoc /var/folders/x/conversation.md --pdf-engine=xelatex [WARNING] Could not convert image figures/out/a.svg: check that rsvg-convert is in path. Error producing PDF. ! LaTeX Error: File `svg.sty' not found.\nmore lines" }) }));
      await page.locator(".main .title-button").first().click(); await page.locator(".menu-chips button", { hasText: "PDF" }).click(); }],
    ["context-menu", 1280, 820, async (page) => { await page.getByRole("button", { name: "晶格周期势与能带" }).first().click({ button: "right" }); }],
    ["dialog", 1280, 820, async (page) => { await page.getByRole("button", { name: "晶格周期势与能带" }).first().click({ button: "right" }); await page.getByRole("menuitem", { name: /删除会话/ }).click(); }],
    ["dark", 1280, 820, async (page) => { await page.evaluate(() => { document.documentElement.dataset.appearance = "dark"; }); await openMain(page); }],
    ["interface", 1280, 820, async (page) => { await page.evaluate(() => { document.documentElement.dataset.typography = "interface"; }); await openMain(page); }],
    ["side-tabs", 1280, 820, async (page) => { await openSide(page); await page.locator(".side-pane [aria-label='侧栏会话与历史 的操作'], .side-pane .pane-actions .icon-button").first().click();
      await page.locator(".menu .menu-item", { hasText: "推导检查" }).click(); await page.waitForTimeout(300); await page.getByRole("button", { name: "新建侧栏标签" }).click(); }],
    ["side-history", 1280, 820, async (page) => { await openSide(page); await page.locator(".side-pane .pane-actions .icon-button").first().click(); }],
    ["side-model-menu", 1280, 640, async (page) => { await openSide(page); await page.locator(".side-pane .model-pill").first().click(); }],
    ["copy-tex", 1280, 820, async (page) => { await openMain(page);
      const copied = await page.evaluate(() => {
        const paragraph = [...document.querySelectorAll(".thread .message.assistant .markdown p")].find((node) => node.querySelector(".katex"))!;
        const range = document.createRange(); range.selectNodeContents(paragraph);
        const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
        const data = new DataTransfer(); const event = new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true });
        paragraph.dispatchEvent(event); return data.getData("text/plain");
      });
      console.log("copied:", JSON.stringify(copied)); }],
    ["wide-user", 1280, 820, async (page) => { await openMain(page); await page.locator(".scroller").first().evaluate((node) => { node.scrollTop = node.scrollHeight; }); }],
    ["ink-dark", 1280, 820, async (page) => { await page.evaluate(() => { document.documentElement.dataset.appearance = "dark"; }); await openMain(page); await page.locator(".scroller").first().evaluate((node) => { node.scrollTop = node.scrollHeight; }); }],
    ["settings", 1280, 820, async (page) => { await page.getByRole("button", { name: /设置/ }).first().click(); }],
    ["find", 1280, 820, async (page) => { await openMain(page); await page.locator(".main .scroller").first().click({ position: { x: 5, y: 5 } });
      await page.keyboard.press("Control+f"); await page.keyboard.type("费曼图"); await page.keyboard.press("Enter"); await page.waitForTimeout(600); }],
    ["drop", 1280, 820, async (page) => { await openMain(page); await page.evaluate(() => {
      const data = new DataTransfer(); data.items.add(new File(["x"], "notes.pdf", { type: "application/pdf" }));
      document.querySelector(".main .scroller")!.dispatchEvent(new DragEvent("dragenter", { dataTransfer: data, bubbles: true, cancelable: true })); }); }],
    ["activity", 1280, 820, async (page) => {
      await page.evaluate(() => localStorage.setItem("rymoux.unread", JSON.stringify([document.title && "" ])));
      await openMain(page);
      const ids = await page.evaluate(async () => (await (await fetch("/api/sessions")).json()) as { id: string; title: string }[]);
      const band = ids.find(({ title }) => title === "晶格周期势与能带")!;
      await page.evaluate((id) => fetch(`/api/sessions/${id}/turns`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "后台跑一个长推导" }) }), band.id);
      await page.waitForTimeout(800); }],
    ["scrollcheck", 1280, 820, async (page) => { await openMain(page); await page.waitForTimeout(600);
      console.log("scroll", await page.locator(".main:not(.fresh) .scroller").first().evaluate((node) => [node.scrollTop, node.scrollHeight, node.clientHeight])); }],
    ["review", 1280, 820, async (page) => { await openMain(page);
      await page.getByRole("button", { name: "独立核对" }).last().click(); await page.waitForTimeout(700); }],
    ["changes", 1440, 900, async (page) => { await openMain(page);
      await page.locator(".turn-changes").last().click(); await page.waitForTimeout(500);
      await page.locator(".change-row").first().click().catch(() => undefined); await page.waitForTimeout(500); }],
    ["changes-all", 1440, 900, async (page) => { await openMain(page); await page.locator(".changes-chip").click(); await page.waitForTimeout(800); }],
    ["worktree-draft", 1280, 820, async (page) => { await page.getByRole("button", { name: "新会话" }).first().click(); await page.waitForTimeout(500); }],
    ["layered", 1280, 900, async (page) => { await openMain(page); await page.locator(".scroller").first().evaluate((node) => { node.scrollTop = node.scrollHeight; }); }],
    ["layered-open", 1280, 900, async (page) => { await openMain(page); await page.locator(".fold > summary").nth(1).click(); await page.waitForTimeout(300);
      await page.locator(".scroller").first().evaluate((node) => { node.scrollTop = node.scrollHeight; }); }],
    ["layered-dark", 1280, 900, async (page) => { await page.evaluate(() => { document.documentElement.dataset.appearance = "dark"; }); await openMain(page);
      await page.locator(".fold > summary").nth(1).click(); await page.locator(".scroller").first().evaluate((node) => { node.scrollTop = node.scrollHeight; }); }],
    ["comfortable", 1280, 820, async (page) => { await openMain(page); await page.locator(".scroller").first().evaluate((node) => { node.scrollTop = node.scrollHeight; }); }],
    ["compact", 1280, 820, async (page) => { await page.evaluate(() => { document.documentElement.dataset.density = "compact"; }); await openMain(page);
      await page.locator(".scroller").first().evaluate((node) => { node.scrollTop = node.scrollHeight; }); }],
    ["compact-settings", 1280, 820, async (page) => { await page.getByRole("button", { name: /设置/ }).first().click(); }],
    ["hidden-sidebar", 1280, 820, async (page) => { await openMain(page); await page.getByRole("button", { name: "隐藏侧边栏" }).first().click(); }],
  ];
  for (const [name, width, height, act] of jobs) {
    if (only && !only.includes(name)) continue;
    try { await shot(name, width, height, act); console.log("ok", name); }
    catch (error) { console.log("fail", name, String(error).split("\n")[0]); }
  }
} finally {
  await browser.close();
  server.close();
}
