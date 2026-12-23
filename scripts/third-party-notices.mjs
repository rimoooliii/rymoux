// Licence texts of what a distributed app contains: the npm packages bundled into it, and Node.js. To stdout.
// A package that states no licence, or one that is not on the list, stops the build.
// Usage: node scripts/third-party-notices.mjs [name of the app] [Rust target: also the crates of desktop/windows]
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

const allowed = /^(?:MIT|ISC|Apache-2\.0|BSD-2-Clause|BSD-3-Clause|0BSD|Unlicense|\(MPL-2\.0 OR Apache-2\.0\))$/;
const lock = JSON.parse(readFileSync("package-lock.json", "utf8")).packages;
const seen = new Set();
const mit = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
const [app = "Rymoux Demo", rustTarget] = process.argv.slice(2);
const parts = [app + " 使用了以下开源软件。", "", `Node.js ${process.version} — MIT`, "", "Copyright Node.js contributors. All rights reserved.", "", mit, "",
  `Node.js 内含组件的许可证全文：https://github.com/nodejs/node/blob/${process.version}/LICENSE`];
for (const [path, entry] of Object.entries(lock)) {
  if (!path || entry.dev || !existsSync(join(path, "package.json"))) continue;
  const { name, version, license } = JSON.parse(readFileSync(join(path, "package.json"), "utf8"));
  if (seen.has(name + "@" + version)) continue;
  seen.add(name + "@" + version);
  const file = readdirSync(path).find((item) => /^licen[cs]e/i.test(item));
  const text = file && readFileSync(join(path, file), "utf8").trim();
  // khroma leaves the field out; its licence file is the MIT text.
  const kind = license ?? (/^The MIT License|Permission is hereby granted, free of charge/m.test(text ?? "") ? "MIT" : undefined);
  if (!kind || !allowed.test(kind)) { console.error(`不能确认可再分发的许可证：${name}@${version}（${kind ?? "未写明"}）`); process.exit(1); }
  parts.push("", "-".repeat(72), `${name} ${version} — ${kind}`, "", text ?? (kind === "MIT" ? mit : "（包内没有许可证全文）"));
}
if (rustTarget) {
  parts.push("", "-".repeat(72), "Source Han Serif（思源宋体）— SIL Open Font License 1.1，全文见 SourceHanSerif-LICENSE.txt", "", "Microsoft Edge WebView2 由安装程序向微软下载，不在本包内。");
  const { packages, resolve } = JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1", "--filter-platform", rustTarget], { cwd: "desktop/windows", encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }));
  const used = new Set(resolve.nodes.map(({ id }) => id));
  const free = /MIT|Apache-2\.0|BSD-[23]-Clause|ISC|Zlib|Unlicense|CC0-1\.0|0BSD|BSL-1\.0|Unicode-3\.0|MPL-2\.0/;
  for (const { id, name, version, license, manifest_path, source } of packages) {
    if (!used.has(id) || !source) continue;
    if (!free.test(license ?? "")) { console.error(`不能确认可再分发的许可证：${name}@${version}（${license ?? "未写明"}）`); process.exit(1); }
    const folder = dirname(manifest_path);
    const texts = readdirSync(folder).filter((item) => /^(?:licen[cs]e|copying|notice)/i.test(item) && statSync(join(folder, item)).isFile()).map((item) => readFileSync(join(folder, item), "utf8").trim());
    parts.push("", "-".repeat(72), `${name} ${version} — ${license}`, "", texts.join("\n\n") || "（包内没有许可证全文）");
  }
}
console.log(parts.join("\n"));
