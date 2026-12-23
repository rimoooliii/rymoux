// What to look at on a real Windows computer for this version: the items of the checklist in docs/windows.md whose files
// changed since the tag before. Each item names its files in a comment under its heading: <!-- 涉及：path, path -->
// (a file, or everything under a folder). Without an earlier tag: all items. Usage: node scripts/windows-checklist.mjs
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const own = git("tag", "--points-at", "HEAD").split("\n").filter(Boolean);
// The last finished version before this one; candidates (v1.2.3-rc.1) are not what a computer has installed.
const earlier = git("tag", "--merged", "HEAD", "--sort=-v:refname", "v*").split("\n").find((tag) => tag && !own.includes(tag) && !tag.includes("-"));
const changed = earlier ? git("diff", "--name-only", `${earlier}..HEAD`).split("\n") : undefined;
const list = readFileSync("docs/windows.md", "utf8").split(/^## /m).find((part) => part.startsWith("真机检查清单"));
const items = list.split(/^### /m).slice(1).map((text) => {
  const files = /<!-- 涉及：(.+?) -->/.exec(text)?.[1].split(/[,，]\s*/) ?? [];
  if (!files.length) throw new Error("没有写明涉及哪些文件：" + text.split("\n")[0]);
  return { text: text.replace(/\n?<!-- 涉及：.+? -->/, "").trim(), files };
});
const due = items.filter(({ files }) => !changed || files.includes("*") || files.some((file) => changed.some((path) => path === file || path.startsWith(file.replace(/\/$/, "") + "/"))));
const version = JSON.parse(readFileSync("package.json", "utf8")).version;
console.log([`# Rymoux ${version} · Windows 真机检查`, "", earlier ? `只列出从 ${earlier} 以来改动涉及的项目（${due.length} / ${items.length}）。` : "第一个 Windows 版本，请按顺序全部检查一遍。",
  "完整说明和已知问题见 `docs/windows.md`。", "", ...due.map(({ text }, index) => `## ${index + 1}. ${text.replace(/^\d+\.\s*/, "")}\n`)].join("\n"));
