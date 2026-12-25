// UX23 (0.6.2): the keys for closing, the file list and the earlier asides; how large a picture or a PDF is at first.
import { expect, test } from "vitest";
import { fitting, type Size } from "../src/web/Pages.js";
import { shortcutFor } from "../src/web/shortcuts.js";

test("⌘W closes a tab, ⌘O shows and hides the file list, ⌘Y opens the earlier asides; closing the window is left to the app", () => {
  const press = (held: string, key: string, code = "") => shortcutFor({ key, code, metaKey: held.includes("⌘"), ctrlKey: held.includes("⌃"), shiftKey: held.includes("⇧"), altKey: held.includes("⌥") });
  expect(["w", "o", "y"].map((key) => press("⌘", key))).toEqual(["tabClose", "files", "sideHistory"]);
  expect([press("⌘⇧", "W", "KeyW"), press("⌥⌘", "∑", "KeyW"), press("⌃", "w", "KeyW"), press("⌃", "y", "KeyY")]).toEqual([undefined, undefined, undefined, undefined]);
});

test("a single page is seen whole and never enlarged beyond its limit; a long one is read from its top", () => {
  const at = (size: Size, most: number, wide = 640, high = 840) => fitting([size], most, wide, high);
  expect(at([300, 200], 1)).toEqual({ scale: 1, long: false });            // a small picture stays as it is
  expect(at([300, 200], 3).scale).toBe(2);                                 // a small figure fills the width
  expect(at([60, 40], 3).scale).toBe(3);                                   // but is not blown up
  expect(at([6000, 4000], 1).scale).toBeCloseTo(0.1);                      // a large one is made to fit, however large
  expect(at([120, 900], 3)).toEqual({ scale: 800 / 900, long: false });    // a narrow figure: all of it
  expect(at([800, 12000], 3)).toEqual({ scale: 0.75, long: true });        // a web page printed on one sheet
  expect(at([800, 12000], 3, 2000)).toEqual({ scale: 1.5, long: true });
});

test("a document fits the width by its usual page; in a wide column it stays readable, slides fill it", () => {
  const paper: Size[] = [[595, 842], [1190, 842], [595, 842]], slides: Size[] = [[363, 204], [363, 204]];
  expect(fitting(paper, 3, 619, 900).scale).toBe(1);
  expect(fitting(paper, 3, 1800, 900).scale).toBe(1.5);
  expect(fitting(slides, 3, 1113, 900).scale).toBe(3);
});
