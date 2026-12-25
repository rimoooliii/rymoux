import { agent, runtimeDefaults } from "../src/server/agents/index.js";
import { commands, commandFor } from "../src/system/commands.js";
import { readFileSync, statSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { windowsPage } from "../src/system/page.js";
import { sky } from "../src/system/sky.js";
import { nextNebula } from "../src/web/Nebula.js";

test("the title uses the last directory on either kind of path", () => {
  expect(windowsPage.folderName("D:\\work tree\\光学实验\\")).toBe("光学实验");
  expect(windowsPage.folderName("D:/work tree/光学实验")).toBe("光学实验");
});

test("the offline gallery has a full set of attributed plates, depth maps and stellar sprites", () => {
  expect(new Set(sky.map(item => item.id)).size).toBe(24);
  for (const { id, credit, name, constellation } of sky) {
    const base = "desktop/windows/sky/" + id;
    expect(readFileSync(base + ".avif").subarray(4,12).toString()).toBe("ftypavif");
    for (const suffix of ["-field.png", "-stars.webp"]) expect(statSync(base + suffix).size).toBeGreaterThan(0);
    const { stars, width, height } = JSON.parse(readFileSync(base + ".json", "utf8"));
    expect(stars.length).toBeGreaterThan(0);
    expect(Math.min(width, height)).toBeGreaterThan(1400);
    for (const text of [credit, name.zh, name.en, constellation.zh, constellation.en]) expect(text).toBeTruthy();
  }
});

test("each round uses all 24 images and switching rounds cannot repeat the last image", () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key), setItem: (key: string, v: string) => values.set(key,v) });
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
  try {
    const seen = Array.from({ length: 48 }, () => nextNebula(windowsPage).id);
    expect(new Set(seen.slice(0,24)).size).toBe(24);
    expect(new Set(seen.slice(24)).size).toBe(24);
    expect(seen[23]).not.toBe(seen[24]);
  } finally { vi.unstubAllGlobals(); }
});

test("all four entries are registered and style guidance is limited to Gemini in Antigravity", () => {
  expect(runtimeDefaults("dsh").map(c => c.label)).toEqual(["Claude Code","Codex","Antigravity","DeepSeek Harness"]);
  expect(agent("google")?.instructions?.("Gemini 3", false, true)).toContain("不讨好");
  expect(agent("google")?.instructions?.("Claude", false, true)).toBeUndefined();
  expect(agent("google")?.instructions?.("Gemini 3", false, false)).toBeUndefined();
  expect(agent("codex")?.connected?.("Not logged in","")).toBe(false);
  expect(agent("claude")?.connected?.('{"loggedIn":true}',"")).toBe(true);
});

test("all keyboard actions resolve to their own action, leaving the IME combination free", () => {
  for (const [id, combo] of commands) {
    const key = combo.split("+").at(-1)!;
    const code = new Map([["←","ArrowLeft"],["→","ArrowRight"],["↑","ArrowUp"],["↓","ArrowDown"]]).get(key) ?? "";
    expect(commandFor({ code, key, ctrlKey: true, altKey: combo.includes("Alt+"), shiftKey: combo.includes("Shift+"), metaKey:false })).toBe(id);
  }
  expect(commandFor({code:"Period", key:".", ctrlKey:true, altKey:false, shiftKey:false, metaKey:false})).toBeUndefined();
});
