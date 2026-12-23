import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { RenderMarkdown } from "../src/web/Message.js";

const html = (text: string) => renderToStaticMarkup(<RenderMarkdown text={text} />);
test("renders math delimiters, currency, and code with the same Markdown pipeline", () => {
  const result = html("能量$E$为，价格是 $5 和 $10。 \\(x^2\\) 与 `$x$`。");
  expect(result).toContain('class="katex"');
  expect(result).toContain('$5 和 $10');
  expect(result).toMatch(/<code[^>]*>\$x\$<\/code>/);
  expect(result.match(/class="katex"/g)).toHaveLength(2);
});

test("isolates message macros and blocks authored HTML and external images", () => {
  const first = html("$\\gdef\\foo{X}\\foo$");
  const later = html("$\\foo$\n\n<img src=\"https://example.test/raw.png\">\n\n![remote](https://example.test/remote.png)");
  expect(first).toContain("<mi>X</mi>");
  expect(later).not.toContain("<mi>X</mi>");
  expect(later).not.toContain("<img");
});

test("routes workspace-only image URLs to the authenticated file API", () => {
  const rendered = renderToStaticMarkup(<RenderMarkdown sessionId="fixture" text={"![local](figures/one.svg)\n\n![remote](https://example.test/remote.png)"} />);
  expect(rendered).toContain("/api/sessions/fixture/files?path=figures%2Fone.svg");
  expect(rendered).not.toContain("example.test");
});

test("keeps relative workspace links actionable and disallowed links as text", () => {
  const result = renderToStaticMarkup(<RenderMarkdown sessionId="fixture" cwd="/work" open={() => {}}
    text={"[报告](./notes/report.pdf) · [外部资料](https://example.test/read?a=1&b=2) · <http://example.test/> · [非法](javascript:alert%281%29) · [超出目录](../outside/private.pdf)"} />);
  expect(result).toContain('<button type="button" class="workspace-link" title="notes/report.pdf">报告</button>');
  expect(result).toContain("非法");
  expect(result).toContain("超出目录");
  expect(result).toContain('href="https://example.test/read?a=1&amp;b=2"');
  expect(result).toContain('href="http://example.test/"');
  expect(result).not.toContain("[blocked]");
  expect(result).not.toContain("private.pdf");
});

test("colours the four semantic roles and leaves other colon-bracket text as written", () => {
  const result = html("结论是 :key[截面与 $\\beta$ 成正比]，:term[螺旋度] 守恒；:ok[已核对]。比例 a:b[1] 不变，:warn[$m_e\\to0$ 时成立]。\n\n::note[整行]");
  expect(result).toMatch(/<span class="ink ink-key">截面与 <span class="katex">/);
  expect(result).toContain('<span class="ink ink-term">螺旋度</span>');
  expect(result).toContain('<span class="ink ink-ok">已核对</span>');
  expect(result).toMatch(/<span class="ink ink-warn"><span class="katex">/);
  expect(result).toContain("比例 a:b[1] 不变");
  expect(result).toContain("::note[整行]");
});

test("closes an svg fence the model left open, so the prose after </svg> stays prose", async () => {
  const { closeSvgFences } = await import("../src/web/Figure.js");
  const svg = '<svg viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg">\n<text x="1" y="5">块</text>\n</svg>';
  const open = "**结论。**\n\n```svg\n" + svg + "\n之所以是 $3\\times3=9$，是因为两层重复码。\n\n| 码 | 比特 |\n| --- | --- |\n| Shor | 9 |";
  expect(closeSvgFences(open)).toBe("**结论。**\n\n```svg\n" + svg + "\n```\n之所以是 $3\\times3=9$，是因为两层重复码。\n\n| 码 | 比特 |\n| --- | --- |\n| Shor | 9 |");
  const rendered = html(open);
  expect(rendered).toContain("之所以是");
  const source = rendered.match(/<pre class="figure-source"><code>([^]*?)<\/code><\/pre>/)?.[1];
  expect(source).toContain("&lt;/svg&gt;");
  expect(source).not.toContain("之所以是");
  expect(rendered).toContain("<table");
  const closed = "```svg\n" + svg + "\n```\n\n后文";
  expect(closeSvgFences(closed)).toBe(closed);
  // While streaming, nothing or only part of the closing fence follows </svg>.
  for (const partial of ["```svg\n" + svg + "\n", "```svg\n" + svg + "\n``", "```svg\n" + svg]) expect(closeSvgFences(partial)).toBe(partial);
  // An svg fence without </svg> is not paired with a later block's </svg>.
  const broken = "```svg\n<svg>\n```\n\n文字\n\n```svg\n" + svg + "\n```";
  expect(closeSvgFences(broken)).toBe(broken);
});
