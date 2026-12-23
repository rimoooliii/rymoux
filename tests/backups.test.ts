// The installer keeps the newest three backups of the data folder and moves only its own older ones to the Trash.
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { repository } from "./here.js";

// The Mac's installer and its backups; Windows has an installer of its own that leaves the data alone.
test.skipIf(process.platform === "win32")("installing keeps three backups; anything the installer did not make stays", async () => {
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
  const prune = () => execFileSync("bash", [repository("scripts/prune-backups.sh"), join(home, ".data"), program], { encoding: "utf8" });
  expect(prune()).toContain("20261222-035215");
  expect((await readdir(trash)).sort()).toEqual([".data.backup-20261221-172421", ".data.backup-20261222-035215"]);
  expect((await readdir(home)).sort()).toEqual([...others, ".data.backup-20250101-000000", ".data.backup-20261230-090000", ".data.backup-20270101-080000", ".data.backup-20270102-080000"].sort());
  expect(prune()).toBe("");
});
