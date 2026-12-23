import { expect, test } from "vitest";
import { verdict } from "../src/web/References.js";

test("author and abbreviated link labels are not assertions about the title", () => {
  const paper = { kind: "found" as const, title: "Attention Is All You Need" };
  for (const name of ["Vaswani", "A. Vaswani et al. (2017)", "Ashish Vaswani", "Transformer", "Attention … Need", "注意力机制", "AIAYN"]) {
    expect(verdict(name, paper)[0]).toBe("待核验");
    expect(verdict(name, paper, false)[0]).toBe("可访问");
  }
  expect(verdict(paper.title, paper)[0]).toBe("通过");
  expect(verdict("Vaswani", { kind: "missing" })[0]).toBe("不通过");
});
