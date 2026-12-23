import { expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RenderMarkdown } from "../src/web/Message.js";
import { verdict } from "../src/web/References.js";

test("table breaks separate equations without enabling arbitrary HTML or changing code", () => {
  const text = "|向量|\n|---|\n|$x^2$<br>$y^2$<BR />第三行|\n|\u0060<br>\u0060|\n|<img src=x onerror=bad()>|";
  const html = renderToStaticMarkup(<RenderMarkdown text={text} />);
  expect(html.match(/<br\s*\/?>/g)).toHaveLength(2);
  expect(html.match(/class="katex"/g)).toHaveLength(2);
  expect(html).toContain("&lt;br&gt;");
  expect(html).not.toContain("<img");
});
test("link labels do not invalidate pages, paper checks retain positive and negative evidence", () => {
  const result = { kind: "found" as const, title: "Geometry of waves | Example" };
  expect(verdict("查看文档", result, false)[0]).toBe("可访问");
  expect(verdict("Geometry of waves", result)[0]).toBe("通过");
  expect(verdict("波的几何", result)[0]).toBe("待核验");
  expect(verdict("Geometry of particles", result)[0]).toBe("不通过");
  expect(verdict("查看文档", { kind: "missing" }, false)[0]).toBe("不通过");
});
