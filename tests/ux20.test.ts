// UX20 (0.5.29): the new shortcuts beside the old ones, and where a Markdown file's links and images point.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { RenderMarkdown } from "../src/web/Message.js";
import { shortcutFor } from "../src/web/shortcuts.js";

test("shortcuts: the columns by number, conversations, tabs, messages, files and the nebula; two keys held at most", () => {
  const press = (held: string, key: string, code = "") => shortcutFor({ key, code, metaKey: held.includes("⌘"), ctrlKey: held.includes("⌃"), shiftKey: held.includes("⇧"), altKey: held.includes("⌥") });
  expect(["1", "2", "3", "4"].map((key) => press("⌘", key))).toEqual(["sidebarColumn", "mainColumn", "codeColumn", "sideColumn"]);
  expect(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].map((key) => press("⌥⌘", key, key))).toEqual(["tabPrevious", "tabNext", "previous", "next"]);
  // ⌥ changes the letter: ∑ on an American keyboard. Closing a tab moved to ⌘W (UX23).
  expect([press("⌘", "w", "KeyW"), press("⌥⌘", "∑", "KeyW")]).toEqual(["tabClose", undefined]);
  expect(["ArrowUp", "ArrowDown", "l", "o", "r", "u", "/"].map((key) => press("⌘", key))).toEqual(["messageUp", "messageDown", "input", "files", "run", "attach", "help"]);
  expect([press("⌘⇧", "V", "KeyV"), press("⌘⇧", "B", "KeyB"), press("⌘", "b", "KeyB")]).toEqual(["source", "nebula", "sidebar"]);
  for (const held of ["⌃⌥⌘", "⌃⌘", "⌥⇧⌘"]) for (const key of ["n", "b", "1", "ArrowUp"]) expect(press(held, key, key)).toBeUndefined();
  // Typing, and moving within a text, stay what they are.
  for (const [held, key] of [["", "l"], ["⇧", "L"], ["⌥", "ArrowLeft"], ["⌘", "ArrowLeft"], ["⌘", "c"], ["⌘", "v"], ["⌘", "z"], ["⌘⇧", "ArrowUp"], ["⌃", "r"], ["", "1"], ["⌃", "1"]]) expect(press(held, key, key)).toBeUndefined();
});

test("a Markdown file's links and images start in its own folder", () => {
  const html = (folder: string) => renderToStaticMarkup(createElement(RenderMarkdown, { sessionId: "s", cwd: "/work/book", folder, open: () => {}, text: "![图](plots/a.png) ![图](../b.png) [代码](../levels.py) [外面](../../../etc/passwd)" }));
  const inside = html("notes/");
  expect(inside).toContain("path=notes%2Fplots%2Fa.png");
  expect(inside).toContain("path=b.png");
  expect(inside).toContain('title="levels.py"');
  expect(inside).not.toContain("passwd");
  expect(html("")).toContain("path=plots%2Fa.png");
});
