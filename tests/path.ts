// Before every test file: Pandoc and LaTeX are looked for where the Mac app looks (the PATH in Rymoux.swift), so that the
// tests give the same result in any terminal. What the terminal's own PATH finds still comes first.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter } from "node:path";

const list = /environment\["PATH"\] = \[([\s\S]*?)\]\.filter/.exec(readFileSync(new URL("../desktop/macos/Rymoux.swift", import.meta.url), "utf8"))![1];
const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
const folders = [...list.matchAll(/"((?:\\\(home\))?\/[^"]*)"/g)].map(([, path]) => path.replace("\\(home)", homedir()).replace("\\(pandocArch)", arch));
process.env.PATH = [process.env.PATH, ...folders].join(delimiter);
