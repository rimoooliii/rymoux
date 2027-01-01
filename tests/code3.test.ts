// CODE3 (0.5.34): a file the user makes in the code column: only inside the working folder, never over one that is there,
// and known to the agent as the user's own doing.
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { createCode } from "../src/server/code.js";
import { Folders } from "../src/server/folders.js";
import { editsNote } from "../src/server/handoff.js";

async function folder() {
  const root = await mkdtemp(join(tmpdir(), "rymoux-code3-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "project"));
  return { root, project: join(root, "project") };
}

test("a new file with the folders on its way; one that is there stays; nothing outside the folder", async () => {
  const { root, project } = await folder();
  expect(await createCode(project, " ./src/数据/读取 表.py ")).toEqual({ path: "src/数据/读取 表.py", created: true });
  expect(((await stat(join(project, "src"))).mode & 0o700).toString(8)).toBe("700");
  await writeFile(join(project, "a.py"), "x = 1\n");
  expect(await createCode(project, "a.py")).toEqual({ path: "a.py", created: false });
  expect(await readFile(join(project, "a.py"), "utf8")).toBe("x = 1\n");
  await symlink(root, join(project, "外面"));
  for (const path of ["", "  ", "/etc/x", "../x.py", "a/../../x.py", "src/", "a//b.py", "src", "外面/x.py"]) await expect(createCode(project, path), path).rejects.toThrow();
  await expect(stat(join(root, "x.py"))).rejects.toThrow();
});

test("the agent hears of it once, with what was typed into it since; also when it is still empty", async () => {
  const { root, project } = await folder(), folders = new Folders(join(root, "data"));
  await folders.created(project, "s", "a.py");
  await folders.edited(project, "s", "a.py", "", "x = 1\n");
  await folders.created(project, "s", "b.py");
  await folders.edited(project, "s", "b.py", "", "y");
  await folders.edited(project, "s", "b.py", "y", "");
  const { seq, edits } = await folders.news(project, "s", 0);
  expect(edits).toEqual([{ path: "a.py", patch: expect.stringContaining("+x = 1"), created: true }, { path: "b.py", patch: "", created: true }]);
  expect(editsNote(edits)).toMatch(/新建了 a\.py：\n```diff\n[\s\S]*\+x = 1\n```\n新建了 b\.py，内容请读取文件。$/);
  await folders.edited(project, "s", "a.py", "x = 1\n", "x = 2\n");
  expect((await folders.news(project, "s", seq)).edits).toEqual([{ path: "a.py", patch: expect.stringContaining("+x = 2") }]);
});
