// Semantic text colour ("ink"): models may mark a few short phrases as :key[…] (main point), :term[…] (a term
// being defined), :ok[…] (a checked, holding result) or :warn[…] (a pitfall or condition). Only these four
// roles exist, so the palette stays small and is set by the design, not by the model.
import type { Paragraph, PhrasingContent, Root, RootContent, Text } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { directiveFromMarkdown } from "mdast-util-directive";
import { nameOf } from "./paths.js";
import { directive } from "micromark-extension-directive";
import remarkDirective from "remark-directive";
import { protectedRanges } from "./displayMath.js";
import { say } from "../i18n/index.js";

export const inkRoles = ["key", "term", "ok", "warn"] as const;
const roles = new Set<string>(inkRoles);

type Directive = Extract<RootContent, { type: "textDirective" | "leafDirective" | "containerDirective" }>;
const isDirective = (node: RootContent): node is Directive =>
  node.type === "textDirective" || node.type === "leafDirective" || node.type === "containerDirective";

/** Anything that is not one of our four roles goes back to the text the model wrote. */
function restore(node: Directive, source: string): RootContent[] {
  const start = node.position?.start.offset, end = node.position?.end.offset;
  const raw = start !== undefined && end !== undefined ? source.slice(start, end) : ":" + node.name;
  const text = (value: string): Text => ({ type: "text", value });
  if (node.type === "textDirective") {
    const first = node.children[0]?.position?.start.offset, last = node.children.at(-1)?.position?.end.offset;
    if (start === undefined || end === undefined || first === undefined || last === undefined) return [text(raw)];
    return [text(source.slice(start, first)), ...node.children, text(source.slice(last, end))];
  }
  const paragraph = (value: string): Paragraph => ({ type: "paragraph", children: [text(value)] });
  if (node.type === "leafDirective") return [paragraph(raw)];
  const lines = raw.split("\n");
  return [paragraph(lines[0]), ...node.children, ...(lines.length > 1 && /^\s*:{3,}\s*$/.test(lines.at(-1)!) ? [paragraph(lines.at(-1)!)] : [])];
}

function remarkInkRoles() {
  return (tree: Root, file: { value?: unknown }) => {
    const source = String(file.value ?? "");
    function walk(parent: { children: RootContent[] }) {
      for (let index = 0; index < parent.children.length; index++) {
        const node = parent.children[index];
        if (isDirective(node)) {
          // Codex cites the files it delivered as :codex-file-citation{path="…" purpose="output"}: show a file to open.
          const path = /file-citation$/.test(node.name) ? node.attributes?.path : undefined;
          if (path) {
            node.data = { hName: "span", hProperties: { className: ["file-cite"], dataPath: path, title: say("{path}\n点击用本机程序打开", { path }) } };
            node.children = [{ type: "text", value: nameOf(path) }] as typeof node.children;
            continue;
          }
          if (node.type === "textDirective" && roles.has(node.name)) {
            node.data = { hName: "span", hProperties: { className: ["ink", "ink-" + node.name] } };
          } else {
            const replaced = restore(node, source);
            parent.children.splice(index, 1, ...replaced);
            index--;
            continue;
          }
        }
        if ("children" in node) walk(node as { children: RootContent[] });
      }
    }
    walk(tree);
  };
}

/** The end of the bracket opened just before `from` (math and code skipped), and whether a blank line came first. */
function closing(text: string, from: number) {
  let depth = 1;
  for (let index = from; index < text.length; index++) {
    const char = text[index];
    if (char === "\\") index++;
    else if (char === "$" || char === "`") {
      const run = text[index + 1] === char ? char + char : char;
      const end = text.indexOf(run, index + run.length);
      if (end > 0) index = end + run.length - 1;
    } else if (char === "[") depth++;
    else if (char === "]" && !--depth) return { end: index, split: /\n[ \t]*\n/.test(text.slice(from, index)) };
  }
}
/** Brackets in a label's formula must pair up for the directive to be read: an interval such as [0,1) is spelled out. */
const pairedMath = (label: string) => label.replace(/\$\$([\s\S]*?)\$\$|\$((?:\\.|[^\\$])*)\$/g, (_, block: string | undefined, inline: string | undefined) => {
  const math = (block ?? inline ?? "").trim();
  let depth = 0, paired = true;
  for (const char of math) { if (char === "[") depth++; else if (char === "]" && --depth < 0) paired = false; }
  return "$" + (paired && !depth ? math : math.replace(/\[/g, "\\lbrack ").replace(/\]/g, "\\rbrack ")) + "$";
});

/** Models sometimes write a mark slightly wrong (`: key[…]`, `：key[…]`, `::key[…]`), or a label the directive syntax
 *  cannot read. Put those right, so the page never shows the code; a mark never closed (or still arriving) and one
 *  that spans paragraphs lose the mark and keep the words. */
export function inkMarks(text: string): string {
  if (!/[:：][ \t]*(?:key|term|ok|warn)\[/.test(text)) return text;
  const code = protectedRanges(text);
  let result = "", cursor = 0;
  for (const match of text.matchAll(/(：?)(:*)([ \t]*)(?<![A-Za-z])(key|term|ok|warn)\[/g)) {
    const [whole, wide, colons, , role] = match;
    if (match.index < cursor || (!wide && !colons) || code.some(([start, end]) => match.index >= start && match.index < end)) continue;
    const from = match.index + whole.length;
    const found = closing(text, from);
    const lineStart = !text.slice(text.lastIndexOf("\n", match.index - 1) + 1, match.index).trim();
    // `::` in a sentence is a colon and a mark.
    result += text.slice(cursor, match.index) + (wide || (colons.length > 1 && !lineStart ? "：" : ""));
    if (!found) { cursor = from; continue; }
    const label = inkMarks(pairedMath(text.slice(from, found.end)));
    result += found.split ? label : ":" + role + "[" + label + "]";
    cursor = found.end + 1;
  }
  return result + text.slice(cursor);
}

/** remark plugins for the chat view: parse directives, keep our four roles, put the rest back as text. */
export const remarkInk = [remarkDirective, remarkInkRoles] as const;

/** For export: `[…]{.ink-key}` spans for Pandoc (HTML/LaTeX colour them), or the plain words for Markdown. */
export function inkMarkdown(text: string, mode: "span" | "plain") {
  text = inkMarks(text);
  if (!/:(?:key|term|ok|warn)\[/.test(text)) return text;
  const tree = fromMarkdown(text, { extensions: [directive()], mdastExtensions: [directiveFromMarkdown()] });
  const spans: { start: number; end: number; label: string; name: string }[] = [];
  function walk(node: RootContent | Root) {
    if (node.type === "textDirective" && roles.has(node.name)) {
      const start = node.position?.start.offset, end = node.position?.end.offset;
      if (start === undefined || end === undefined) return;
      const raw = text.slice(start, end);
      const labelEnd = raw.endsWith("}") ? raw.lastIndexOf("]{") : raw.length - 1;
      spans.push({ start, end, label: raw.slice(node.name.length + 2, labelEnd), name: node.name });
      return;
    }
    if ("children" in node) for (const child of node.children as (RootContent | PhrasingContent)[]) walk(child);
  }
  walk(tree);
  let result = text;
  for (const { start, end, label, name } of spans.reverse()) {
    result = result.slice(0, start) + (mode === "span" ? "[" + label + "]{.ink-" + name + "}" : label) + result.slice(end);
  }
  return result;
}
