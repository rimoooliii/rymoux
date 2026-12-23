// I18N1 in a real page. Run after npm run build with node --import tsx tests/i18n1-webkit.ts [screenshots folder].
// English at once from Settings, without a reload: the draft stays, a reply on its way goes on. Then every surface in
// English: made-up English content, so any Chinese left on the page is a text without its English. Texts that do not fit
// are listed. Screenshots go to tasks/evidence/.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { webkit, type Page } from "playwright";
import { createApp } from "../src/server/index.js";
import { writeCard } from "../src/server/knowledge.js";
import { saveSpec } from "../src/server/specs.js";
import { record, Store } from "../src/server/store.js";

const evidence = resolve(process.argv[2] ?? "tasks/evidence");
await mkdir(evidence, { recursive: true });
const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await mkdtemp(join(tmpdir(), "rymoux-i18n1-"));
const project = join(root, "group-theory");
await mkdir(join(project, "src"), { recursive: true });
await writeFile(join(project, "src", "levels.py"), "def level(n):\n    return n + 0.5\n");
await writeFile(join(project, "notes.md"), "# Notes\n");
const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=t@x", "-c", "user.name=t", ...args], { cwd: project, stdio: "pipe" });
git("init", "-q"); git("add", "-A"); git("commit", "-qm", "init");
await writeFile(join(project, "notes.md"), "# Notes\n\nThe trace is a class function.\n");
const store = new Store(join(root, "data"));
await store.init();
const settings = await store.settings();
settings.runtimes = settings.runtimes.filter(({ id }) => ["claude", "dsh", "deepseek"].includes(id));
settings.activeRuntimeId = "claude";
const agent = (name: string) => ({ command: process.execPath, args: ["--import", import.meta.resolve("tsx"), resolve("tests", name)] });
Object.assign(settings.runtimes.find(({ id }) => id === "claude")!, agent("fake-agent.ts"));
settings.configCache = { claude: [{ id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "default", options: [{ value: "default", name: "Default" }, { value: "plan", name: "Plan" }, { value: "acceptEdits", name: "Accept" }, { value: "auto", name: "Auto" }] },
  { id: "model", name: "Model", category: "model", type: "select", currentValue: "sonnet", options: [{ value: "sonnet", name: "Sonnet" }, { value: "opus", name: "Opus" }] }] };
await store.saveSettings(settings);
const main = await store.create({ title: "Characters of finite groups", cwd: project }, "claude");
const question = record("user", "What is a character?"), answer = record("assistant", "It is the **trace** of a representation, $\\chi(g)=\\operatorname{tr}D(g)$, and so it is constant on conjugacy classes.\n\n:::detail[Characters of irreducible representations are orthonormal]\nBy Schur’s lemma.\n:::",
  { runtimeId: "claude", model: "opus", status: "complete", tools: [{ id: "1", title: "修改文件", status: "completed" }, { id: "2", title: "已自动允许作图：python3 figures/a.py", status: "completed" }], usage: { input: 18342, cached: 15106, output: 612 },
    delegations: [{ items: ["d1", "d2"], workers: [], files: 1 }] } as never);
await store.append(main.id, question); await store.append(main.id, answer);
await store.append(main.id, record("user", "And how do I decompose one?"));
await store.append(main.id, record("assistant", "", { runtimeId: "claude", status: "failed", error: "已强制终止，文件可能已被修改" }));
const side = await store.create({ title: "Projection operators", cwd: project, parentId: main.id }, "claude");
await store.append(side.id, record("user", "How do projectors follow from characters?"));
await store.append(side.id, record("assistant", "Weight each group element by the conjugate character.", { runtimeId: "claude", status: "complete" }));
const loose = await store.create({ title: "Spherical harmonics" }, "claude");
await store.append(loose.id, record("user", "Why spherical harmonics?"));
await store.create({ cwd: project }, "claude");
await saveSpec(store, { name: "House style", text: "- Describe the phenomenon first\n- One thing to a sentence" });
await saveSpec(store, { name: "Checklist for proofs", text: "State every condition." }, "agent");
await writeCard(store, { kind: "文字", topic: "Representations", tags: ["groups"], links: [], sessionId: main.id, messageId: answer.id, title: "Orthogonality", text: "Irreducible characters are orthonormal.", verified: true });
await writeCard(store, { kind: "公式", topic: "", tags: [], links: [], sessionId: main.id, messageId: answer.id, title: "Trace", text: "$\\chi(g)$", verified: false });
// Two delegated tasks as the server keeps them, both ended.
const item = (id: string, goal: string, more: object) => ({ id, parent: main.id, batch: 1, created: Date.now() - 90_000, elapsed: 61, web: true, granted: [], workers: [], reads: {}, ownPaths: [], conflicts: [], rejected: 0, tools: 3,
  consumed: true, delivered: true, recorded: true, task: { goal, scope: [], writes: ["src"], dependsOn: [], verify: true }, ...more });
await writeFile(join(store.sessionDir(main.id), "delegation.json"), JSON.stringify({ next: 3, batch: 1, outbox: [], items: [
  item("d1", "Check the character table of S4", { status: "failed", tierId: "primary", reason: "超过 30 分钟，交给「经济」档接着做", limitNote: "主会话是只读模式，worker 也按只读执行" }),
  item("d2", "Collect three references on projection operators", { status: "cancelled", tierId: "economy", reason: "开始前被停止" })] }));
const { app, runner } = await createApp({ store: new Store(join(root, "data")), port, token: "t" });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
const leftovers = new Set<string>(), tight = new Set<string>();
/** Chinese on the page (text, hover texts, labels, placeholders) and buttons, labels and menu rows whose text does not fit. */
async function inspect(page: Page, where: string) {
  const found = await page.evaluate(() => {
    const han = /[\u3400-\u9fff]/, seen = (node: Element) => (node as HTMLElement).checkVisibility({ visibilityProperty: true });
    const chinese: string[] = [], cramped: string[] = [];
    for (const node of document.querySelectorAll("body *")) {
      if (["SCRIPT", "STYLE"].includes(node.tagName) || !seen(node)) continue;
      const own = [...node.childNodes].filter((child) => child.nodeType === 3).map((child) => child.textContent).join("").trim();
      for (const text of [own, ...["title", "aria-label", "placeholder", "alt"].map((name) => node.getAttribute(name) ?? ""), node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement ? node.value : ""]) if (han.test(text) && text !== "Language / 语言" && text !== "简体中文") chinese.push(text.slice(0, 90));
      const box = node as HTMLElement, style = getComputedStyle(node);
      if (own && node.closest("button, label, .menu, h2, h3, .segmented, header, .pill, .settings-panel") && !node.closest(".nav-row, pre, textarea, .thread, .activity-goal, .activity-line, .katex")
        && (box.scrollWidth > box.clientWidth + 1 && style.display !== "inline" && box.clientWidth > 0)) cramped.push(own.slice(0, 60) + ` (${box.clientWidth} of ${box.scrollWidth})`);
    }
    return { chinese, cramped };
  });
  for (const text of found.chinese) leftovers.add(where + ": " + text);
  for (const text of found.cramped) tight.add(where + ": " + text);
}
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, deviceScaleFactor: 2 });
  page.setDefaultTimeout(8000);
  await page.addInitScript("globalThis.__name = (value) => value");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${port}/?token=t`);
  const shown = page.locator(".pane-slot:not([hidden]) > .main"), composer = shown.locator('textarea');
  // ---- in Chinese, as before; a draft; a reply on its way
  await page.locator('.nav-main[title="Characters of finite groups"]').click();
  await shown.locator("article.assistant").first().waitFor();
  assert.equal(await page.locator(".new-chat").innerText(), "新会话");
  await composer.fill("cancel"); await composer.press("Enter");
  await shown.locator(".musing").waitFor();
  await composer.fill("A draft that must stay");
  await page.evaluate(() => { (window as unknown as { same: boolean }).same = true; });
  await page.locator(".sidebar-foot .nav-row").nth(1).click();
  await page.locator(".settings-panel select").first().selectOption("en");
  await page.waitForFunction(() => document.querySelector(".new-chat")?.textContent === "New conversation");
  assert.equal(await page.locator(".settings-panel h2").first().innerText(), "Settings");
  await page.keyboard.press("Escape");
  await page.locator('.settings-panel button[aria-label^="Close"]').first().click().catch(() => undefined);
  assert.equal(await page.evaluate(() => (window as unknown as { same?: boolean }).same), true, "without a reload");
  assert.equal(await composer.inputValue(), "A draft that must stay");
  await page.waitForFunction(() => /^[A-Z][a-z ]+…$/.test(document.querySelector(".pane-slot:not([hidden]) .musing-word")?.textContent ?? ""));
  assert.equal(runner.isRunning(main.id), true, "the reply goes on");
  await inspect(page, "replying");
  await runner.stop(main.id);
  await shown.locator(".musing").waitFor({ state: "detached" });
  await composer.fill("");
  // ---- every surface, light then dark
  const panel = page.locator(".settings-panel");
  const close = async () => { await page.keyboard.press("Escape"); for (const button of await page.locator('.modal button[aria-label^="Close"], dialog button[aria-label^="Close"], .settings-panel > header .icon-button').filter({ visible: true }).all()) await button.click().catch(() => undefined); };
  const shot = async (name: string) => { await page.waitForTimeout(350); await page.screenshot({ path: join(evidence, `I18N1-${name}.png`) }); };
  for (const theme of ["light", "dark"]) {
    await page.evaluate((theme) => { document.documentElement.dataset.appearance = theme; }, theme);
    await page.waitForTimeout(200);
    await inspect(page, "conversation"); await shot("conversation-" + theme);
    await shown.locator('button[aria-label="Delegation activity"]').click();
    await page.locator(".activity-row").first().waitFor();
    await inspect(page, "delegation"); await shot("delegation-" + theme);
    await shown.locator('button[aria-label="Delegation activity"]').click();
    for (const [index, name] of ["general", "replies", "delegate", "runtimes", "advanced"].entries()) {
      if (!await panel.count()) await page.locator(".sidebar-foot .nav-row").nth(1).click();
      await panel.locator('[role="tab"]').nth(index).click();
      await page.waitForTimeout(150);
      if (name === "delegate") await panel.locator("details.tier-settings summary").nth(1).click();
      await inspect(page, "settings " + name);
      if (["general", "delegate"].includes(name)) await shot(`settings-${name}-${theme}`);
    }
    await close();
    await page.locator(".sidebar .nav-row", { hasText: "Guidelines" }).click();
    await page.locator("text=House style").first().click();
    await inspect(page, "guidelines"); await shot("guidelines-" + theme);
    await close();
    await page.locator(".new-chat").click();
    await page.locator('.nebula canvas:not([data-state="loading"])').waitFor();
    await page.waitForTimeout(1500);
    await inspect(page, "new conversation"); await shot("new-" + theme);
    if (theme === "light") {
      for (const menu of [".mode-pill", ".role-pill", ".model-pill", ".spec-pill"]) {
        const button = page.locator("main.main.fresh " + menu).first();
        if (!await button.count()) continue;
        await button.click(); await page.waitForTimeout(120); await inspect(page, "menu " + menu); await page.keyboard.press("Escape");
      }
    }
    await page.locator('.nav-main[title="Characters of finite groups"]').click();
  }
  // ---- the rest, once
  await shown.locator(".title-button").first().click(); await inspect(page, "title menu"); await page.keyboard.press("Escape");
  await page.locator('.nav-main[title="Characters of finite groups"]').click({ button: "right" }); await inspect(page, "conversation menu"); await page.keyboard.press("Escape");
  await page.locator(".project-row .nav-main").first().click({ button: "right" }); await inspect(page, "project menu"); await page.keyboard.press("Escape");
  await page.locator(".sidebar .nav-row", { hasText: "Collection" }).click(); await page.waitForTimeout(300); await inspect(page, "collection"); await close();
  await page.locator(".sidebar-foot .nav-row").first().click(); await page.waitForTimeout(150); await inspect(page, "roles"); await close();
  await page.locator(".sidebar .search input").fill("character"); await page.waitForTimeout(600); await inspect(page, "search"); await page.locator(".sidebar .search input").fill("");
  await shown.locator('button[aria-label="Code"]').click();
  await page.locator(".code-pane").waitFor(); await page.waitForTimeout(500);
  await page.locator(".code-pane >> text=levels.py").first().click().catch(() => undefined); await page.waitForTimeout(500);
  await inspect(page, "code column"); await shot("code-light");
  await page.locator(".code-pane button[title^='Run']").first().click().catch(() => undefined); await page.waitForTimeout(900); await inspect(page, "run");
  await shown.locator('button[aria-label="Code"]').click();
  await shown.locator(".changes-chip").click(); await page.waitForTimeout(500); await inspect(page, "changes");
  await page.locator(".side-pane .side-new").click(); await page.waitForTimeout(300); await inspect(page, "aside"); await shot("aside-dark");
  await page.locator('.side-pane button[aria-label="Hide asides"]').filter({ visible: true }).click();
  // ---- a narrow window
  await page.evaluate(() => { document.documentElement.dataset.appearance = "light"; });
  await page.setViewportSize({ width: 660, height: 720 });
  await page.waitForTimeout(400); await inspect(page, "narrow conversation"); await shot("narrow-conversation");
  await page.locator(".new-chat").click(); await page.waitForTimeout(1200); await inspect(page, "narrow new conversation"); await shot("narrow-new");
  await page.locator(".sidebar-foot .nav-row").nth(1).click(); await page.waitForTimeout(200); await inspect(page, "narrow settings"); await shot("narrow-settings");
  // ---- and back
  await panel.locator("select").first().selectOption("zh");
  await page.waitForFunction(() => document.querySelector(".new-chat")?.textContent === "新会话");
  assert.deepEqual(errors, []);
  if (tight.size) console.log("does not fit:\n" + [...tight].join("\n"));
  assert.deepEqual([...leftovers], [], "Chinese left in the English interface");
  console.log("I18N1 WebKit passed");
} finally {
  await browser.close();
  runner.close();
  server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await runner.settle();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
