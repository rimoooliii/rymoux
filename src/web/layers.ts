// Layered replies: a long answer is written as core sentences, each followed by a folded detail block
//   :::detail[the conclusion of this step, as one full sentence]
//   derivation, intermediate algebra, checks, code …
//   :::
// The page shows the sentences and folds the details. Splitting happens on lines here, before Markdown rendering:
// the renderer parses each block of a reply separately and would cut a fold that spans several paragraphs.
import { say } from "../i18n/index.js";

export type Segment =
  | { kind: "text"; text: string }
  /** auto: a long code block folded by the page itself, in a reply that marked nothing. open: still streaming. */
  | { kind: "detail"; label: string; body: string; open: boolean; auto?: boolean };

const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const opener = /^ {0,3}:{3,}\s*detail\s*\[(.*)\]\s*(?:\{[^}]*\})?\s*$/;
const closer = /^ {0,3}:{3,}\s*$/;
const foldCodeOver = 15;

export function hasLayers(text: string) { return /^ {0,3}:{3,}\s*detail\s*\[/m.test(text); }

export function splitLayers(text: string): Segment[] {
  const marked = hasLayers(text);
  if (!marked && !text.includes("```") && !text.includes("~~~")) return [{ kind: "text", text }];
  const segments: Segment[] = [];
  let plain: string[] = [];
  let detail: { label: string; lines: string[] } | undefined;
  let code: { marker: string; lines: string[]; language: string } | undefined;
  const flushPlain = () => { if (plain.join("").trim()) segments.push({ kind: "text", text: plain.join("\n") }); plain = []; };
  for (const line of text.split("\n")) {
    const target = detail ? detail.lines : code ? code.lines : plain;
    if (code) {
      code.lines.push(line);
      const match = fence.exec(line);
      if (match && match[1][0] === code.marker[0] && match[1].length >= code.marker.length && !match[2].trim()) {
        // A long code block in a reply that marked nothing folds on its own; anything else stays where it was.
        const body = code.lines.join("\n");
        const count = code.lines.length - 2;
        if (!marked && !detail && count > foldCodeOver) {
          flushPlain();
          segments.push({ kind: "detail", label: say("{value} · {count} 行", { value: code.language || say("代码"), count }), body, open: false, auto: true });
        } else (detail ? detail.lines : plain).push(body);
        code = undefined;
      }
      continue;
    }
    const opening = fence.exec(line);
    if (opening) { code = { marker: opening[1], lines: [line], language: opening[2].trim().split(/\s+/)[0] ?? "" }; continue; }
    if (!detail && marked) {
      const match = opener.exec(line);
      if (match) { flushPlain(); detail = { label: match[1].trim(), lines: [] }; continue; }
    } else if (detail && closer.test(line)) {
      segments.push({ kind: "detail", label: detail.label, body: detail.lines.join("\n"), open: false });
      detail = undefined;
      continue;
    }
    target.push(line);
  }
  if (code) (detail ? detail.lines : plain).push(code.lines.join("\n"));
  if (detail) segments.push({ kind: "detail", label: detail.label, body: detail.lines.join("\n"), open: true });
  flushPlain();
  return segments;
}

/** The same reply as ordinary Markdown (copying, quoting, export): each fold becomes its sentence in bold, then its body. */
export function plainLayers(text: string) {
  if (!hasLayers(text)) return text;
  return splitLayers(text).map((segment) => segment.kind === "text" ? segment.text
    : segment.auto ? segment.body : `**${segment.label}**\n\n${segment.body.trim()}`).join("\n\n");
}
