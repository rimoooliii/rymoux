import { afterEach, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { english } from "../src/i18n/english.js";
import { fromServer } from "../src/i18n/fromServer.js";
import { inLanguage, say, setLanguage, setWording } from "../src/i18n/index.js";
import { macPage, windowsPage } from "../src/system/page.js";
import { shortcutFor } from "../src/web/shortcuts.js";

afterEach(() => { setWording((text) => text); setLanguage("zh"); });
const macOnly = /访达|废纸篓|钥匙串|macOS|\bMac\b|Finder|\bTrash\b|[Kk]eychain|[⌘⌃⌥⇧↩]/;

test("every text of the interface is in Windows' words on Windows, and as it was on the Mac", () => {
  const texts = [...Object.entries(english), ...Object.entries(fromServer)].flatMap(([chinese, own]) => [chinese.replace(/@@.*$/s, ""), ...typeof own === "string" ? [own] : own]);
  for (const text of texts) {
    expect(macPage.words(text)).toBe(text);
    expect(windowsPage.words(text), text).not.toMatch(macOnly);
  }
});

test("texts and shortcuts as they are shown", () => {
  setWording(windowsPage.words);
  expect(say("在访达中显示 {path}", { path: "访达/a.md" })).toBe("在资源管理器中显示 访达/a.md");
  expect(say("上一个（⇧↩ 或 ⌘⇧G）")).toBe("上一个（Shift+Enter 或 Ctrl+Shift+G）");
  expect(say("下一个（↩ 或 ⌘G）")).toBe("下一个（Enter 或 Ctrl+G）");
  expect(say("新会话（⌘N）")).toBe("新会话（Ctrl+N）");
  expect(windowsPage.words("收起终端（⌃`）")).toBe("收起终端（Ctrl+`）");
  expect(inLanguage("请在 Mac 版 Rymoux 中使用废纸篓")).toBe("请在 Windows 版 Rymoux 中使用回收站");
  setLanguage("en");
  expect(say("移到废纸篓")).toBe("Move to Recycle Bin");
  expect(say("在访达中显示")).toBe("Show in File Explorer");
  expect(inLanguage("请在 Mac 版 Rymoux 中使用废纸篓")).toBe("The Recycle Bin is available in Rymoux for Windows");
});

const press = (keys: string, code = "") => { const parts = keys.split("+"), key = parts.at(-1)!; return { key, code, metaKey: parts.includes("Meta"), ctrlKey: parts.includes("Ctrl"), shiftKey: parts.includes("Shift"), altKey: parts.includes("Alt") }; };
test("⌘ on the Mac is Ctrl on Windows, with the same functions", () => {
  for (const [key, code, wanted] of [["j", "", "code"], ["b", "", "sidebar"], [".", "", "side"], [";", "", "sideChat"], ["k", "", "search"], ["Shift+D", "", "changes"], ["Shift+A", "", "side"], ["Shift+J", "", "main"], ["Shift+}", "BracketRight", "next"], ["Shift+{", "BracketLeft", "previous"]]) {
    expect(shortcutFor(press("Meta+" + key, code), macPage), "⌘" + key).toBe(wanted);
    expect(shortcutFor(press("Ctrl+" + key, code), windowsPage), "Ctrl+" + key).toBe(key === "." ? undefined : wanted);
  }
  for (const system of [macPage, windowsPage]) {
    expect(shortcutFor(press("Ctrl+Tab"), system)).toBe("next");
    expect(shortcutFor(press("Ctrl+Shift+Tab"), system)).toBe("previous");
    expect(shortcutFor(press("Ctrl+`", "Backquote"), system)).toBe("terminal");
  }
  expect(shortcutFor(press("Ctrl+j"), macPage)).toBeUndefined();
  expect(shortcutFor(press("Meta+j"), windowsPage)).toBeUndefined();
  expect(shortcutFor(press("Ctrl+Alt+j"), windowsPage)).toBeUndefined();
});
test("the terminal: Ctrl+C copies a selection and otherwise interrupts, Ctrl+V pastes; on the Mac both are the shell's", () => {
  expect([windowsPage.terminalLeaves(press("Ctrl+c"), true), windowsPage.terminalLeaves(press("Ctrl+c"), false), windowsPage.terminalLeaves(press("Ctrl+v"), false), windowsPage.terminalLeaves(press("Ctrl+d"), true)]).toEqual([true, false, true, false]);
  expect(macPage.terminalLeaves(press("Ctrl+c"), true)).toBe(false);
});
test("the page's Windows look comes with the desktop app only", () => {
  const rules = readFileSync("src/system/page.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/@font-face \{[^}]*\}/g, "").match(/[^{}]+(?=\{)/g)!;
  for (const rule of rules) expect(rule).toMatch(/data-desktop="(?:macos|windows)"/);
});

test("native nebula resolution and a dedicated three-key shortcut on Windows", () => {
  for (const dpr of [1, 1.5, 2, 2.5, 3]) expect(windowsPage.nebulaScale(dpr)).toBe(dpr);
  expect(macPage.nebulaScale(2)).toBe(1.5);
  expect(windowsPage.skyShortcut(press("Ctrl+Shift+B"))).toBe(true);
  expect(macPage.skyShortcut(press("Ctrl+Shift+B"))).toBe(false);
  for (const keys of ["Ctrl+b", "Shift+B", "Ctrl+Alt+Shift+B", "Ctrl+Alt+Shift+F9"]) {
    expect(windowsPage.skyShortcut(press(keys))).toBe(false);
  }
});
