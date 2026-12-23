// Models often write display math as `text $$...$$ text`, or open `$$\begin{aligned}` on one line and close
// `\end{aligned}$$ more text` on another. remark-math only closes a math block on a line that holds `$$` alone,
// so such a block swallows the rest of the reply. Put every `$$…$$` pair on its own lines, keeping the
// container (list item or blockquote) prefix so the block stays where the model put it.

const fenceLine = /^ {0,3}(?:>\s?)*\s*(`{3,}|~{3,})/;

/** The code in a reply (fenced blocks and inline spans), as [start, end) offsets. */
export function protectedRanges(text: string) {
  const ranges: [number, number][] = [];
  let offset = 0;
  let fence: string | undefined;
  let fenceStart = 0;
  for (const line of text.split("\n")) {
    const match = fenceLine.exec(line);
    if (fence) {
      if (match && match[1][0] === fence[0] && match[1].length >= fence.length && !line.slice(match.index + match[0].length).trim()) {
        ranges.push([fenceStart, offset + line.length]);
        fence = undefined;
      }
    } else if (match) {
      fence = match[1];
      fenceStart = offset;
    } else {
      for (const code of line.matchAll(/(`+)[^`]*?\1/g)) ranges.push([offset + code.index, offset + code.index + code[0].length]);
    }
    offset += line.length + 1;
  }
  if (fence) ranges.push([fenceStart, text.length]);
  return ranges;
}

function containerPrefix(line: string) {
  const match = /^((?: {0,3}>[ \t]?)*)( *)((?:[-*+]|\d{1,9}[.)])[ \t]+)?/.exec(line)!;
  return match[1] + " ".repeat(match[2].length + (match[3]?.length ?? 0));
}

export function isolateDisplayMath(text: string) {
  if (!text.includes("$$")) return text;
  const ranges = protectedRanges(text);
  const inCode = (index: number) => ranges.some(([start, end]) => index >= start && index < end);
  const marks: number[] = [];
  for (let index = text.indexOf("$$"); index >= 0; index = text.indexOf("$$", index + 2)) {
    let slashes = 0;
    while (text[index - 1 - slashes] === "\\") slashes++;
    if (slashes % 2 || inCode(index)) continue;
    marks.push(index);
  }
  let result = "";
  let cursor = 0;
  for (let pair = 0; pair + 1 < marks.length; pair += 2) {
    const open = marks[pair], close = marks[pair + 1];
    const lineStart = text.lastIndexOf("\n", open - 1) + 1;
    const lineEnd = (() => { const end = text.indexOf("\n", close); return end < 0 ? text.length : end; })();
    const firstLine = text.slice(lineStart, text.indexOf("\n", lineStart) < 0 ? text.length : text.indexOf("\n", lineStart));
    const prefix = containerPrefix(firstLine);
    if (/^\s*\|/.test(firstLine.slice(prefix.length)) || /^\s*\|/.test(firstLine)) continue; // table row: keep inline
    const before = text.slice(lineStart, open);
    const after = text.slice(close + 2, lineEnd);
    let body = text.slice(open + 2, close).replace(/^[ \t]*\n/, "").replace(/\n[ \t>]*$/, "").trim();
    if (!body) continue;
    // Only a top-level alignment can own per-row tags. Leave untagged rows unnumbered.
    if (/\\tag\*?\s*\{/.test(body)) body = body.replace(/^\\begin\{aligned\}([\s\S]*)\\end\{aligned\}$/, "\\begin{align*}$1\\end{align*}");
    const startsLine = before.trim() === "" || before === prefix || /^(?: {0,3}>[ \t]?)*\s*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?$/.test(before);
    let block = (startsLine ? "" : "\n" + prefix) + "$$\n" + prefix + body + "\n" + prefix + "$$";
    if (after.trim()) block += "\n" + prefix;
    result += text.slice(cursor, open) + block;
    cursor = close + 2;
    if (after.trim()) {
      // drop the spaces that separated `$$` from the text after it
      while (text[cursor] === " " || text[cursor] === "\t") cursor++;
    }
  }
  return result + text.slice(cursor);
}

// Feynman slash: `\not{p}` / `\not p` is a relation in KaTeX and gets wide spacing around it.
// Rewrite slashed letters (not real relations such as `\not=` or `\not\in`) to a zero-spacing overlay.
export function slashNotation(text: string) {
  if (!text.includes("\\not")) return text;
  return text.replace(/\\not\s*(?:\{\s*([A-Za-z]|\\(?:partial|nabla|varepsilon|epsilon))\s*\}|\s+([A-Za-z])(?![A-Za-z]))/g,
    (_, braced: string | undefined, bare: string | undefined) => "\\slashed{" + (braced ?? bare) + "}");
}
