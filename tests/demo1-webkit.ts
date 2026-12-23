// DEMO1 in a packaged Rymoux Demo, as on a new Mac: an empty home folder and a PATH of system folders only.
// Usage: node --import tsx tests/demo1-webkit.ts "/path/Rymoux Demo.app"
// First with no CLI at all, then with Claude Code and Codex installed but not signed in.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { webkit } from "playwright";

const resources = resolve(process.argv[2], "Contents/Resources");
const codex = ["/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex", join(homedir(), ".local/bin/codex")].find(existsSync);
const browser = await webkit.launch();

async function newMac(name: string, commands: Record<string, string>, check: (page: import("playwright").Page, home: string) => Promise<void>) {
  const home = await mkdtemp(join(tmpdir(), "rymoux-demo1-"));
  const socket = createServer();
  await new Promise<void>((done) => socket.listen(0, "127.0.0.1", done));
  const port = String((socket.address() as AddressInfo).port);
  await new Promise<void>((done) => socket.close(() => done()));
  await mkdir(join(home, ".local/bin"), { recursive: true });
  for (const [command, target] of Object.entries(commands)) await symlink(target, join(home, ".local/bin", command));
  const server = spawn(join(resources, "bin/node"), [join(resources, "src/server/index.mjs")], { cwd: resources, stdio: ["ignore", "pipe", "inherit"], env: {
    HOME: home, TMPDIR: tmpdir(), PATH: [join(resources, "bin"), join(home, ".local/bin"), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"),
    RYMOUX_DATA_DIR: join(home, ".rymoux-demo"), RYMOUX_SERVER_PORT: port, RYMOUX_URL_SCHEME: "rymoux-demo", RYMOUX_VERSION: "Rymoux Demo 测试", RYMOUX_BASE: "测试", RYMOUX_CONTACT: "author@example.org" } });
  try {
    const url = await new Promise<string>((done, fail) => {
      const timer = setTimeout(() => fail(new Error("服务没有启动")), 15_000);
      server.stdout.on("data", (text) => { const found = /http:\S+/.exec(String(text)); if (found) { clearTimeout(timer); done(found[0]); } });
    });
    const page = await browser.newPage({ viewport: { width: 1160, height: 860 }, deviceScaleFactor: 2 });
    page.setDefaultTimeout(12_000);
    await page.goto(url);
    const list = page.locator(".runtime-checks");
    await list.waitFor();   // opened by itself
    await page.waitForFunction(() => !document.querySelector(".runtime-checks")?.textContent?.includes("检测中"), undefined, { timeout: 20_000 });
    await page.waitForTimeout(400);   // faded in
    await page.screenshot({ path: resolve(`tasks/evidence/DEMO1-${name}.png`) });
    await check(page, home);
    // Not again once it has been seen.
    await page.reload();
    await page.locator("form.composer").waitFor();
    assert.equal(await list.count(), 0);
  } finally {
    server.kill();
    await new Promise((done) => server.once("exit", done));
    await rm(home, { recursive: true, force: true });
  }
}
const state = (page: import("playwright").Page, label: string) => page.locator(".runtime-checks li", { has: page.locator("strong", { hasText: new RegExp(`^${label}$`) }) });

try {
  await Promise.all([
    newMac("not-installed", {}, async (page, home) => {
      for (const label of ["Claude Code", "Codex", "Antigravity"]) assert.equal(await state(page, label).locator("span").innerText(), "未安装");
      assert.match(await state(page, "Codex").innerText(), /curl -fsSL https:\/\/chatgpt\.com\/codex\/install\.sh \| sh\s+~\/\.local\/bin\/codex login/);
      await page.getByRole("tab", { name: "下派" }).click();
      await page.locator(".tier-summary", { hasText: "未安装" }).first().waitFor();
      assert.equal(await page.locator(".tier-summary", { hasText: "未安装" }).count(), existsSync("/Applications/DeepSeek Harness.app") ? 1 : 2);
      await page.screenshot({ path: resolve("tasks/evidence/DEMO1-tiers.png") });
      // The Help menu's item opens the advanced tab, where the author's address is a mail link.
      await page.evaluate(() => window.dispatchEvent(new Event("rymoux:contact")));
      const mail = page.getByRole("link", { name: "author@example.org" });
      await mail.waitFor();
      assert.match((await mail.getAttribute("href"))!, /^mailto:author@example\.org\?subject=.+&body=.+/);
      await page.waitForTimeout(400);
      await page.screenshot({ path: resolve("tasks/evidence/DEMO2-contact.png") });
      const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "导出诊断信息" }).click()]);
      const report = await readFile((await download.path())!, "utf8");
      assert.match(report, /版本：Rymoux Demo 测试\n基于：测试\n系统：macOS \d/);
      assert.match(report, /Antigravity：未安装/);
      assert.ok(!report.includes(home));
      console.log(report);
    }),
    codex ? newMac("signed-out", { claude: join(homedir(), ".local/bin/claude"), "claude-agent-acp": join(homedir(), ".local/bin/claude-agent-acp"), codex }, async (page) => {
      for (const label of ["Claude Code", "Codex"]) assert.equal(await state(page, label).locator("span").innerText(), "未登录");
      assert.match(await state(page, "Claude Code").innerText(), /~\/\.local\/bin\/claude auth login/);
    }) : console.log("本机没有 Codex，跳过“未登录”检查"),
  ]);
  console.log("通过");
} finally { await browser.close(); }
