import { projectCommand } from "../src/system/powershell.js";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { writeFile, mkdir, readFile, mkdtemp, readdir, realpath, rename, rm } from "node:fs/promises";
import { expect, test, vi } from "vitest";
import { Store } from "../src/server/store.js";
import { prepareArea, relocate } from "../src/server/sessionArea.js";
import { saveAttachment, saveSvgFigure } from "../src/server/files.js";
import { system } from "../src/system/index.js";

test("same project, independent uploads and figures, shared side files and reversible moves", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-win3-"));
  const cwd = join(root, "项目 A"), dest = join(root, "项目 B"), data = new Store(join(root,"data"));
  const before = system.sessionFolders;
  system.sessionFolders = true;
  try {
    await data.init();
    await Promise.all([mkdir(cwd), mkdir(dest)]);
    const a = await data.create({cwd}, "codex"), b = await data.create({cwd}, "google");
    const side = await data.create({cwd,parentId:a.id}, "google");
    expect(side.fileArea).toBe(a.fileArea);
    expect(a.fileArea).not.toBe(b.fileArea);
    expect(await readdir(cwd)).toEqual([]);
    const upload = async (meta: typeof a, text: string) => {
      await prepareArea(data, meta, "uploads");
      return saveAttachment(cwd, meta.fileArea + "/uploads", new File([text],"光 谱.csv"),true);
    };
    const first = await upload(a, "blue");
    expect((await upload(side, "blue")).path).toBe(first.path);
    expect((await upload(a, "gold")).name).toBe("光 谱-2.csv");
    expect((await upload(b, "gold")).name).toBe("光 谱.csv");
    for (const meta of [a,b]) {
      await prepareArea(data,meta,"figures");
      const file = await saveSvgFigure(cwd, "<svg/>", meta.fileArea);
      expect(file.path).toBe(meta.fileArea + "/figures/figure.svg");
    }
    expect(await readFile(join(cwd,"rymoux-files",".ignore"),"utf8")).toBe("/*/\n!/shared/\n");
    expect(await readFile(join(cwd,"rymoux-files",".gitignore"),"utf8")).toBe("/*/\n/.gitignore\n/.ignore\n");
    let count = 0;
    const trash = vi.spyOn(system, "trashFolder").mockImplementation(async file => rename(file, join(root,"recovered-" + ++count)));
    const move = () => relocate(data,[a,side],[{...a,cwd:dest},{...side,cwd:dest}]);
    trash.mockRejectedValueOnce(new Error("busy"));
    await expect(move()).rejects.toThrow("busy");
    expect((await data.get(a.id))?.cwd).toBe(cwd);
    expect(await readFile(join(cwd,first.path),"utf8")).toBe("blue");
    await move();
    expect((await data.get(side.id))?.cwd).toBe(dest);
    expect(await readFile(join(dest,first.path),"utf8")).toBe("blue");
    expect(await readFile(join(cwd,b.fileArea!,"uploads","光 谱.csv"),"utf8")).toBe("gold");
  } finally {
    system.sessionFolders = before;
    vi.restoreAllMocks();
    await rm(root,{recursive:true,force:true});
  }
});

test("project decisions use the strictest segment and never remember outside or sensitive reads", async () => {
  // Production passes the resolved workspace. The runner's temporary root may be a short path or a link.
  const cwd = await realpath(await mkdtemp(join(tmpdir(), "win3-command-")));
  try {
    for (const file of ["package.json", ".env", "notes.txt"]) await writeFile(join(cwd,file),"{}");
    const check = (s: string) => projectCommand(cwd,s);
    expect(check("Get-Content notes.txt")).toBe("read");
    expect(check("Get-Content notes.txt; npm run build")).toBe("project");
    expect(check("node --version")).toBe("day");
    for (const line of ["Get-Content .env", "Get-Content ../other.txt", "git push", "npm install", "npm test; Remove-Item notes.txt", "Unknown-Command", "Get-Content $env:USERPROFILE", "git reset", "Set-Location ..; npm test"]) expect(check(line), line).toBe("ask");
  } finally { await rm(cwd,{ recursive: true, force:true }); }
});
