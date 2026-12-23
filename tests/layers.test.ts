import { expect, test } from "vitest";
import { plainLayers, splitLayers } from "../src/web/layers.js";

const reply = [
  "先说结论：截面在高能时按 $\\ln s/s$ 下降。", "",
  ":::detail[对极化求和后只剩 $L^{\\mu\\nu}H_{\\mu\\nu}$ 一项]",
  "用完备关系把自旋求和化成迹。", "", "```python", ":::", "print(1)", "```", "", "最后得到 $e^4(2-\\beta^2\\sin^2\\theta)$。",
  ":::", "", "下一步要做的是积分。",
  ":::detail[积分后得到总截面]", "正在写……",
].join("\n");

test("splits core sentences from folded details, ignoring markers inside code", () => {
  const segments = splitLayers(reply);
  expect(segments.map((segment) => segment.kind)).toEqual(["text", "detail", "text", "detail"]);
  const [, first, , last] = segments;
  expect(first).toMatchObject({ kind: "detail", label: "对极化求和后只剩 $L^{\\mu\\nu}H_{\\mu\\nu}$ 一项", open: false });
  expect(first.kind === "detail" && first.body).toContain("print(1)");
  expect(first.kind === "detail" && first.body).toContain("最后得到");
  expect(last).toMatchObject({ kind: "detail", label: "积分后得到总截面", open: true });
});

test("folds only long code blocks in replies that marked nothing, and reads back as plain Markdown", () => {
  const long = ["看这段代码：", "```ts", ...Array.from({ length: 20 }, (_, index) => `line(${index});`), "```", "就这样。"].join("\n");
  expect(splitLayers(long).map((segment) => segment.kind)).toEqual(["text", "detail", "text"]);
  expect(splitLayers(long)[1]).toMatchObject({ label: "ts · 20 行", auto: true });
  expect(splitLayers("短代码\n```\nx\n```")).toEqual([{ kind: "text", text: "短代码\n```\nx\n```" }]);
  expect(plainLayers(reply)).toContain("**对极化求和后只剩 $L^{\\mu\\nu}H_{\\mu\\nu}$ 一项**\n\n用完备关系");
  expect(plainLayers(reply)).not.toContain(":::detail");
});
