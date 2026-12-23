import { execFile } from "node:child_process";
import { cp, mkdir, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const [template, directory, ...extra] = process.argv.slice(2);
if (!template || !["blank", "software", "physics-book"].includes(template) || !directory || extra.length) {
  console.error("用法: npm run new-project -- <blank|software|physics-book> <空目录>");
  process.exitCode = 2;
} else {
  const destination = resolve(directory);
  try {
    const source = fileURLToPath(new URL("../templates/" + template + "/", import.meta.url));
    const entries = await readdir(source);
    await mkdir(destination, { recursive: true });
    if ((await readdir(destination)).length) throw new Error("目标目录必须为空");
    for (const entry of entries) {
      await cp(join(source, entry), join(destination, entry), { recursive: true, force: false, errorOnExist: true });
    }
    await promisify(execFile)("git", ["init"], { cwd: destination, shell: false });
    console.log(destination);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
