// Part of npm run check: shared code never asks which system it runs on. What differs is in src/system, both systems
// complete (the compiler sees to that, and here: nothing in the interface is optional), or in the desktop apps.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const signs: [RegExp, string][] = [
  [/\bprocess\.platform\b|\bplatform\(\)|["'`](?:darwin|win32)["'`]/, "asks which system it is"],
  [/\bnavigator\??\.(?:platform|userAgent)\b/, "asks which system it is"],
  [/\bdataset\.desktop\s*[!=]==?\s*["'`]|\[data-desktop=/, "asks which desktop app it is in"],
  [/["'`](?:\/usr\/|\/bin\/|\/sbin\/|\/Applications\/|\/System\/|[A-Za-z]:\\\\Windows)/, "names a path of one system"],
  [/["'`](?:osascript|sw_vers|taskkill|powershell(?:\.exe)?|cmd\.exe|explorer(?:\.exe)?|xdg-open|\/bin\/zsh)["'`]/, "names a program of one system"],
];
const problems: string[] = [];
const list = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => entry.isDirectory()
  ? ["codex-types", "nebulae"].includes(entry.name) || join(folder, entry.name) === join("src", "system") ? [] : list(join(folder, entry.name)) : [join(folder, entry.name)]);
for (const file of list("src").filter((name) => /\.(?:tsx?|css)$/.test(name))) {
  let text = readFileSync(file, "utf8");
  // Comments may name systems; code may not.
  text = file.endsWith(".css") ? text.replace(/\/\*[\s\S]*?\*\//g, "") : ts.createPrinter({ removeComments: true }).printFile(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false));
  for (const line of text.split("\n")) for (const [sign, says] of signs) if (sign.test(line)) problems.push(`${file} ${says}: ${line.trim().slice(0, 140)}`);
}
for (const [file, name] of [["src/system/types.ts", "System"], ["src/system/page.ts", "PageSystem"]] as const) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  for (const node of source.statements) if (ts.isInterfaceDeclaration(node) && node.name.text === name) {
    for (const member of node.members) if (member.questionToken) problems.push(`${file}: ${member.name?.getText()} is optional, so a system could lack it unnoticed`);
  }
}
if (problems.length) { console.error(problems.join("\n") + `\n${problems.length} places outside src/system depend on the system (see AGENTS.md, section 10).`); process.exit(1); }
