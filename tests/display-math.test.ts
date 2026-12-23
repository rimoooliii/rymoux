import { describe, expect, it } from "vitest";
import { fromMarkdown } from "mdast-util-from-markdown";
import { mathFromMarkdown } from "mdast-util-math";
import { math } from "micromark-extension-math";
import { isolateDisplayMath } from "../src/web/displayMath.js";

const parse = (text: string) => fromMarkdown(text, { extensions: [math()], mdastExtensions: [mathFromMarkdown()] });
function kinds(text: string) {
  const found: string[] = [];
  const walk = (node: { type: string; children?: unknown[] }) => { found.push(node.type); for (const child of node.children ?? []) walk(child as never); };
  walk(parse(text) as never);
  return found;
}

describe("isolateDisplayMath", () => {
  it("closes an aligned block whose $$ shares a line with text", () => {
    const source = "振幅：\n$$\\begin{aligned}\na &= b \\\\\n&= c\n\\end{aligned}$$\n$x$-项与 $y$-项都要保留。\n\n后文。";
    const fixed = isolateDisplayMath(source);
    expect(fixed).toContain("$$\n\\begin{aligned}");
    expect(fixed).toContain("\\end{aligned}\n$$\n$x$-项");
    const tree = parse(fixed);
    const blocks = tree.children.filter(({ type }) => type === "math");
    expect(blocks).toHaveLength(1);
    expect((blocks[0] as { value: string }).value).toContain("\\begin{aligned}");
    expect(kinds(fixed).filter((type) => type === "inlineMath")).toHaveLength(2);
    expect(kinds(fixed)).toContain("paragraph");
  });
  it("turns a one-line $$…$$ after text into a display block", () => {
    const fixed = isolateDisplayMath("频率关系：\n$$\\omega' = \\frac{\\omega}{1+x}$$\n\n下一段");
    expect(parse(fixed).children.map(({ type }) => type)).toEqual(["paragraph", "math", "paragraph"]);
  });
  it("splits $$ in the middle of a sentence", () => {
    const fixed = isolateDisplayMath("由此 $$E = mc^2$$ 成立。");
    expect(parse(fixed).children.map(({ type }) => type)).toEqual(["paragraph", "math", "paragraph"]);
  });
  it("keeps list items intact", () => {
    const fixed = isolateDisplayMath("- 能量 $$E = mc^2$$ 守恒\n- 第二项");
    const list = parse(fixed).children[0] as { type: string; children: { children: { type: string }[] }[] };
    expect(list.type).toBe("list");
    expect(list.children).toHaveLength(2);
    expect(list.children[0].children.map(({ type }) => type)).toEqual(["paragraph", "math", "paragraph"]);
  });
  it("leaves code, tables, escaped and unclosed dollars alone", () => {
    for (const text of ["```\n$$a$$ b\n```", "`$$x$$` 文本", "| $$a$$ | b |\n| - | - |", "价格 \\$$5", "流式 $$\\frac{a}{"]) {
      expect(isolateDisplayMath(text)).toBe(text);
    }
  });
  it("is idempotent on well-formed blocks", () => {
    const text = "文字\n\n$$\nx^2\n$$\n\n后文";
    expect(isolateDisplayMath(text)).toBe(text);
  });
});

import { slashNotation } from "../src/web/displayMath.js";
describe("slashNotation", () => {
  it("rewrites slashed letters only", () => {
    expect(slashNotation("i(\\not{p}+\\not k+m) \\not{\\partial}")).toBe("i(\\slashed{p}+\\slashed{k}+m) \\slashed{\\partial}");
    expect(slashNotation("a \\not= b, x \\not\\in A, \\not{=}")).toBe("a \\not= b, x \\not\\in A, \\not{=}");
  });
});
