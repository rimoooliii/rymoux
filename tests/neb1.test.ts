import { readFileSync, statSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { nextNebula } from "../src/web/Nebula.js";
import { nebulae } from "../src/web/nebulae/list.js";

const folder = "src/web/nebulae/";

it("every nebula has its files, its official source and its credit", () => {
  for (const { id, name, number, constellation, source, credit, licence, sky } of nebulae) {
    for (const file of [".avif", "-depth.jpg", "-stars.avif"]) expect(statSync(folder + id + file).size, id + file).toBeGreaterThan(1000);
    // Around the Cat's Eye the original shows only ten.
    expect(JSON.parse(readFileSync(folder + id + ".json", "utf8")).stars.length, id).toBeGreaterThanOrEqual(10);
    for (const text of [name.zh, name.en, number ?? "-", constellation.zh, constellation.en, credit, licence, sky?.credit ?? "-"]) expect(text, id).toBeTruthy();
    for (const page of [source, sky?.source ?? source]) expect(page).toMatch(/^https:\/\/(esahubble\.org|esawebb\.org|www\.eso\.org\/public)\/images\/[a-z0-9-]+\/$/);
  }
  expect(new Set(nebulae.map(({ id }) => id)).size).toBe(nebulae.length);
});

it("the brightest stars have their own place on the sheet of cut-outs, and what drives a nebula lies in its picture", () => {
  for (const { id, heart, bare, whole } of nebulae) {
    const { stars } = JSON.parse(readFileSync(folder + id + ".json", "utf8")) as { stars: number[][] }, cuts = stars.filter((star) => star.length > 6).map((star) => star[6]);
    // 8 large, 16 middling and 64 small places (scene.ts): each used once, in order.
    expect(cuts, id).toEqual(cuts.map((_, index) => index));
    expect(cuts.length, id).toBeLessThanOrEqual(88);
    for (const [x, y] of stars) expect(x >= 0 && x <= 1 && y >= 0 && y <= 1, id).toBe(true);
    if (heart) expect(heart.every((value) => value > 0.2 && value < 0.8), id).toBe(true);
    if (bare) expect(whole, id).toBe(true);
  }
});

it("every nebula is shown once before any comes back, and then only after most of the others", () => {
  // What was kept before 0.5.31: only the last one.
  const kept = new Map([["rymoux.nebula", nebulae[3].id]]);
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
  const shown = Array.from({ length: 300 }, () => nextNebula().id);
  expect(new Set(shown.slice(0, nebulae.length - 1)).size).toBe(nebulae.length - 1);
  expect(shown.slice(0, nebulae.length - 1)).not.toContain(nebulae[3].id);
  const least = Math.floor(nebulae.length * 3 / 4);
  for (const [index, id] of shown.entries()) expect(shown.slice(Math.max(0, index - least), index), `${id} at ${index}`).not.toContain(id);
  expect(new Set(shown.slice(-nebulae.length * 3)).size).toBe(nebulae.length);
  vi.unstubAllGlobals();
});
