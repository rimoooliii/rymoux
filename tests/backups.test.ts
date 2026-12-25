// The installer keeps the newest three backups of the data folder and moves only its own older ones to the Trash.
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";

test("installing keeps three backups; anything the installer did not make stays", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux 备份 "));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const home = join(root, "home"), trash = join(root, "trash"), program = join(root, "app");
  await mkdir(trash, { recursive: true });
  await writeFile(program, `#!/bin/sh\n[ "$1" = --trash-project-folder ] && mv "$2" "${trash}/"\n`);
  await chmod(program, 0o755);
  const made = ["20261230-090000", "20270101-080000", "20261222-035215", "20270102-080000", "20261221-172421"].map((stamp) => ".data.backup-" + stamp);
  const others = [".data", ".data.backup-0.1.1", ".data.backup-mine", ".other.backup-20250101-000000"];
  for (const name of [...made, ...others]) await mkdir(join(home, name, "sessions"), { recursive: true });
  // Named like one, but not a copy of the data.
  await mkdir(join(home, ".data.backup-20250101-000000"));
  const prune = () => execFileSync("bash", [new URL("../scripts/prune-backups.sh", import.meta.url).pathname, join(home, ".data"), program], { encoding: "utf8" });
  expect(prune()).toContain("20261222-035215");
  expect((await readdir(trash)).sort()).toEqual([".data.backup-20261221-172421", ".data.backup-20261222-035215"]);
  expect((await readdir(home)).sort()).toEqual([...others, ".data.backup-20250101-000000", ".data.backup-20261230-090000", ".data.backup-20270101-080000", ".data.backup-20270102-080000"].sort());
  expect(prune()).toBe("");
});

test("an installation keeps only the application it replaced", async () => {
  const temp = await mkdtemp(join(tmpdir(), "rymoux-installs-"));
  onTestFinished(() => rm(temp, { recursive: true, force: true }));
  for (const path of ["rymoux-install.aaaaaa/previous.app", "rymoux-install.bbbbbb/rymoux.app", "rymoux-install.cccccc/previous.app", "rymoux-install.cccccc/rymoux.app", "rymoux-install.dddddd/rymoux.app", "rymoux-install-notes", "other"]) await mkdir(join(temp, path), { recursive: true });
  const prune = (name: string) => execFileSync("bash", [new URL("../scripts/prune-installs.sh", import.meta.url).pathname, join(temp, name)]);
  // Nothing was replaced: then the earlier ones are still what there is to go back to.
  prune("rymoux-install.dddddd");
  expect(await readdir(temp)).toHaveLength(6);
  prune("rymoux-install.cccccc");
  expect((await readdir(temp)).sort()).toEqual(["other", "rymoux-install-notes", "rymoux-install.cccccc"]);
  expect(await readdir(join(temp, "rymoux-install.cccccc"))).toEqual(["previous.app"]);
});
