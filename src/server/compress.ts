// Compression rules for long command output (rx and the Claude Code output hook). Pure functions, no I/O.
// The rules are deliberately generic: compilers, test runners, Python, LaTeX and shell tools all mark failures
// with a few recognisable words or shapes, and most of them print a file:line next to the message.

export interface ErrorEntry { text: string; where?: string; count: number }
export interface OutputSummary { lines: number; errors: ErrorEntry[]; totalErrors: number; tail: string[] }

export const limits = { errors: 8, tail: 20, width: 240 };

// eslint-disable-next-line no-control-regex
const ansi = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\r(?!\n)/g;
export const plain = (text: string) => text.replace(ansi, "");

const failure = [
  /\b(?:errors?|fatal|panic(?:ked)?|exception|fail(?:s|ed|ure|ures|ing)?)\b/i,
  /\bFAIL\b|[✗✘×]\s/,
  /^! /, // LaTeX: "! Undefined control sequence."
  /^Traceback \(most recent call last\)/,
  /^\s*[\w.]*(?:Error|Exception)\b(?::|$)/, // Python and JVM exception lines
  /undefined reference|segmentation fault|abort trap|core dumped|command not found|no such file or directory/i,
];
// Summaries that contain the words but report success.
const benign = /\b(?:0|no|zero)\s+(?:errors?|failures?|failed|failing|problems?)\b|\b(?:errors?|failures?|failed)\s*[:=]\s*0\b|without errors|error\(s\):\s*0\b/i;
const pathLine = /((?:[A-Za-z]:)?\/?(?:[\w@+~.-]+\/)*[\w@+~-][\w@+~.-]*\.[A-Za-z][\w]{0,7})(?::(\d+)(?::(\d+))?|\((\d+),(\d+)\))/;
const pythonFrame = /File "([^"]+)", line (\d+)/;
const pointer = /^\s*(?:❯|-->|→|at\s+(?:.*\()?)\s*/;
const latexLine = /^l\.(\d+)\b/;
const latexFile = /\((\.{0,2}\/?[^\s()]+\.(?:tex|sty|cls|bib|ltx|dtx|qmd))/g;

const host = /^[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|cn|edu|gov|ai|co|uk|de|jp|fr|ru|app)$/;
/** The first file:line in a line, and the text it was written as (tsc writes file(line,col)). */
function location(line: string) {
  const match = pathLine.exec(line);
  // A URL's host:port is not a place in a file.
  if (!match || line[match.index - 1] === "/" || host.test(match[1]) || match[1].includes("node_modules/")) return undefined;
  const row = match[2] ?? match[4], column = match[3] ?? match[5];
  return { where: match[1] + ":" + row + (column ? ":" + column : ""), written: match[0] };
}
const clip = (text: string) => text.length > limits.width ? text.slice(0, limits.width - 1) + "…" : text;

export function summarize(output: string): OutputSummary {
  const all = plain(output).split("\n");
  if (all.at(-1) === "") all.pop();
  const errors = new Map<string, ErrorEntry>();
  let total = 0;
  let frame: string | undefined;
  let tracing = false;
  let texFile: string | undefined;
  const add = (text: string, where?: string) => {
    total++;
    const key = text.trim();
    const entry = errors.get(key);
    if (entry) entry.count++;
    else errors.set(key, { text: clip(key), where, count: 1 });
  };
  for (let index = 0; index < all.length; index++) {
    const line = all[index];
    for (const match of line.matchAll(latexFile)) texFile = match[1];
    const python = pythonFrame.exec(line);
    if (python) { frame = python[1] + ":" + python[2]; continue; }
    if (/^Traceback \(most recent call last\)/.test(line)) { tracing = true; frame = undefined; continue; }
    if (tracing && /^\S/.test(line)) {
      // The first unindented line after a traceback is the exception itself.
      add(line, frame);
      tracing = false;
      frame = undefined;
      continue;
    }
    if (tracing || !line.trim() || benign.test(line) || !failure.some((rule) => rule.test(line))) continue;
    const own = location(line);
    let where = own?.where;
    // A Python SyntaxError prints its frame without a traceback header.
    if (!where && frame && /^\s*[\w.]*(?:Error|Exception)\b/.test(line)) where = frame;
    frame = undefined;
    if (!where && line.startsWith("! ")) {
      const next = all.slice(index + 1, index + 8).find((item) => latexLine.test(item));
      if (next) where = (texFile ?? "?") + ":" + latexLine.exec(next)![1];
    }
    if (!where) {
      const next = all.slice(index + 1, index + 4).find((item) => pointer.test(item) && location(item));
      if (next) where = location(next)!.where;
    }
    add(own ? line.replace(own.written, "").replace(/^[\s:·-]+/, "") || line : line, where);
  }
  return { lines: all.length, errors: [...errors.values()].slice(0, limits.errors), totalErrors: total, tail: all.slice(-limits.tail).map(clip) };
}

/** What the model sees: exit status, the first distinct errors with their places, the last lines and the log path. */
export function report(summary: OutputSummary, details: { exit: string; seconds?: number; log?: string; logError?: string }) {
  const head = ["rx: " + details.exit, summary.lines + " lines", details.seconds !== undefined ? details.seconds.toFixed(1) + " s" : ""].filter(Boolean).join(" · ");
  const parts = [head];
  // A short output is all tail: listing its errors again adds nothing.
  if (summary.lines > limits.tail && summary.errors.length) {
    parts.push(`errors (${summary.errors.length} distinct of ${summary.totalErrors}):`,
      ...summary.errors.map(({ text, where, count }) => "  " + [where, text].filter(Boolean).join(" · ") + (count > 1 ? ` (×${count})` : "")));
  }
  if (summary.tail.length) parts.push(summary.lines > limits.tail ? `last ${summary.tail.length} lines:` : "output:", ...summary.tail.map((line) => "  " + line));
  parts.push(details.log ? "full log: " + details.log : "full log not saved: " + (details.logError ?? "unknown reason"));
  return parts.join("\n") + "\n";
}

/** Outputs below this stay as they are in the Claude Code hook; rx itself always prints the summary. */
export const longOutput = (text: string) => text.length > 6000 || text.split("\n").length > 60;
