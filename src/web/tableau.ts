// Young tableaux in formulas. KaTeX has neither \cline nor the ytableau / youngtab packages, so a tableau written with
// them showed raw commands. It is rewritten here, before KaTeX, into rows of equal boxes made of commands KaTeX has.
// Handled: an all-boxes array closed with \cline, the ytableau environment, \young(12,3), \yng(2,1), \ydiagram{2,1}.

/** `undefined`: no box there (a skew or shorter row). `""`: an empty box. */
type Cell = string | undefined;

/** Splits at `separator` outside braces. */
function split(text: string, separator: "\\\\" | "&") {
  const parts = [""];
  let depth = 0;
  for (let index = 0; index < text.length; index++) {
    if (!depth && text.startsWith(separator, index)) { parts.push(""); index += separator.length - 1; continue; }
    const char = text[index];
    if (char === "\\") { parts[parts.length - 1] += char + (text[++index] ?? ""); continue; }
    if (char === "{") depth++;
    if (char === "}") depth--;
    parts[parts.length - 1] += char;
  }
  return parts;
}

/** Roughly how many letters wide a cell is: a command counts as one letter, a sub- or superscript as two thirds. */
function letters(cell: string) {
  const plain = cell.replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\s*(?=\{)/g, "").replace(/\\[A-Za-z]+\s*|\\./g, "x");
  const scripts = (plain.match(/[_^](?:\{([^{}]*)\}|.)/g) ?? []).join("").replace(/[_^{}\s]/g, "").length;
  return plain.replace(/[_^](?:\{[^{}]*\}|.)/g, "").replace(/[{}\s]/g, "").length + scripts * 0.67;
}

function draw(rows: Cell[][]) {
  const widest = Math.max(1, ...rows.flat().map((cell) => letters(cell ?? "")));
  const half = (Math.max(0.9, widest * 0.55 + 0.3) / 2).toFixed(2);
  const box = (cell: Cell) => cell === undefined ? `\\kern${(Number(half) * 2 + 0.6).toFixed(2)}em`
    : `\\boxed{\\rule[-0.13em]{0pt}{0.9em}\\kern${half}em\\mathclap{\\smash{${cell || "\\vphantom{1}"}}}\\kern${half}em}`;
  // Neighbours share one 0.04em line.
  return `\\begin{array}{l}${rows.map((row) => row.map(box).join("\\kern-0.04em")).join("\\\\[-0.04em]")}\\end{array}`;
}

/** The rows of an array body. A row is as long as its filled cells, or as the \cline under it. */
function arrayRows(body: string): Cell[][] {
  const chunks = split(body, "\\\\").map((chunk, index) => {
    const text = (index ? chunk.replace(/^\s*\[[^\]]*\]/, "") : chunk).trim();
    const rules = /^(?:\\(?:hline|cline\s*\{[^{}]*\})\s*)*/.exec(text)![0];
    return { rules, cells: split(text.slice(rules.length), "&").map((cell) => cell.trim().replace(/\\$/, "{}")) };
  });
  return chunks.map(({ cells }, index) => {
    const under = chunks[index + 1]?.rules ?? "";
    const line = /\\cline\s*\{\s*(\d+)\s*-\s*(\d+)\s*\}/.exec(under);
    const filled = cells.findLastIndex(Boolean) + 1;
    const length = Math.max(filled, line ? Number(line[2]) : 0) || (cells.length > 1 && under ? cells.length : 0);
    const first = line ? Number(line[1]) - 1 : filled ? cells.findIndex(Boolean) : 0;
    return Array.from({ length }, (_, column): Cell => cells[column] || (column >= first ? "" : undefined));
  }).filter((cells) => cells.length > 0);
}

/** `12{10},3`: one box per letter, command or braced group. */
const youngRows = (text: string): Cell[][] => text.split(",").map((row) =>
  (row.match(/\{[^{}]*\}|\\[A-Za-z]+|\\.|[^\s]/g) ?? []).map((cell) => cell === "~" || cell === "\\ " ? "" : cell.replace(/^\{([\s\S]*)\}$/, "$1").trim()));
const diagram = (text: string): Cell[][] => text.split(",").map((length) => Array.from({ length: Math.min(40, Number(length) || 0) }, () => ""));

export function youngTableaux(tex: string) {
  if (!/\\(?:cline|young|yng|ydiagram)|\{ytableau\}/.test(tex)) return tex;
  return tex
    .replace(/\\begin\s*\{array\}\s*(?:\[[a-z]\])?\s*\{([^{}]*)\}((?:(?!\\begin\s*\{|\\end\s*\{)[\s\S])*)\\end\s*\{array\}/g, (whole, columns: string, body: string) => {
      if (!body.includes("\\cline")) return whole;
      // Boxes on every column: a tableau. Any other table keeps its layout, with the partial lines drawn in full.
      if (/^\s*\|(?:\s*[clr]\s*\|)+\s*$/.test(columns)) return draw(arrayRows(body));
      return whole.replace(/\\cline\s*\{[^{}]*\}/g, "\\hline ");
    })
    .replace(/\\begin\s*\{ytableau\}((?:(?!\\end\s*\{)[\s\S])*)\\end\s*\{ytableau\}/g, (_, body: string) => draw(split(body, "\\\\")
      .map((row) => split(row, "&").map((cell) => cell.trim())).filter((cells, index, rows) => cells.some(Boolean) || index < rows.length - 1)
      .map((cells) => cells.map((cell): Cell => /^\\none\b/.test(cell) ? undefined : cell.replace(/^\*(?:\[[^\]]*\])?\([^)]*\)\s*/, "")))))
    .replace(/\\young\s*\(([^()]*)\)/g, (_, rows: string) => draw(youngRows(rows)))
    .replace(/\\yng\s*\(([\d,\s]*)\)/g, (_, rows: string) => draw(diagram(rows)))
    .replace(/\\ydiagram\s*\{([\d,\s]*)\}/g, (_, rows: string) => draw(diagram(rows)));
}
