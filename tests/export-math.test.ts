import { expect, test } from "vitest";
import { exportSession } from "../src/server/export.js";
import { record } from "../src/server/store.js";
import type { SessionMeta } from "../src/server/types.js";

const session = { id: "s", title: "导出公式", runtimeId: "codex", roleId: "general", configChoices: {}, pinnedMessageIds: [], updatedAt: "" } as SessionMeta;

test("HTML export renders every formula, including the chat view's own macros", async () => {
  const text = [
    "用完备关系 $\\sum_s u^s(p)\\bar u^s(p)=\\slashed p+m$ 和 $\\sum_s v^s(p)\\bar v^s(p)=\\not p-m$ 得到下面两行。有 $$ \\begin{aligned}",
    "L^{\\mu\\rho} &=\\operatorname{tr}\\!\\left[(\\slashed p'-m_e)\\gamma^\\mu (\\slashed p+m_e)\\gamma^\\rho\\right],\\\\",
    "H_{\\mu\\rho} &= a < b \\end{aligned} $$ 因子 1/4 来自两个入射粒子。",
  ].join("\n");
  const { body } = await exportSession("html", session, [record("assistant", text, { runtimeId: "codex" })], "");
  const html = String(body).replace(/<annotation[^>]*>[^<]*<\/annotation>/g, "");
  expect(html).not.toMatch(/\\slashed|\\sum_s|\\begin\{aligned\}|rymoux-math/);
  expect(html.match(/<math /g)?.length).toBe(3);
  expect(html).toContain('display="block"');
});

test("semantic colours become coloured spans in HTML and LaTeX, and plain words in Markdown", async () => {
  const { inkMarkdown } = await import("../src/web/ink.js");
  const text = "结论：:key[截面 $\\propto \\beta$]，:term[螺旋度]。`:key[代码]` 与 a:b[1] 保持原样。";
  expect(inkMarkdown(text, "plain")).toBe("结论：截面 $\\propto \\beta$，螺旋度。`:key[代码]` 与 a:b[1] 保持原样。");
  expect(inkMarkdown(text, "span")).toBe("结论：[截面 $\\propto \\beta$]{.ink-key}，[螺旋度]{.ink-term}。`:key[代码]` 与 a:b[1] 保持原样。");
  const html = String((await exportSession("html", session, [record("assistant", text, { runtimeId: "codex" })], "")).body);
  expect(html).toMatch(/<span class="ink-key">截面\s<span class="katex">/);
  expect(html).toMatch(/<span\s+class="ink-term">螺旋度<\/span>/);
});

test("tagged aligned rows keep both numbers without numbering unrelated rows", async () => {
  const { isolateDisplayMath } = await import("../src/web/displayMath.js");
  const math = String.raw`$$\begin{aligned}a&=b\tag{1}\\c&=d\tag{2}\end{aligned}$$`;
  expect(isolateDisplayMath(math)).toContain("\\begin{align*}");
  expect(isolateDisplayMath("~~ even " + "\x60" + math + "\x60")).toContain(math);
  const html = String((await exportSession("html", session, [record("assistant", math)], "")).body);
  expect(html).toContain('display="block"');
  expect(html).not.toContain('class="katex-error"');
  expect(html).toContain("\\tag{2}");
  const bracketed = "\\[" + math.slice(2, -2) + "\\]";
  const display = await exportSession("html", session, [record("assistant", bracketed)], "");
  expect(String(display.body)).toContain('display="block"');
  expect(String(display.body)).not.toContain('class="katex-error"');
});
