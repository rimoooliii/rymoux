// DEMO1: a variant's data folder, link scheme and first run; runtimes that are not installed; the exported diagnostics.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { homedir, hostname, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, test } from "vitest";
import { anonymous, ErrorLog } from "../src/server/diagnostics.js";
import { createApp } from "../src/server/index.js";
import { Store } from "../src/server/store.js";
import { onWindows, repository, rx, remove } from "./here.js";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "rymoux-demo1-")); });
afterEach(async () => { await remove(root); });

async function setup(firstRun = false) {
  const store = new Store(join(root, "data"));
  await store.init();
  const settings = await store.settings();
  // Real runtimes (no factory), all pointing at commands that do not exist: nothing is ever started.
  settings.runtimes = settings.runtimes.map((runtime) => runtime.command ? { ...runtime, command: join(root, "missing", runtime.id) } : runtime);
  await store.saveSettings(settings);
  const made = await createApp({ store, port: 4327, token: "t", firstRun });
  const get = (path: string) => made.app.request(path, { headers: { host: "127.0.0.1:4327", cookie: "rymoux=t" } });
  return { store, ...made, get };
}

test("work for a tier whose runtime is not installed is refused at once and nothing is queued", async () => {
  const { store, delegations, get } = await setup();
  const cwd = join(root, "project");
  await mkdir(cwd);
  const main = await store.create({ cwd }, "claude");
  await expect(delegations.delegate(main.id, { tasks: [{ goal: "读一遍" }] })).rejects.toThrow("「经济」档的运行时 DeepSeek Harness 未安装");
  await expect(delegations.delegate(main.id, { tasks: [{ goal: "读一遍", tier: "主力" }] })).rejects.toThrow("「主力」档的运行时 Claude Code 未安装");
  expect((await delegations.list({ parent: main.id })).groups).toEqual([]);
  const status = await (await get("/api/status")).json() as { runtimes: { id: string; installed: boolean }[] };
  expect(status.runtimes.map(({ id, installed }) => [id, installed])).toEqual([["claude", false], ["codex", false], ["google", false], ["dsh", false], ...(onWindows ? [] : [["deepseek", true]])]);
});

test("a new data folder opens the runtime check once, with install and sign-in commands", async () => {
  const { get } = await setup(true);
  expect((await (await get("/api/status")).json() as { firstRun?: boolean }).firstRun).toBe(true);
  const checks = await (await get("/api/runtime-check")).json() as { id: string; state: string; commands?: string[] }[];
  const codex = checks.find(({ id }) => id === "codex")!;
  expect(codex.state).toBe("missing");
  expect(codex.commands).toEqual(onWindows ? ["irm https://chatgpt.com/codex/install.ps1 | iex", expect.stringMatching(/^(?:codex|& '[^']*\\codex\.exe') login$/i)] : ["curl -fsSL https://chatgpt.com/codex/install.sh | sh", expect.stringMatching(/\/codex login$/)]);
  expect(checks.find(({ id }) => id === "claude")!.commands!.at(-1)).toMatch(onWindows ? /^(?:claude|[A-Za-z]:\\[^\s']+\\claude\.exe|& '[^']*\\claude\.exe') auth login$/i : /\/claude auth login$/);
  expect((await (await get("/api/status")).json() as { firstRun?: boolean }).firstRun).toBeUndefined();
});

test("diagnostics carry recent errors without the user's name, mail or keys", async () => {
  const text = anonymous("ENOENT /Users/alice/work/a.tex; alice@example.org; host alice-mac; Bearer abc.def; sk-" + "abcdefghijklmnop1234; malice", "/Users/alice", "alice");
  expect(text).toBe("ENOENT ~/work/a.tex; [email]; host ~-mac; [redacted]; [redacted]; malice");
  const { get } = await setup();
  new ErrorLog(join(root, "data")).add("回合", "连接中断\n第二行可能含对话内容");
  const report = await (await get("/api/diagnostics")).text();
  expect(report).toContain("- Codex：未安装");
  expect(report).toContain("回合  连接中断");
  expect(report).not.toContain("第二行");
});

test("rx keeps its logs in the data folder it is given", async () => {
  const { RYMOUX_RX_DIR: _inherited, ...env } = process.env;
  await promisify(execFile)(rx[0], [...rx.slice(1), "node", "--version"], { env: { ...env, RYMOUX_DATA_DIR: join(root, "variant") } });
  expect(await readFile(join(root, "variant", "rx", "runs.jsonl"), "utf8")).toContain("\"argv\":[\"node\",\"--version\"]");
});

test("the privacy scan stops at the user's name, home folder and key-shaped strings, and passes ordinary files", async () => {
  const scan = async (name: string, content: string | Buffer) => {
    const folder = await mkdtemp(join(root, "scan-"));
    await writeFile(join(folder, name), content);
    return promisify(execFile)(process.execPath, [repository("scripts/scan-private.mjs"), folder],
      { cwd: repository("") }).then(() => "", (error: { stderr: string }) => error.stderr);
  };
  expect(await scan("host.txt", "COMPUTERNAME=" + hostname())).toContain("发现主机名");
  expect(await scan("wide-host.bin", Buffer.from("\\\\" + hostname() + "\\docs", "utf16le"))).toContain("发现主机名");
  const user = userInfo().username, body = "aB3dE5fG7hJ9kL1mN2pQ4";
  expect(await scan("a.txt", "made by " + user)).toContain("发现用户名");
  expect(await scan(user + "-notes.txt", "x")).toContain("发现用户名");
  expect(await scan("wide.bin", Buffer.from(user, "utf16le"))).toContain("发现用户名");
  expect(await scan("b.txt", homedir() + "/x")).toContain("发现主目录");
  for (const key of ["sk-" + body, "sk-ant-" + "api03-" + body, "sk-proj-" + "a-b_" + body, "AKIA" + "ABCDEFGH12345678", "ghp_" + body + body]) {
    expect(await scan("k.txt", "key=" + key)).toContain("发现形似密钥");
  }
  expect(await scan("ok.txt", `x${user}x mask-image-something-long-enough sk-short`)).toBe("");
});
