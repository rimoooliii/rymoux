const divider = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const fenceLine = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const inline = /(?<!`)(`+)(?!`)[^\n]*?(?<!`)\1(?!`)|(?<![\\$])\$(?!\$)(?=\S)((?:\\.|[^\\$\n])*?\S)\$(?![\d$])/g;

export function protectTableMathPipes(markdown: string): string {
  const lines = markdown.split("\n");
  let fence: string | undefined;
  let table = false;

  function protect(line: string) {
    return line.replace(inline, (span, code: string | undefined, math: string | undefined) => {
      if (code || !math) return span;
      return "$" + math.replace(/\\\||\|/g, (pipe) => pipe === "|" ? "\\vert " : "\\Vert ") + "$";
    });
  }

  return lines.map((line, index) => {
    const marker = fenceLine.exec(line);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
      return line;
    }
    if (marker) {
      fence = marker[1];
      table = false;
      return line;
    }
    if (!line.trim() || /^(?: {4}|\t| {0,3}(?:>|#{1,6}(?:\s|$)|[-+*]\s|\d+[.)]\s))/.test(line)) {
      table = false;
      return line;
    }
    if (line.includes("|") && divider.test(lines[index + 1] ?? "")) table = true;
    return table ? protect(line) : line;
  }).join("\n");
}
