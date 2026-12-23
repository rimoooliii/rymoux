import { readFile } from "node:fs/promises";
import katex from "katex";

const defaultSource = new URL("../templates/physics-book/memory/macros.tex", import.meta.url);
const source = await readFile(process.argv[2] ?? defaultSource, "utf8");
const macros: NonNullable<katex.KatexOptions["macros"]> = Object.create(null);
katex.renderToString(source, { macros, globalGroup: true, throwOnError: true, trust: false });

const examples = new Map([
  ["\\dd", "\\int_{-\\infty}^{\\infty}e^{-x^2}\\dd x"],
  ["\\Tr", "\\Tr(\\rho A)"],
  ["\\expect", "\\expect{A}"],
]);
const names = Object.keys(macros).sort();
if (JSON.stringify(names) !== JSON.stringify([...examples.keys()].sort())) {
  throw new Error("宏和验收算式不匹配。已载入 " + names.join(", ") + "。编辑宏时请同步更新算式。");
}

for (const [name, example] of examples) {
  const result = katex.renderToString(example, { macros: { ...macros }, throwOnError: true, trust: false });
  if (!result.includes('class="katex"')) throw new Error("KaTeX 未渲染 " + name);
  console.log("KaTeX OK " + name);
}
