// TPL1 (0.5.36): figures/ and the like belong to the user. The templates lay claim to no such folder, a book keeps each
// figure beside its chapter and all of them in one index, and a conversation with a folder of its own treats the
// project's figures/ as any other folder.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, onTestFinished, test } from "vitest";
import { figureSnapshot, fileSnapshot, turnFigures, turnFiles } from "../src/server/conversation.js";
import { loadProject } from "../src/server/project.js";
import { folderGuide } from "../src/server/sessionFolder.js";

const run = promisify(execFile), users = ["attachments", "figures", "output", "tmp", "references"];
async function folder() {
  const root = await mkdtemp(join(tmpdir(), "rymoux-tpl1-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  return root;
}

test("a project made from any template has none of the folders that are the user's, and no rule that asks for them", async () => {
  const root = await folder();
  for (const template of ["blank", "software", "physics-book"]) {
    const project = join(root, template);
    await run(process.execPath, ["--import", "tsx", "scripts/new-project.ts", template, project]);
    expect((await readdir(project)).filter((name) => users.includes(name)), template).toEqual([]);
    expect(await readFile(join(project, ".gitignore"), "utf8")).not.toMatch(/attachments|figures|output|tmp/);
  }
  expect(JSON.parse(await readFile(join(root, "physics-book/.aiclient/project.json"), "utf8"))).not.toHaveProperty("attachmentsDir");
  expect((await loadProject(join(root, "physics-book"))).academicWriting).toBe(true);
}, 30_000);

test("the book's figures stand beside their chapter, ready in both forms, and are all in the index with their sources", async () => {
  const book = "templates/physics-book", index = await readFile(join(book, "memory/index.md"), "utf8"), found: string[] = [];
  for (const chapter of (await readdir(join(book, "chapters"))).filter((name) => name.endsWith(".qmd"))) {
    for (const [, path, id] of (await readFile(join(book, "chapters", chapter), "utf8")).matchAll(/!\[[^\]]*\]\(\/([^)]+)\)\{#([\w-]+)/g)) {
      expect(path.startsWith("chapters/" + chapter.replace(".qmd", "/"))).toBe(true);
      for (const ending of [".svg", ".pdf"]) expect(existsSync(join(book, path + ending)), path + ending).toBe(true);
      const row = index.split("\n").find((line) => line.includes("`@" + id + "`"))!;
      expect(row).toContain("`" + path + "`");
      expect(existsSync(join(book, /`(chapters\/[^`]+\.(?:py|tex))`/.exec(row)![1]))).toBe(true);
      found.push(id);
    }
  }
  expect(found).toEqual(["fig-gaussian", "fig-phasor"]);
});

test("a conversation with its own folder: a script it writes in the project's figures/ is listed like any other, a figure there is shown; one from before is as it was", async () => {
  const root = await folder(), own = "rymoux-files/2026-12-24-3f9a2b", start = Date.now() - 1000;
  await mkdir(join(root, "figures"), { recursive: true });
  await writeFile(join(root, "figures/用户的图.svg"), "<svg/>");
  const old = new Date("2026-01-01"); await utimes(join(root, "figures/用户的图.svg"), old, old);
  const [figures, files, figuresBefore, filesBefore] = [await figureSnapshot(root, own), await fileSnapshot(root, own), await figureSnapshot(root), await fileSnapshot(root)];
  await mkdir(join(root, own, "figures"), { recursive: true });
  for (const path of ["figures/画图.py", "figures/新图.png", own + "/figures/讲解.svg", own + "/figures/讲解.py"]) await writeFile(join(root, path), "x");
  const drawn = await turnFigures(root, figures, [], start, "", own);
  expect(drawn.sort()).toEqual(["figures/新图.png", own + "/figures/讲解.svg"].sort());
  expect(await turnFiles(root, files, drawn, "", own)).toEqual(["figures/画图.py"]);
  expect(await turnFigures(root, figuresBefore, [], start, "")).toEqual(["figures/新图.png"]);
  expect(await turnFiles(root, filesBefore, ["figures/新图.png"], "")).toEqual([]);
});

test("the agent is told that these folders are the user's; without a project there are none", () => {
  const guide = folderGuide("rymoux-files/2026-12-24-3f9a2b", true);
  expect(guide).toContain("项目最外层的 figures/、output/、tmp/、attachments/ 由用户自己决定怎么用");
  expect(guide.trimEnd().split("\n").at(-1)).toContain("rymoux-files/2026-12-24-3f9a2b/");
  expect(folderGuide("rymoux-files/2026-12-24-3f9a2b", false)).not.toContain("项目最外层");
});
