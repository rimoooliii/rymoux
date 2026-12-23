import { expect, test } from "vitest";
import { protectTableMathPipes } from "../src/web/protectTableMathPipes.js";

test("protects only inline math in GFM tables", () => {
  const row = String.raw`| $\|\psi\|^2$ | $|x|$ 和 $\langle a|b\rangle$ 与 ` + "`$|z|$` |";
  const fixed = String.raw`| $\Vert \psi\Vert ^2$ | $\vert x\vert $ 和 $\langle a\vert b\rangle$ 与 ` + "`$|z|$` |";
  const table = "| 量 | 值 |\n| :--- | ---: |\n" + row;
  const source = [String.raw`正文 $|x|$ 不变。`, table, "```markdown\n" + table + "\n```", row].join("\n\n");
  expect(protectTableMathPipes(source)).toBe(source.replace(table, () => table.replace(row, () => fixed)));
  expect(protectTableMathPipes(String.raw`$|x|$ | 名称` + "\n--- | ---"))
    .toBe(String.raw`$\vert x\vert $ | 名称` + "\n--- | ---");
});
