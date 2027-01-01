// CODE1: the code column never overwrites a change made elsewhere, stays inside the working folder, and tells every
// conversation once what the user changed by hand.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fileSnapshot, turnFiles } from "../src/server/conversation.js";
import { createApp } from "../src/server/index.js";
import { Store } from "../src/server/store.js";
import { keep, keptTurns, snapshot, versionStore } from "../src/server/versions.js";
import { titleFrom } from "../src/server/title.js";
import { quotedText, splitQuoted } from "../src/web/quoted.js";
import type { RunEvent, Runtime } from "../src/server/types.js";
import { desktopApp, onWindows, remove } from "./here.js";

let root: string, project: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "rymoux-code-")));
  project = join(root, "physics");
  await mkdir(join(project, "src"), { recursive: true });
});
afterEach(async () => { await remove(root); });

async function setup(work: (text: string, emit: (event: RunEvent) => void) => Promise<void> = async () => {}) {
  const store = new Store(join(root, "data"));
  await store.init();
  const prompts: string[] = [];
  const { app, runner } = await createApp({ store, port: 4317, token: "t", factory: (config, emit): Runtime => ({
    alive: true, async start() { return config.id + "-" + Math.random(); }, async restore() { return true; }, async cancel() {}, respond() {}, kill() {},
    async prompt(_id, input) { prompts.push(input.text); await work(input.text, emit); emit({ type: "text", text: "好" }); return "end_turn"; },
  }) });
  const call = async (path: string, method = "GET", body?: unknown) => {
    const response = await app.request("/api/sessions/" + path, { method, headers: { host: "127.0.0.1:4317", cookie: "rymoux=t", "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const lines = response.headers.get("content-type")?.startsWith("application/x-ndjson");
    return { status: response.status, body: lines ? (await response.text()).trim().split("\n").map((line) => JSON.parse(line)) : await response.json() as any };
  };
  const turn = async (id: string, text: string) => {
    // The turn before is saved a moment before it counts as over.
    await runner.finished(id);
    expect(runner.isRunning(id)).toBe(false);
    expect((await call(id + "/turns", "POST", { text })).status).toBe(202);
    await runner.finished(id);
    expect(runner.isRunning(id)).toBe(false);
  };
  return { store, runner, call, turn, prompts };
}

test("saves over the version that was read, and never over another one", async () => {
  const { store, call } = await setup();
  const file = join(project, "src/levels.py");
  await writeFile(file, "\ufeffomega = 2.0\r\n", { mode: 0o755 });
  const { id } = await store.create({ cwd: project }, "claude");
  const read = (await call(id + "/code?path=" + encodeURIComponent(file))).body;
  expect(read).toMatchObject({ path: "src/levels.py", kind: "text", text: "\ufeffomega = 2.0\r\n" });
  const saved = await call(id + "/code", "PUT", { path: read.path, text: "\ufeffomega = 3.0\r\n", hash: read.hash });
  expect(saved.status).toBe(200);
  expect(await readFile(file, "utf8")).toBe("\ufeffomega = 3.0\r\n");
  expect((await stat(file)).mode & 0o777).toBe(onWindows ? 0o666 : 0o755);
  // An agent writes in between: the older version cannot be saved over it.
  await writeFile(file, "omega = 9.0\n");
  const stale = await call(id + "/code", "PUT", { path: read.path, text: "omega = 4.0\n", hash: saved.body.hash });
  expect(stale.status).toBe(409);
  expect(stale.body.file.text).toBe("omega = 9.0\n");
  expect(await readFile(file, "utf8")).toBe("omega = 9.0\n");
});

test("only the working folder's files; binary files are not text", async () => {
  const { store, call } = await setup();
  await writeFile(join(root, "secret.txt"), "x");
  await symlink(join(root, "secret.txt"), join(project, "link.txt"));
  await writeFile(join(project, "data.bin"), Buffer.from([1, 0, 2]));
  await mkdir(join(project, ".git"));
  const { id } = await store.create({ cwd: project }, "claude");
  for (const path of ["../secret.txt", "link.txt", join(root, "secret.txt")]) {
    expect((await call(id + "/code?path=" + encodeURIComponent(path))).status, path).toBe(400);
    expect((await call(id + "/code", "PUT", { path, text: "y", hash: "" })).status, path).toBe(400);
  }
  expect(await readFile(join(root, "secret.txt"), "utf8")).toBe("x");
  expect((await call(id + "/code?path=data.bin")).body.kind).toBe("other");
  expect((await call(id + "/tree")).body.map(({ name }: { name: string }) => name)).toEqual(["src", "data.bin", "link.txt"]);
});

test("the editor and its side tab hear about hand edits once, without leaking them to another main conversation", async () => {
  const { store, call, turn, prompts } = await setup();
  const file = join(project, "a.py");
  await writeFile(file, "x = 1\ny = 1\n");
  const main = await store.create({ cwd: project }, "claude"), other = await store.create({ cwd: project }, "codex");
  const side = await store.create({ cwd: project, parentId: main.id }, "codex");
  await turn(main.id, "开始"); await turn(other.id, "开始"); await turn(side.id, "开始");
  let { hash } = (await call(main.id + "/code?path=a.py")).body;
  for (const text of ["x = 2\ny = 1\n", "x = 3\ny = 1\n"]) hash = (await call(main.id + "/code", "PUT", { path: "a.py", text, hash })).body.hash;
  await turn(main.id, "继续");
  expect(prompts.at(-1)).toContain("-x = 1\n+x = 3");
  expect((await store.messages(main.id)).findLast(({ role }) => role === "user")?.edits).toHaveLength(1);
  await turn(main.id, "再继续");
  expect(prompts.at(-1)).not.toContain("动手改了");
  // An agent's own change in between is not reported as the user's.
  await writeFile(file, "x = 3\ny = 7\n");
  hash = (await call(main.id + "/code?path=a.py")).body.hash;
  await call(main.id + "/code", "PUT", { path: "a.py", text: "x = 4\ny = 7\n", hash });
  await turn(other.id, "看看");
  if (onWindows) {
    expect(prompts.at(-1)).not.toContain("动手改了");
    expect((await store.messages(other.id)).at(-2)?.edits).toBeUndefined();
  }
  await turn(side.id, "看看");
  expect(prompts.at(-1)).toContain("-x = 1\n+x = 3");
  expect(prompts.at(-1)).toContain("-x = 3\n+x = 4");
  expect(prompts.at(-1)).not.toContain("+y = 7");
  // A conversation that starts now reads the files as they are.
  await turn((await store.create({ cwd: project }, "claude")).id, "你好");
  expect(prompts.at(-1)).not.toContain("动手改了");
});

test("the page hears when a turn really changes files; a reply lists the code it wrote", async () => {
  let release = () => {};
  const { store, runner, call } = await setup(async (_text, emit) => {
    emit({ type: "tool", id: "e", title: "edit", kind: "edit", status: "pending", paths: [join(project, "new.py")] });
    await new Promise<void>((resolve) => { release = resolve; });
    emit({ type: "tool", id: "e", status: "completed" });
    await new Promise<void>((resolve) => { release = resolve; });
  });
  const { id } = await store.create({ cwd: project }, "claude");
  await call(id + "/turns", "POST", { text: "写" });
  await vi.waitFor(() => expect(runner.snapshot(id)?.tools).toHaveLength(1));
  expect(runner.activity()[id].editing).toBeUndefined();
  release();
  await vi.waitFor(() => expect(runner.activity()[id].editing).toBe(true));
  release();
  await runner.settle();
  await writeFile(join(project, "old.py"), "1");
  const before = await fileSnapshot(project);
  await mkdir(join(project, "dist"));
  for (const path of ["src/levels.py", "old.py", "dist/app.js", "levels.csv"]) { await new Promise((resolve) => setTimeout(resolve, 5)); await writeFile(join(project, path), "2"); }
  expect(await turnFiles(project, before, [], "")).toEqual(["levels.csv", "old.py", "src/levels.py"]);
});

test("a question about quoted code is named after the question", () => {
  expect(titleFrom("> `src/levels.py` 第 10–11 行：\n> ```py\n> return n\n> ```\n\n零点能从哪里来？")).toBe("零点能从哪里来");
});

for (const kind of ["a folder without Git", "a Git repository"]) test("a turn is taken back and brought forward again; what changed later is left alone unless asked: " + kind, async () => {
  if (kind === "a Git repository") {
    execFileSync("git", ["init", "-q", project]);
    execFileSync("git", ["-C", project, "config", "core.autocrlf", "false"]);
    await writeFile(join(project, ".gitattributes"), "*.txt text eol=lf\n");
  }
  let work: () => Promise<void> = async () => {};
  const { store, call, turn, prompts } = await setup(async () => work());
  const at = (path: string) => join(project, path), text = (path: string) => readFile(at(path), "utf8");
  await writeFile(at("a.py"), "a = 1\n"); await writeFile(at("b.py"), "b = 1\n"); await writeFile(at("gone.py"), "keep me\r\n");
  const { id } = await store.create({ cwd: project }, "claude");
  work = async () => { await writeFile(at("a.py"), "a = 2\n"); await writeFile(at("b.py"), "b = 2\n"); await writeFile(at("src/new.py"), "new\n"); await rm(at("gone.py")); };
  await turn(id, "改");
  work = async () => {};
  const { id: message, changes } = (await store.messages(id)).at(-1)!;
  expect(Boolean(changes!.outside)).toBe(kind !== "a Git repository");
  expect((await call(id + "/changes?message=" + message)).body.files.map(({ path }: { path: string }) => path).sort()).toEqual(["a.py", "b.py", "gone.py", "src/new.py"]);
  // The user works on b.py afterwards.
  await writeFile(at("b.py"), "b = 3 # mine\n");
  const undo = (body: object) => call(id + "/undo", "POST", { message, ...body });
  expect((await undo({})).body).toEqual({ paths: ["a.py", "b.py", "gone.py", "src/new.py"], later: ["b.py"] });
  expect(await text("a.py")).toBe("a = 2\n");
  expect((await undo({ choice: "untouched" })).status).toBe(200);
  expect([await text("a.py"), await text("b.py"), await text("gone.py"), existsSync(at("src/new.py"))]).toEqual(["a = 1\n", "b = 3 # mine\n", "keep me\r\n", false]);
  expect((await call(id)).body.undone).toEqual([message]);
  expect((await undo({ choice: "all" })).status).toBe(409);
  await turn(id, "继续");
  expect(prompts.at(-1)).toContain("撤回了之前对 a.py 的改动");
  expect((await undo({ redo: true, choice: "untouched" })).status).toBe(200);
  expect([await text("a.py"), await text("b.py"), existsSync(at("gone.py")), await text("src/new.py")]).toEqual(["a = 2\n", "b = 3 # mine\n", false, "new\n"]);
  expect((await undo({ choice: "all" })).status).toBe(200);
  expect(await text("b.py")).toBe("b = 1\n");
  // Nothing of Rymoux's is left in the folder, and only the newest turns are held.
  expect((await readdir(project)).filter((name) => name.includes("rymoux") && name !== ".rymoux")).toEqual([]);
  const versions = await versionStore(project, join(root, "data"));
  await writeFile(at("a.py"), "a = 9\n");
  const now = (await snapshot(versions))!;
  for (let round = 0; round < keptTurns; round++) await keep(versions, "round" + String(round).padStart(3, "0"), now, now);
  const gitDir = kind === "a Git repository" ? join(project, ".git") : join(root, "data/versions", (await readdir(join(root, "data/versions")))[0]);
  expect(execFileSync("git", ["--git-dir", gitDir, "for-each-ref", "refs/rymoux-turns/"], { encoding: "utf8" }).trim().split("\n")).toHaveLength(40);
  if (kind !== "a Git repository") expect((await undo({ redo: true })).body.error).toContain("已经清理");
}, 30_000);

test("runs a file with the confirmed command, stops what it started, and clears only old results that a run made", async () => {
  const { store, call } = await setup();
  const { id } = await store.create({ cwd: project }, "claude");
  await writeFile(join(project, "mine.csv"), "user's own\n");
  await writeFile(join(project, "src/go.mjs"), `import { writeFileSync } from "node:fs";\nconst [name, code = "0"] = process.argv.slice(2);\nconsole.log("开始"); writeFileSync("levels-" + name + ".csv", "1\\n"); console.error("x"); process.exitCode = Number(code);\n`);
  await store.append(id, { id: "m", role: "assistant", content: "", createdAt: "", tools: [
    { id: "1", title: "", status: "completed", command: `${onWindows ? "bash" : "/bin/zsh"} -lc 'cd ${project} && rx node src/go.mjs a'` }, { id: "2", title: "", status: "completed", command: "cat src/go.mjs" }, { id: "3", title: "", status: "failed", command: "node src/go.mjs bad" }] });
  expect((await call(id + "/command?path=src/go.mjs")).body).toEqual({ command: "node src/go.mjs a", confirmed: false });
  const run = async (command: string) => (await call(id + "/run", "POST", { path: "src/go.mjs", command })).body as { out?: string; exit?: number; stopped?: boolean; files?: string[] }[];
  const first = await run("node src/go.mjs a");
  expect(first.map(({ out }) => out ?? "").join("")).toMatch(/开始[\s\S]*x/);
  expect(first.at(-1)).toMatchObject({ exit: 0, stopped: false, files: ["levels-a.csv"] });
  expect((await call(id + "/command?path=src/go.mjs")).body).toEqual({ command: "node src/go.mjs a", confirmed: true });
  expect((await run("node src/go.mjs c 3")).at(-1)).toMatchObject({ exit: 3 });
  const later = new Date(Date.now() + 5); await utimes(join(project, "mine.csv"), later, later);
  await run("node src/go.mjs b");
  const results = (await call(id + "/results")).body;
  if (onWindows) {
    const neighbour = await store.create({ cwd: project }, "codex");
    expect((await call(neighbour.id + "/results")).body).toMatchObject({ files: [], old: [], stale: false });
    expect((await call(neighbour.id + "/results", "POST", { remove: ["levels-a.csv"] })).status).toBe(400);
    expect(await readFile(join(project, "levels-a.csv"), "utf8")).toBe("1\n");
  }
  expect(results).toMatchObject({ files: ["levels-b.csv"], stale: false, old: [{ path: "levels-a.csv", replaced: true }] });
  // Code edited after the run: the results are out of date.
  const { hash } = (await call(id + "/code?path=src/go.mjs")).body;
  await call(id + "/code", "PUT", { path: "src/go.mjs", text: `import { spawn } from "node:child_process";\nspawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "inherit" });\nsetTimeout(() => {}, 30000);\n`, hash });
  expect((await call(id + "/results")).body.stale).toBe(true);
  // To the Trash, through the Mac app; never a file the user put there.
  const trash = join(root, "trash"); await mkdir(trash);
  vi.stubEnv("RYMOUX_EXECUTABLE", await desktopApp(root, `import { renameSync } from "node:fs"; import { basename, join } from "node:path";
const [does, ...files] = process.argv.slice(2); if (does !== "--trash-files") process.exit(64); for (const file of files) renameSync(file, join(${JSON.stringify(trash)}, basename(file)));`));
  expect((await call(id + "/results", "POST", { remove: ["mine.csv"] })).status).toBe(400);
  expect((await call(id + "/results", "POST", { remove: ["levels-a.csv"] })).body.old).toEqual([]);
  vi.unstubAllEnvs();
  expect(await readdir(trash)).toEqual(["levels-a.csv"]);
  expect((await readdir(project)).sort()).toEqual(["levels-b.csv", "levels-c.csv", "mine.csv", "src"]);
  // Stopping reaches the programs the command started.
  const started = Date.now(), running = run("node src/go.mjs");
  await vi.waitFor(async () => expect((await call(id + "/run", "POST", { path: "src/go.mjs", command: "true" })).body.error).toBe("上一次运行还没结束"));
  await call(id + "/run/stop", "POST", {});
  expect((await running).at(-1)).toMatchObject({ stopped: true });
  expect(Date.now() - started).toBeLessThan(8000);
}, 60_000);

test("without a working folder, Rymoux's records of the conversation stay out of reach", async () => {
  const { store, call } = await setup();
  const session = await store.create({}, "claude");
  const { id } = session;
  await writeFile(join(store.workspace(session), "a.py"), "1");
  expect((await call(id + "/tree")).body.map(({ name }: { name: string }) => name)).toEqual(["a.py"]);
  expect((await call(id + "/code?path=meta.json")).status).toBe(400);
  expect((await call(id + "/trash", "POST", { path: "meta.json" })).status).toBe(400);
});

test("another web page on this computer may not ask for anything; a previewed page is boxed in and sees no hidden files", async () => {
  const store = new Store(join(root, "data"));
  const { app } = await createApp({ store, port: 4317, token: "t" });
  const { id } = await store.create({ cwd: project }, "claude");
  await writeFile(join(project, "index.html"), "<p>hi"); await writeFile(join(project, ".env"), "KEY=1"); await writeFile(join(root, "secret.txt"), "x");
  const ask = (path: string, origin?: string, body?: object) => app.request(path, { method: body ? "POST" : "GET", headers: { host: "127.0.0.1:4317", cookie: "rymoux=t", ...(origin && { origin }) }, ...(body && { body: JSON.stringify(body) }) });
  for (const origin of ["http://127.0.0.1:3000", "http://localhost:5173", "null", "https://example.com"]) {
    expect((await ask(`/api/sessions/${id}/run`, origin, { path: "index.html", command: "touch owned" })).status, origin).toBe(403);
  }
  expect(existsSync(join(project, "owned"))).toBe(false);
  expect((await ask(`/api/sessions/${id}/stop`, "http://127.0.0.1:4317", {})).status).toBe(200);
  const { base } = await (await ask(`/api/sessions/${id}/preview`)).json() as { base: string };
  const page = await ask(base + "index.html");
  expect(page.headers.get("content-security-policy")).toMatch(/^sandbox (?!.*allow-same-origin)/);
  expect(await page.text()).toBe("<p>hi");
  for (const path of [base + ".env", base + "..%2Fsecret.txt", "/preview/guess/index.html"]) expect((await ask(path)).status, path).toBeGreaterThanOrEqual(400);
});

test("a store Git cannot use fails the request, not the server", async () => {
  await writeFile(join(project, "a.py"), "1");
  const versions = await versionStore(project, root);
  await mkdir(join(versions.gitDir!, ".."), { recursive: true });
  await writeFile(versions.gitDir!, "not a repository");
  const crashed: unknown[] = [];
  const note = (error: unknown) => crashed.push(error);
  process.on("uncaughtException", note);
  for (let i = 0; i < 5; i++) await expect(keep(versions, "x", "a".repeat(40), "b".repeat(40))).rejects.toThrow();
  await expect(snapshot(versions)).rejects.toThrow();
  await new Promise((resolve) => setTimeout(resolve, 50));
  process.off("uncaughtException", note);
  expect(crashed).toEqual([]);
});

test("a message taken back for editing has its quotes again, and resending keeps what went with it", async () => {
  const quotes = [{ text: "第一段\n\n$E=mc^2$" }, { text: "    return n  # ```\n\nx = 1", code: { path: "src/a.py", from: 3, to: 5 } }, { text: "单行", code: { path: "b.jl", from: 7, to: 7 } }];
  const sent = [...quotes.map(quotedText), "> 不是引用的话不会在这里\n为什么？"].join("\n\n");
  const back = splitQuoted([...quotes.map(quotedText), "为什么？\n\n> 后面的引用留在正文"].join("\n\n"));
  expect(back).toEqual({ quotes, text: "为什么？\n\n> 后面的引用留在正文" });
  expect([...back.quotes.map(quotedText)].join("\n\n")).toBe(sent.split("\n\n> 不是引用")[0]);
  const { store, runner, call, turn, prompts } = await setup();
  await writeFile(join(project, "a.pdf"), "%PDF"); await writeFile(join(project, "b.pdf"), "%PDF");
  const { id } = await store.create({ cwd: project }, "claude");
  const file = (name: string) => ({ path: name, name, kind: "file", mimeType: "application/pdf", size: 4 });
  expect((await call(id + "/turns", "POST", { text: "看看", attachments: [file("a.pdf")] })).status).toBe(202);
  await runner.finished(id);
  expect((await store.messages(id)).length).toBe(2);
  expect((await store.get(id))?.inFlight).toBe(false);
  const [first] = await store.messages(id);
  expect((await call(id + "/revise", "POST", { messageId: first.id, text: "再看看", attachments: [file("a.pdf"), file("b.pdf")] })).status).toBe(202);
  await runner.finished(id);
  expect((await store.messages(id)).map(({ content }) => content)).toEqual(["再看看", "好"]);
  expect((await store.messages(id))[0].attachments?.map(({ path }) => path)).toEqual(["a.pdf", "b.pdf"]);
  expect(prompts.at(-1)).toContain("[附件: b.pdf]");
  expect((await store.get(id))?.inFlight).toBe(false);
  await turn(id, "继续");
});

test("a file outside the folder opens only when dropped on the column or named by a reply", async () => {
  const { store, call } = await setup();
  const main = await store.create({ cwd: project }, "claude"), other = await store.create({ cwd: project }, "claude");
  const outside = join(root, "notes.py"), named = join(root, "report.py");
  await writeFile(outside, "a = 1\n"); await writeFile(named, "b = 1\n"); await writeFile(join(project, "in.py"), "c = 1\n");
  const open = (id: string, path: string) => call(id + "/code?path=" + encodeURIComponent(path));
  expect((await open(main.id, outside)).status).toBe(400);
  expect((await call(main.id + "/dropped", "POST", { paths: [outside, join(project, "in.py"), project] })).body).toEqual([outside.replaceAll("\\", "/"), "in.py"]);
  const { body } = await open(main.id, outside);
  expect(body).toMatchObject({ path: outside.replaceAll("\\", "/"), text: "a = 1\n" });
  expect((await call(main.id + "/code", "PUT", { path: outside, text: "a = 2\n", hash: body.hash })).status).toBe(200);
  expect(await readFile(outside, "utf8")).toBe("a = 2\n");
  expect((await open(other.id, outside)).status).toBe(400);
  // Named by a reply of its side conversation.
  expect((await open(main.id, named)).status).toBe(400);
  const side = await store.create({ cwd: project, parentId: main.id }, "claude");
  await store.append(side.id, { id: "r", role: "assistant", content: "", createdAt: "", files: [named] });
  expect((await open(main.id, named)).body.text).toBe("b = 1\n");
});

test("a side conversation is told what the code column shows; the same view again is only mentioned", async () => {
  const { store, runner, call, prompts } = await setup();
  await writeFile(join(project, "long.py"), Array.from({ length: 900 }, (_, i) => "x" + (i + 1)).join("\n") + "\n");
  await writeFile(join(project, "short.py"), "a = 1\nb = 2\n");
  const main = await store.create({ cwd: project }, "claude"), side = await store.create({ cwd: project, parentId: main.id }, "claude");
  const ask = async (id: string, text: string, view: unknown) => {
    expect((await call(id + "/turns", "POST", { text, view })).status).toBe(202);
    await runner.finished(id);
    expect((await store.get(id))?.inFlight).toBe(false);
    return prompts.at(-1)!.split("<request>").at(-1)!;
  };
  const short = { files: ["long.py", "short.py"], active: "short.py", from: 1, to: 2, selection: { from: 2, to: 2 }, run: { command: "python3 short.py", state: "failed", exit: 1, out: "Boom" } };
  const first = await ask(side.id, "这段是什么", short);
  for (const part of ["打开的文件：long.py、short.py", "选中了第 2 行".replace("第 2 行", "第 2–2 行"), "1 | a = 1\n2 | b = 2", "python3 short.py，运行失败（退出码 1）", "Boom"]) expect(first).toContain(part);
  expect(await ask(side.id, "再说说", short)).toMatch(/代码界面和上一条消息时一样/);
  const window = await ask(side.id, "这里呢", { files: ["long.py"], active: "long.py", from: 500, to: 520 });
  expect(window).toContain("440 | x440"); expect(window).toContain("580 | x580"); expect(window).not.toContain("439 | "); expect(window).not.toContain("581 | ");
  // The page gets only the name; a main conversation, or a file outside, gets nothing of it.
  expect((await call(side.id)).body.messages[0].view).toEqual({ active: "short.py" });
  await writeFile(join(root, "secret.txt"), "秘密内容");
  expect(await ask(side.id, "看", { files: [], active: join(root, "secret.txt") })).not.toContain("秘密内容");
  expect(await ask(main.id, "看", short)).not.toContain("a = 1");
});

test.runIf(onWindows)("overlapping turns keep separate deliveries, result bars and cleanup rights after the first finishes", async () => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  let entered = false;
  const { store, runner, call, turn } = await setup(async (text, emit) => {
    const first = text.includes("alpha-turn");
    if (first) { entered = true; await wait; }
    const name = first ? "alpha.pdf" : "beta.pdf";
    await writeFile(join(project, name), name);
    emit({ type: "tool", id: "edit", kind: "edit", paths: [join(project, name)], status: "completed", title: name });
    if (!first) await writeFile(join(project, "unknown.pdf"), "unknown");
  });
  const a = await store.create({ cwd: project }, "codex"), b = await store.create({ cwd: project }, "claude");
  try {
    expect((await call(a.id + "/turns", "POST", { text: "alpha-turn" })).status).toBe(202);
    await vi.waitFor(() => expect(entered).toBe(true));
    expect((await call(b.id + "/new-file", "POST", { path: "manual.py" })).status).toBe(200);
    await turn(b.id, "beta-turn");
    await mkdir(join(project, a.fileArea!, "output"), { recursive: true });
    await writeFile(join(project, a.fileArea!, "output/report.md"), "dedicated");
    release();
    await runner.settle();
    for (const [id, mine, theirs] of [[a.id, "alpha.pdf", "beta.pdf"], [b.id, "beta.pdf", "alpha.pdf"]]) {
      const expected = id === a.id ? [mine, a.fileArea + "/output/report.md"] : [mine];
      expect((await store.messages(id)).at(-1)?.files).toEqual(expected);
      expect((await call(id + "/outputs")).body.files.map((f: { path: string }) => f.path)).toEqual(expected);
      expect((await call(id + "/results")).body).toMatchObject({ files: [mine], old: [] });
      expect((await call(id + "/results", "POST", { remove: [theirs] })).status).toBe(400);
    }
  } finally { release(); await runner.settle(); runner.close(); }
});

test("tool hints follow the request without replacing the role or repeating on resume", async () => {
  const { store, turn, prompts } = await setup();
  const session = await store.create({ cwd: project, title: "示例" }, "codex");
  await turn(session.id, "你好");
  expect(prompts[0]).not.toMatch(/rx npm test|delegate_wait|可用档次/);
  expect(prompts[0]).toContain("只在当前工作目录内进行");
  expect(prompts[0].length).toBeLessThan(1200);
  await turn(session.id, "运行测试");
  expect(prompts[1]).toContain("rx npm test");
  expect(prompts[1]).not.toContain("角色设定已更新");
  await turn(session.id, "再运行测试");
  expect(prompts[2]).not.toMatch(/rx npm test|角色设定已更新/);
});
