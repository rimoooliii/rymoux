import { readdirSync, readFileSync, statSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { nextNebula } from "../src/web/Nebula.js";
import { nebulae } from "../src/web/nebulae/list.js";

const folder = "src/web/nebulae/";

it("every nebula has its files, its official source and its credit", () => {
  for (const { id, name, number, constellation, source, credit, licence, sky } of nebulae) {
    for (const file of [".jpg", "-depth.jpg", "-stars.jpg"]) expect(statSync(folder + id + file).size, id + file).toBeGreaterThan(1000);
    // Around the Cat's Eye the original shows only ten.
    expect(JSON.parse(readFileSync(folder + id + ".json", "utf8")).stars.length, id).toBeGreaterThanOrEqual(10);
    for (const text of [name.zh, name.en, number, constellation.zh, constellation.en, credit, licence, sky?.credit ?? "-"]) expect(text, id).toBeTruthy();
    for (const page of [source, sky?.source ?? source]) expect(page).toMatch(/^https:\/\/(esahubble\.org|esawebb\.org|www\.eso\.org\/public)\/images\/[a-z0-9-]+\/$/);
  }
  expect(new Set(nebulae.map(({ id }) => id)).size).toBe(nebulae.length);
});

it("the material stays around 10 MB", () => {
  expect(readdirSync(folder).reduce((sum, name) => sum + statSync(folder + name).size, 0)).toBeLessThan(11_000_000);
});

it("a new conversation never shows the nebula of the last one", () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
  const shown = Array.from({ length: 200 }, () => nextNebula().id);
  expect(shown.every((id, index) => id !== shown[index - 1])).toBe(true);
  expect(new Set(shown).size).toBe(nebulae.length);
  vi.unstubAllGlobals();
});
