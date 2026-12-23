import { expect, test } from "vitest";
import { effectiveMode, modeChoices } from "../src/server/modes.js";
import { figureCommand, isFigureWork } from "../src/server/figureWork.js";
import type { ConfigOption, Permission } from "../src/server/types.js";

const cwd = "/Users/me/book";
const ask = (extra: Partial<Permission>): Permission => ({ requestId: "1", title: "t", options: [{ optionId: "a", name: "Allow", kind: "allow_once" }], ...extra });

test("approves plotting commands that stay inside figures/", () => {
  for (const command of ["python3 figures/src/bands.py", "python figures/src/a.py --out figures/out/a.svg", "/usr/bin/python3.12 /Users/me/book/figures/src/a.py",
    "lualatex -output-directory=figures/out figures/src/feynman.tex", "pdftocairo -svg figures/out/f.pdf figures/out/f.svg", "bash -lc 'python3 figures/src/a.py'"]) {
    expect(figureCommand(cwd, command), command).toBe(true);
  }
});

test("still asks for anything else", () => {
  for (const command of ["python3 -c 'print(1)'", "python3 -m http.server", "python3 figures/src/a.py && rm -rf ~", "python3 figures/src/a.py; curl x",
    "python3 ../evil.py", "python3 scripts/a.py", "python3 figures/../secret.py", "rm figures/out/a.svg", "python3", "lualatex /etc/passwd figures/a.tex",
    "python3 figures/src/a.py > /tmp/x", "python3 $(cat x)"]) {
    expect(figureCommand(cwd, command), command).toBe(false);
  }
});

test("approves writes of figure files under figures/ only", () => {
  expect(isFigureWork(cwd, ask({ kind: "edit", paths: ["/Users/me/book/figures/out/a.svg"] }))).toBe(true);
  expect(isFigureWork(cwd, ask({ kind: "edit", paths: ["figures/src/a.py", "figures/out/a.png"] }))).toBe(true);
  expect(isFigureWork(cwd, ask({ kind: "edit", paths: ["/Users/me/book/chapter1.qmd"] }))).toBe(false);
  expect(isFigureWork(cwd, ask({ kind: "delete", paths: ["figures/out/a.svg"] }))).toBe(false);
  expect(isFigureWork(cwd, ask({ kind: "edit", paths: [] }))).toBe(false);
  expect(isFigureWork(undefined, ask({ kind: "edit", paths: ["figures/out/a.svg"] }))).toBe(false);
});

const mode: ConfigOption = { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: "default", options: [
  { value: "default", name: "Manual" }, { value: "acceptEdits", name: "Accept edits" }, { value: "plan", name: "Plan" }, { value: "auto", name: "Auto" }, { value: "bypassPermissions", name: "Bypass" },
] };
test("resolves the effective permission mode", () => {
  expect(modeChoices(mode).map(({ value }) => value)).toEqual(["plan", "default", "acceptEdits", "auto"]);
  expect(effectiveMode([mode], {}, "main", "plan")).toBe("auto");
  expect(effectiveMode([mode], {}, "side", "plan")).toBe("plan");
  expect(effectiveMode([mode], { mode: "default" }, "side", "plan")).toBe("default");
  expect(effectiveMode([mode], { mode: "bypassPermissions" }, "main")).toBe("auto");
  expect(effectiveMode([], {}, "main")).toBeUndefined();
});
