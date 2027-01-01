// FILES1 (0.5.32): each conversation's own folder in the working folder: names of uploads, what counts as its files,
// what its agent is told, moving it to another folder, clearing and deleting. Conversations from before stay as they were.
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { accessibleFile, safeName } from "../src/server/files.js";
import { isFigureWork } from "../src/server/figureWork.js";
import { createApp } from "../src/server/index.js";
import { listSessionsTool } from "../src/server/specs.js";
import { record, Store } from "../src/server/store.js";
import { places } from "../src/server/guidance.js";
import type { RunEvent, Runtime, SessionMeta } from "../src/server/types.js";

let root: string, cwd: string, other: string, trash: string, store: Store, context: Awaited<ReturnType<typeof createApp>>;
let works: (cwd: string, prompt: string, emit: (event: RunEvent) => void) => Promise<unknown>;
const prompts: { runtime: string; text: string }[] = [];
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "rymoux-own-")));
  [cwd, other, trash] = ["甲项目", "乙项目", "废纸篓"].map((name) => join(root, name));
  for (const folder of [cwd, other, trash]) await mkdir(folder);
  // Stands in for the Mac app's trash commands; a file named "refuse" makes it fail.
  const app = join(root, "rymoux-app");
  await writeFile(app, `#!/bin/sh\nshift\n[ -e "${trash}/refuse" ] && { echo "拒绝" >&2; exit 1; }\nfor path; do to="${trash}/$(basename "$path")"; [ -e "$to" ] && to="$to $$"; mv "$path" "$to" || exit 1; done\n`);
  await chmod(app, 0o755);
  process.env.RYMOUX_EXECUTABLE = app;
  store = new Store(join(root, "data"));
  prompts.length = 0;
  works = async (_cwd, _prompt, emit) => emit({ type: "text", text: "好" });
  context = await createApp({ store, port: 4317, token: "t", factory: (config, emit): Runtime => ({
    alive: true, async start() { return config.id + "-native"; }, async restore() { return true; }, async cancel() {}, respond() {}, kill() {},
    async prompt(_id, input) { prompts.push({ runtime: config.id, text: input.text }); await works(input.cwd, input.text, emit); return "end_turn"; },
  }) });
});
afterEach(async () => {
  delete process.env.RYMOUX_EXECUTABLE;
  context.runner.close(); await context.runner.settle();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const call = (path: string, method = "GET", body?: unknown) => context.app.request("/api" + path, { method,
  headers: { host: "127.0.0.1:4317", cookie: "rymoux=t", ...(body instanceof FormData ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) });
async function json<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  const reply = await call(path, method, body);
  expect([200, 201, 202], await reply.clone().text()).toContain(reply.status);
  return reply.json() as Promise<T>;
}
async function upload(id: string, name: string, content: string, type = "") {
  const form = new FormData();
  form.append("file", new File([content], name, { type }));
  return json(`/sessions/${id}/attachments`, "POST", form);
}
async function say(id: string, text: string, attachments: unknown[] = []) {
  const before = (await store.messages(id)).length;
  await json(`/sessions/${id}/turns`, "POST", { text, attachments });
  await expect.poll(async () => (await store.messages(id)).length, { timeout: 5000 }).toBe(before + 2);
  await expect.poll(() => context.runner.isRunning(id)).toBe(false);
  return (await store.messages(id)).at(-1)!;
}
const write = async (path: string, text: string) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, text); };
const folderOf = async (id: string) => (await store.get(id))!.folder!;
const newSession = (fields: Partial<SessionMeta> = { cwd }, runtime = "codex") => store.create({ title: "虚构会话", titleLocked: true, ...fields }, runtime);

test("an uploaded file keeps its name, made safe; the same file is used again, another by that name gets a number", async () => {
  expect(safeName("讲义 第1章.pdf")).toBe("讲义 第1章.pdf");
  expect(safeName("e\u0301tude.pdf")).toBe("\u00e9tude.pdf");
  expect([safeName("../../etc/passwd"), safeName("a\\b\\c.txt"), safeName("...隐藏.txt"), safeName("尾巴. . "), safeName('a<b>:"|?*c.md'), safeName("a\u0000\u202eb.txt"), safeName("CON.txt"), safeName("///"), safeName(".pdf")])
    .toEqual(["passwd", "c.txt", "隐藏.txt", "尾巴", "abc.md", "ab.txt", "_CON.txt", "file", "pdf"]);
  const long = safeName("很长的名字".repeat(80) + ".tex");
  expect(Buffer.byteLength(long)).toBeLessThanOrEqual(180);
  expect(long).toMatch(/^很长.*\.tex$/);

  const { id } = await newSession();
  const first = await upload(id, "讲义.pdf", "一");
  const folder = await folderOf(id), now = new Date();
  expect(folder).toBe(`rymoux-files/${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}-${id.slice(0, 6)}`);
  expect(first).toMatchObject({ path: folder + "/uploads/讲义.pdf", name: "讲义.pdf", kind: "file", mimeType: "application/pdf" });
  expect((await upload(id, "讲义.pdf", "一")).path).toBe(first.path);
  expect((await upload(id, "讲义.pdf", "二")).path).toBe(folder + "/uploads/讲义-2.pdf");
  expect((await upload(id, "讲义.pdf", "三")).path).toBe(folder + "/uploads/讲义-3.pdf");
  expect((await upload(id, "讲义.pdf", "二")).path).toBe(folder + "/uploads/讲义-2.pdf");
  expect((await readdir(join(cwd, folder, "uploads"))).sort()).toEqual(["讲义-2.pdf", "讲义-3.pdf", "讲义.pdf"]);
  // Every kind opens and can be sent; nothing is trusted that was not before.
  const sent = [first, await upload(id, "很长".repeat(200) + ".png", "图", "image/png"), await upload(id, "screenshot-101502.png", "截图", "image/png"), await upload(id, "数据 (终).xyz", "0"), await upload(id, "没有后缀", "x"), await upload(id, "页面.html", "<script>")];
  for (const { path } of sent) {
    const reply = await call(`/sessions/${id}/files?path=${encodeURIComponent(path)}`);
    expect([reply.status, reply.headers.get("content-security-policy")]).toEqual([200, "default-src 'none'; sandbox"]);
    expect(reply.headers.get("content-type")).not.toContain("html");
  }
  await say(id, "请看", sent);
  expect(sent.every(({ path }) => prompts[0].text.includes(`[附件: ${path}]`))).toBe(true);
  // By its place, not its name: the same kind elsewhere in the project stays shut.
  await write(join(cwd, "别处.xyz"), "0");
  await expect(accessibleFile(cwd, "别处.xyz")).rejects.toThrow();
  await write(join(cwd, "rymoux-files/shared/参考.xyz"), "0");
  expect((await accessibleFile(cwd, "rymoux-files/shared/参考.xyz")).type.mime).toBe("application/octet-stream");
  await symlink(join(root, "data"), join(cwd, folder, "uploads/外面"));
  await expect(accessibleFile(cwd, folder + "/uploads/外面/settings.json")).rejects.toThrow();
});

test("two conversations at work in one folder: same names side by side, each reply lists its own, Git and the project untouched", async () => {
  execFileSync("git", ["init", "-q"], { cwd });
  for (const path of ["attachments/旧.pdf", "output/旧.pdf", "figures/out/旧.svg"]) await write(join(cwd, path), "旧");
  execFileSync("git", ["add", "-A"], { cwd });
  execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@b", "commit", "-qm", "x"], { cwd });
  const [one, two] = [(await newSession()).id, (await newSession({ cwd }, "google")).id];
  const files = [await upload(one, "数据.csv", "甲"), await upload(two, "数据.csv", "乙")];
  let arrived = 0;
  works = async (folder, prompt, emit) => {
    const own = /本会话的文件夹：(.+?)\/。/.exec(prompt)![1], mine = own === await folderOf(one) ? "甲" : "乙";
    for (const path of ["figures/图.svg", "figures/图.py", "output/报告.pdf", "tmp/草稿.pdf"]) await write(join(folder, own, path), mine);
    if (mine === "甲") await write(join(folder, "正文.md"), "项目文件");
    emit({ type: "text", text: `![图](${own}/figures/图.svg)` });
    // Both have written before either ends.
    arrived++; await expect.poll(() => arrived).toBe(2);
  };
  const replies = await Promise.all([say(one, "画图", [files[0]]), say(two, "画图", [files[1]])]);
  for (const [index, id] of [one, two].entries()) {
    const own = await folderOf(id);
    expect(await readFile(join(cwd, own, "uploads/数据.csv"), "utf8")).toBe("甲乙"[index]);
    expect(await readFile(join(cwd, own, "figures/图.svg"), "utf8")).toBe("甲乙"[index]);
    expect((replies[index].files ?? []).filter((path) => path.startsWith("rymoux-files/")).every((path) => path.startsWith(own + "/"))).toBe(true);
    expect(replies[index].files).toContain(own + "/output/报告.pdf");
    expect(JSON.stringify(replies[index].files)).not.toMatch(/tmp|uploads/);
  }
  expect(await folderOf(one)).not.toBe(await folderOf(two));
  const status = execFileSync("git", ["-c", "core.quotepath=off", "status", "--porcelain", "-uall"], { cwd, encoding: "utf8" });
  expect(status.trim().split("\n")).toEqual(["?? 正文.md"]);
  for (const folder of ["attachments", "output", "figures/out"]) expect(await readdir(join(cwd, folder))).toHaveLength(1);
  const listed = await listSessionsTool(store, one, {});
  expect(listed.sessions.map((item) => (item as { files?: string }).files).sort()).toEqual([await folderOf(one) + "/", await folderOf(two) + "/"].sort());
  // A conversation without a project has its files too; from elsewhere they are named in full.
  const loose = (await newSession({})).id;
  await upload(loose, "随手.txt", "x");
  const everywhere = (await listSessionsTool(store, one, { scope: "all" })).sessions as { session_id: string; files?: string }[];
  expect(everywhere.find((item) => item.session_id === loose)?.files).toBe(join(store.sessionDir(loose), await folderOf(loose)) + "/");
  // Another conversation's results are not among this one's.
  expect(JSON.stringify(await json(`/sessions/${one}/results`))).not.toContain(await folderOf(two));
});

test("the ignore rules: a search of the project passes the conversations' folders by, but finds shared/ and a folder asked for", async ({ skip }) => {
  const rg = ["rg", "/Applications/ChatGPT.app/Contents/Resources/codex-cli/codex-path/rg"].find((name) => { try { execFileSync(name, ["--version"]); return true; } catch { return false; } });
  if (!rg) skip();
  const { id } = await newSession(), folder = await folderOf((await upload(id, "a.txt", "针"), id));
  await write(join(cwd, "rymoux-files/shared/b.txt"), "针");
  await write(join(cwd, "c.txt"), "针");
  const found = (...where: string[]) => execFileSync(rg!, ["-l", "针", ...where], { cwd, encoding: "utf8" }).trim().split("\n").sort();
  expect(found("./")).toEqual(["./c.txt", "./rymoux-files/shared/b.txt"]);
  expect(found(folder)).toEqual([folder + "/uploads/a.txt"]);
});

test("what the agent is told: at the very end, once settled for good; another agent reads the same path; earlier conversations as before", async () => {
  const { id } = await newSession(), another = (await newSession()).id;
  works = async (folder, prompt) => { const own = /本会话的文件夹：(.+?)\/。/.exec(prompt)?.[1]; if (own) await write(join(folder, own, "output/结果.txt"), "42"); };
  await say(id, "算一下");
  await say(another, "算一下");
  const role = (text: string) => /<role>\n([\s\S]*?)\n<\/role>/.exec(text)?.[1] ?? text.split("<request>")[0];
  const [a, b] = prompts.map(({ text }) => text), own = await folderOf(id);
  expect(a).toContain("技能说明里的 output/、tmp/ 也指这里");
  // A program the user asked for is the project's, not the conversation's; without a project there is no such place.
  expect(a).toMatch(/用户要的程序[^\n]*放最外层[^\n]*results\//);
  expect(places("rymoux-files/x", false)).not.toContain("用户要的程序");
  // The same for every conversation up to its own folder's name.
  const until = a.indexOf("本会话的文件夹：");
  expect(until).toBeGreaterThan(0);
  expect(b.slice(0, until)).toBe(a.slice(0, until));
  expect(role(a).trimEnd().split("\n").at(-1)).toContain(own);
  // Renamed, and answered by another agent: the same folder and paths.
  await json(`/sessions/${id}`, "PATCH", { title: "改了名字", runtimeId: "google" });
  let read = "";
  works = async (folder, prompt) => { read = await readFile(join(folder, /rymoux-files\/[^\s\]）]+结果\.txt/.exec(prompt)?.[0] ?? own + "/output/结果.txt"), "utf8"); };
  await say(id, "接着算");
  expect([await folderOf(id), read, prompts.at(-1)!.runtime]).toEqual([own, "42", "google"]);
  // A side conversation shares the main one's folder.
  const side = (await newSession({ cwd, parentId: id })).id;
  expect((await upload(side, "旁注.txt", "x")).path).toBe(own + "/uploads/旁注.txt");

  const before = (await newSession()).id;
  await store.append(before, record("user", "以前的问题"));
  await store.append(before, record("assistant", "以前的回答"));
  expect((await upload(before, "新.pdf", "x")).path).toMatch(/^attachments\/\d{4}-\d\d-\d\d_\d{6}_\d+\.pdf$/);
  await say(before, "继续");
  expect((await store.get(before))!.folder).toBeUndefined();
  expect(prompts.at(-1)!.text).not.toContain("rymoux-files");
  expect(prompts.at(-1)!.text).toContain("生成的图放 figures/out/。");
});

test("figures need no approval in the conversation's own figures/; elsewhere they do, the project's figures/ included (0.5.36)", () => {
  const own = "rymoux-files/2026-12-24-3f9a2b", ask = (path: string) => isFigureWork(cwd, { id: "1", title: "写", options: [], kind: "edit", paths: [join(cwd, path)] } as never, own);
  const run = (command: string) => isFigureWork(cwd, { id: "1", title: "跑", options: [], kind: "execute", command } as never, own);
  expect([ask("figures/a.py"), ask(own + "/figures/a.py"), ask(own + "/output/a.py"), ask("rymoux-files/2026-12-24-000000/figures/a.py"), ask("src/a.py")]).toEqual([false, true, false, false, false]);
  expect([run(`python3 ${own}/figures/a.py`), run(`python3 ${own}/output/a.py`), run(`python3 ${own}/figures/../../../a.py`)]).toEqual([true, false, false]);
});

/** A conversation with a side one, with files of every kind, and a hand edit in the old folder. */
async function family() {
  const { id } = await newSession(), side = (await newSession({ cwd, parentId: id })).id;
  const attached = await upload(id, "讲义.pdf", "讲义"), own = await folderOf(id);
  await write(join(cwd, "src/模型.py"), "x = 1\n");
  await write(join(cwd, "rymoux-files/shared/参考.pdf"), "参考");
  await write(join(cwd, "rymoux-files/shared/常数.csv"), "旧的");
  await write(join(other, "rymoux-files/shared/常数.csv"), "新的");
  works = async (folder, _prompt, emit) => {
    for (const [path, text] of [["figures/图 1.svg", "<svg/>"], ["output/报告.pdf", "报告"], ["tmp/编译.log", "日志"], ["tmp/预览.png", "预览"]]) await write(join(folder, own, path), text);
    emit({ type: "text", text: `![图](${own}/figures/图%201.svg) ![预览](${own}/tmp/预览.png) 见 \`src/模型.py:1\`、[参考](rymoux-files/shared/参考.pdf)、[常数](rymoux-files/shared/常数.csv)、\`没有这个.py\`` });
  };
  await say(id, "请画", [attached]);
  await say(side, "旁边看看");
  const { text, hash } = await json(`/sessions/${id}/code?path=${encodeURIComponent("src/模型.py")}`);
  await json(`/sessions/${id}/code`, "PUT", { path: "src/模型.py", text: text + "y = 2\n", hash });
  works = async (_cwd, _prompt, emit) => emit({ type: "text", text: "好" });
  return { id, side, own };
}

test("moved to another project: its files go along and open, the rest is named, hand edits count from there", async () => {
  const { id, side, own } = await family();
  const old = new Date("2026-01-02T03:04:05Z");
  await utimes(join(cwd, own, "output/报告.pdf"), old, old);
  // Someone's edit in the new project, before the conversation comes.
  const there = (await newSession({ cwd: other })).id;
  await write(join(other, "b.py"), "b = 1\n");
  const save = async (session: string, path: string, text: string) => json(`/sessions/${session}/code`, "PUT", { path, text, hash: (await json(`/sessions/${session}/code?path=${path}`)).hash });
  await save(there, "b.py", "b = 2\n");

  const preview = await json(`/sessions/${id}/move?cwd=${encodeURIComponent(other)}`);
  expect(preview.left).toEqual(["rymoux-files/shared/常数.csv", "src/模型.py"]);
  expect(preview.files).toBe(5);
  await json(`/sessions/${id}`, "PATCH", { cwd: other });
  for (const session of [id, side]) expect(await store.get(session)).toMatchObject({ cwd: other, moved: { from: cwd, left: preview.left } });
  for (const path of ["uploads/讲义.pdf", "figures/图 1.svg", "output/报告.pdf", "tmp/预览.png"]) expect((await call(`/sessions/${id}/files?path=${encodeURIComponent(own + "/" + path)}`)).status).toBe(200);
  expect((await call(`/sessions/${id}/files?path=${encodeURIComponent("rymoux-files/shared/参考.pdf")}`)).status).toBe(200);
  expect((await stat(join(other, own, "output/报告.pdf"))).mtimeMs).toBe(old.getTime());
  expect(existsSync(join(other, own, "tmp/编译.log"))).toBe(false);
  expect(await readFile(join(other, "rymoux-files/shared/常数.csv"), "utf8")).toBe("新的");
  // The original is in the Trash whole; the project's own files stay, and nothing of them came along.
  expect([existsSync(join(cwd, own)), existsSync(join(trash, basename(own), "tmp/编译.log")), existsSync(join(cwd, "src/模型.py")), existsSync(join(other, "src"))]).toEqual([false, true, true, false]);
  expect(await readdir(join(other, "rymoux-files"))).toEqual(expect.arrayContaining([".gitignore", ".ignore"]));

  // Edits made in it after it came reach it, also of a file edited before; another conversation's do not, nor the old project's.
  await save(id, "b.py", "b = 3\n");
  await say(id, "继续");
  const told = prompts.at(-1)!.text;
  expect(told).toContain(`[这个会话从 ${cwd} 移到了现在的工作目录`);
  expect(told).toContain("- src/模型.py");
  expect([told.includes("+b = 3"), told.includes("-b = 1"), told.includes("+y = 2")]).toEqual([true, false, false]);
  await say(id, "再继续");
  expect(prompts.at(-1)!.text.split("<request>").at(-1)).not.toContain("移到了现在的工作目录");
  expect((await store.get(id))!.moved).toBeUndefined();
  expect((await store.get(side))!.moved).toBeDefined();
});

test("a move that fails at any point leaves everything as it was", async () => {
  const { id, side, own } = await family();
  const picture = async () => {
    const list = (await readdir(root, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile() && !entry.parentPath.includes("/folders") && entry.name !== "refuse").map((entry) => join(entry.parentPath, entry.name)).sort();
    return Promise.all(list.map(async (path) => path + "\n" + (path.includes("/logs/") ? "" : await readFile(path, "utf8"))));
  };
  const before = await picture();
  const move = () => call(`/sessions/${id}`, "PATCH", { cwd: other });
  // The Trash refuses, at the last step.
  await writeFile(join(trash, "refuse"), "");
  expect((await move()).status).toBeGreaterThanOrEqual(400);
  expect(await picture()).toEqual(before);
  await rm(join(trash, "refuse"));
  // A file cannot be read, halfway through the copying.
  await chmod(join(cwd, own, "output/报告.pdf"), 0);
  expect((await move()).status).toBeGreaterThanOrEqual(400);
  await chmod(join(cwd, own, "output/报告.pdf"), 0o644);
  expect(await picture()).toEqual(before);
  // Something else has the name there.
  await write(join(other, own, "uploads/讲义.pdf"), "别的");
  expect(await (await move()).text()).toContain("讲义.pdf");
  await rm(join(other, "rymoux-files", basename(own)), { recursive: true });
  expect(await picture()).toEqual(before);
  // A side conversation at work.
  let release = () => {};
  works = () => new Promise<void>((resolve) => { release = resolve; });
  await json(`/sessions/${side}/turns`, "POST", { text: "慢慢来" });
  await expect.poll(() => prompts.at(-1)!.text.includes("慢慢来")).toBe(true);
  expect((await move()).status).toBe(409);
  expect((await call(`/sessions/${id}/folder`, "POST", { action: "clean" })).status).toBe(409);
  release();
  await expect.poll(() => context.runner.isRunning(side)).toBe(false);
  expect((await move()).status).toBe(200);
});

test("the original stays while another conversation there names it; a whole project moves the same way; out of any project and back", async () => {
  const { id, side, own } = await family();
  const reader = (await newSession()).id;
  await store.append(reader, record("user", `看 ${own}/output/报告.pdf`));
  await json(`/sessions/${id}`, "PATCH", { cwd: other });
  expect(existsSync(join(cwd, own, "output/报告.pdf"))).toBe(true);

  const third = join(root, "丙项目");
  await mkdir(third);
  const project = (fields: object) => json("/projects/folder", "POST", { path: other, members: [id], ...fields });
  expect(await project({ action: "move", destination: third, preview: true })).toMatchObject({ files: 6, left: [] });
  await project({ action: "move", destination: third });
  expect([existsSync(join(third, own, "output/报告.pdf")), existsSync(join(other, own))]).toEqual([true, false]);
  // Not yet told of the first move: the folder with the files left behind is the one that counts.
  expect((await store.get(side))!.moved).toMatchObject({ from: cwd, left: ["rymoux-files/shared/常数.csv", "src/模型.py"] });

  await json("/projects/folder", "POST", { path: third, members: [id], action: "detach" });
  expect(await readFile(join(store.sessionDir(id), own, "output/报告.pdf"), "utf8")).toBe("报告");
  // The side conversation works in its own folder then; what it names is there.
  expect((await call(`/sessions/${side}/files?path=${encodeURIComponent(own + "/figures/图 1.svg")}`)).status).toBe(200);
  expect(existsSync(join(third, own))).toBe(false);
  await rm(join(cwd, own), { recursive: true });
  await json(`/sessions/${id}`, "PATCH", { cwd });
  expect(existsSync(join(cwd, own, "output/报告.pdf"))).toBe(true);
  expect(existsSync(join(store.sessionDir(id), own))).toBe(false);
  expect((await store.get(id))!.moved).toBeUndefined();
});

test("an earlier conversation takes its deliveries along too, over nothing that is there", async () => {
  const { id } = await newSession();
  for (const [path, text] of [["attachments/a.pdf", "a"], ["output/报告.pdf", "报告"], ["output/表.csv", "旧表"], ["figures/out/x.svg", "x"]]) await write(join(cwd, path), text);
  await write(join(other, "output/表.csv"), "那边的表");
  await store.append(id, record("user", "问", { attachments: [{ path: "attachments/a.pdf", name: "a.pdf", kind: "file", mimeType: "application/pdf", size: 1 }] }));
  await store.append(id, record("assistant", "答", { files: ["output/报告.pdf", "output/表.csv"], figures: ["figures/out/x.svg"] }));
  expect((await json(`/sessions/${id}/move?cwd=${encodeURIComponent(other)}`)).left).toEqual(["output/表.csv"]);
  await json(`/sessions/${id}`, "PATCH", { cwd: other });
  expect(await Promise.all(["attachments/a.pdf", "output/报告.pdf", "output/表.csv", "figures/out/x.svg"].map((path) => readFile(join(other, path), "utf8")))).toEqual(["a", "报告", "那边的表", "x"]);
  // Copied, as it always was: these folders are the project's.
  expect(existsSync(join(cwd, "output/报告.pdf"))).toBe(true);
});

test("intermediate files cleared, a file shared with the project, and the files' own way when a conversation is deleted", async () => {
  const { id, side, own } = await family();
  const info = await json(`/sessions/${side}/folder?used=1`);
  expect(info).toMatchObject({ folder: own, files: 5, tmp: { files: 2 }, used: false });
  await json(`/sessions/${id}/folder`, "POST", { action: "clean" });
  expect([existsSync(join(cwd, own, "tmp")), existsSync(join(trash, "tmp/编译.log")), existsSync(join(cwd, own, "output/报告.pdf"))]).toEqual([false, true, true]);

  const share = (path: string) => json<{ path: string }>(`/sessions/${id}/share`, "POST", { path });
  expect((await share(own + "/output/报告.pdf")).path).toBe("rymoux-files/shared/报告.pdf");
  expect((await share(own + "/output/报告.pdf")).path).toBe("rymoux-files/shared/报告.pdf");
  await writeFile(join(cwd, own, "output/报告.pdf"), "改过");
  expect((await share(own + "/output/报告.pdf")).path).toBe("rymoux-files/shared/报告-2.pdf");
  expect((await call(`/sessions/${id}/share`, "POST", { path: "../外面.pdf" })).status).toBe(400);

  // An SVG saved from a reply goes to its figures.
  const svg = await context.app.request(`/api/sessions/${id}/figures`, { method: "POST", headers: { host: "127.0.0.1:4317", cookie: "rymoux=t" }, body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
  expect((await svg.json() as { path: string }).path).toMatch(new RegExp(`^${own}/figures/figure-\\d{6}\\.svg$`));

  // Only a main conversation's deletion can take the files; refused by the Trash, nothing is deleted.
  await call(`/sessions/${side}?files=1`, "DELETE");
  expect(existsSync(join(cwd, own))).toBe(true);
  await writeFile(join(trash, "refuse"), "");
  expect((await call(`/sessions/${id}?files=1`, "DELETE")).status).toBeGreaterThanOrEqual(400);
  expect(await store.get(id)).toBeDefined();
  await rm(join(trash, "refuse"));
  await json(`/sessions/${id}?files=1`, "DELETE");
  expect([existsSync(join(cwd, own)), existsSync(join(trash, basename(own), "output/报告.pdf")), await store.get(id)]).toEqual([false, true, undefined]);
  const kept = (await newSession()).id;
  await upload(kept, "a.txt", "a");
  const folder = await folderOf(kept);
  await json(`/sessions/${kept}`, "DELETE");
  expect(existsSync(join(cwd, folder, "uploads/a.txt"))).toBe(true);
});

test("a conversation that makes no files leaves nothing in the project, and keeps no worktree from being removed", async () => {
  const { id } = await newSession();
  let during: string[] = [];
  works = async (folder) => { during = await readdir(join(folder, "rymoux-files")); };
  await say(id, "你好");
  expect(during.sort()).toEqual([".gitignore", ".ignore"]);
  // Cleared away right after the turn has ended.
  await expect.poll(() => existsSync(join(cwd, "rymoux-files"))).toBe(false);
  await upload(id, "a.txt", "a");
  await say(id, "再来");
  expect((await readdir(join(cwd, "rymoux-files"))).sort()).toEqual([".gitignore", ".ignore", basename(await folderOf(id))]);
  await json(`/sessions/${id}?files=1`, "DELETE");
  expect(existsSync(join(cwd, "rymoux-files"))).toBe(false);
});

test("a turn taken back leaves intermediate files alone and brings the conversation's others back", async () => {
  const { id } = await newSession();
  await write(join(cwd, "a.md"), "一");
  works = async (folder, prompt, emit) => {
    const own = /本会话的文件夹：(.+?)\/。/.exec(prompt)![1];
    await write(join(folder, own, "output/报告.md"), "报告"); await write(join(folder, own, "tmp/草稿.txt"), "草稿"); await write(join(folder, "a.md"), "二");
    emit({ type: "text", text: "好" });
  };
  const reply = await say(id, "写"), own = await folderOf(id);
  const { paths } = await json(`/sessions/${id}/undo`, "POST", { message: reply.id });
  expect([...paths].sort()).toEqual(["a.md", own + "/output/报告.md"].sort());
  await json(`/sessions/${id}/undo`, "POST", { message: reply.id, choice: "all" });
  expect([await readFile(join(cwd, "a.md"), "utf8"), existsSync(join(cwd, own, "output/报告.md")), await readFile(join(cwd, own, "tmp/草稿.txt"), "utf8")]).toEqual(["一", false, "草稿"]);
  await json(`/sessions/${id}/undo`, "POST", { message: reply.id, redo: true, choice: "all" });
  expect(await readFile(join(cwd, own, "output/报告.md"), "utf8")).toBe("报告");
});
