// The promotion (promo/): what its pages say about the app is what the app has, both languages are there, and the pages,
// the storyboard and the shooting list speak of the same pictures.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { english } from "../src/i18n/english.js";
import { fromServer } from "../src/i18n/fromServer.js";

const read = (path: string) => readFileSync(path, "utf8");
const [index, guide, film, storyboard, shooting, inputs] = ["index.html", "guide.html", "work/film.js", "work/storyboard.md", "work/shooting.md", "work/inputs.md"].map((name) => read("promo/" + name));
type Pair = [string, string];
const shots = new Function(read("promo/assets/shots.js") + "; return shots")() as Record<string, { ground: "dark" | "light"; clip?: boolean; shows: Pair; caption: Pair }>;
const scenes = new Function(film.slice(film.indexOf("const scenes"), film.indexOf("const length")) + "; return scenes")() as { from: number; to: number; shot?: string; then?: string; keys?: string[]; says?: Pair; about: Pair }[];
const han = /[\u3400-\u9fff]/;
const words = { ...fromServer, ...english } as Record<string, string | readonly string[]>;

test("the guide lists the app's shortcuts, all of them, under their names in both languages", () => {
  const panel = read("src/web/Commands.tsx"), groups = panel.slice(panel.indexOf("const groups"), panel.indexOf("/** Found by its Chinese"));
  const app = [...groups.matchAll(/\["\w+", "([^"]+)", "([^"]+)"\]/g)].map(([, name, keys]) => [name, words[name], keys]);
  const table = new Function(guide.slice(guide.indexOf("const keyTable"), guide.indexOf("</script>", guide.indexOf("const keyTable"))) + "; return keyTable")() as [Pair, [string, string, string][]][];
  expect(table.flatMap(([, rows]) => rows).sort()).toEqual(app.sort());
  expect(app.length).toBeGreaterThan(25);
  for (const [[title, translated]] of table) expect(translated).toBe(words[title]);
  // The keyboard on the promotion page presses chords that the app has.
  const home = read("promo/assets/home.js"), chords = [...home.slice(home.indexOf("const chords")).split("\n")[0].matchAll(/\["(⌘[^"]+)"/g)].map(([, keys]) => keys);
  expect(chords).toHaveLength(6);
  for (const keys of chords) expect([...app.map(([, , own]) => own), "⌘/"]).toContain(keys);
});

test("what the guide tells the reader to look for is on the screen under that name", () => {
  for (const name of ["重新检测", "固定", "总是允许", "允许 24 小时", "问侧栏", "核对", "撤回", "收藏@@动作"]) {
    expect(guide, name).toContain("“" + name.replace(/@@.*/, "") + "”");
    expect(guide, name).toContain("“" + words[name] + "”");
  }
  for (const tab of ["运行时@@分栏", "回复", "下派"]) {
    expect(guide).toContain("设置 → " + tab.replace(/@@.*/, ""));
    expect(guide, tab).toContain("Settings → " + words[tab]);
  }
});

test("the pages, the film and the shooting list have the same pictures", () => {
  const used = [...(index + guide).matchAll(/data-shot="([^"]+)"/g)].flatMap(([, ids]) => ids.split(" "));
  const filmed = scenes.flatMap(({ shot, then }) => [shot, then]).filter((id) => id !== undefined);
  expect([...new Set([...used, ...filmed])].sort()).toEqual(Object.keys(shots).sort());
  const rows = [...shooting.matchAll(/^\| ([a-z-]+) \|(?: (图、片|图) \|)? (深|浅) \|/gm)].map(([, id, kind, ground]) => [id, kind === "图、片", ground === "深" ? "dark" : "light"]);
  expect(rows.sort()).toEqual(Object.entries(shots).map(([id, { clip, ground }]) => [id, Boolean(clip), ground]).sort());
  for (const id of filmed) expect(shots[id].clip, id).toBe(true);
});

test("everything is said in both languages", () => {
  for (const { shows, caption } of Object.values(shots)) for (const [zh, en] of [shows, caption]) { expect(zh).toMatch(han); expect(en).not.toMatch(han); }
  for (const { about, says } of scenes) for (const [zh, en] of [about, says ?? about]) { expect(zh).toMatch(han); expect(en).not.toMatch(han); }
  for (const page of [index, guide]) {
    const body = page.slice(page.indexOf("<main"), page.indexOf("</main>"));
    expect(body.match(/class="zh"/g)!.length).toBe(body.match(/class="en"/g)!.length);
    // Without its Chinese halves nothing Chinese is left, but for the name of the language.
    const rest = body.replace(/<p class="zh".*?<\/p>/g, "").replace(/<span class="zh">.*?<\/span>(?=<span class="en")/g, "").replace(/<b class="zh">.*?<\/b>/g, "").replace("and 中文.", "").replace(/<!--.*?-->/gs, "");
    expect(rest.match(/[\u3400-\u9fff]+/g)).toBeNull();
  }
});

test("the film follows the storyboard", () => {
  scenes.forEach(({ from }, at) => expect(from).toBe(at ? scenes[at - 1].to : 0));
  const rows = storyboard.split("\n").filter((line) => /^\| \d+ \|/.test(line)).map((line) => line.split("|").map((cell) => cell.trim()));
  expect(rows.map(([, number, time]) => [Number(number), time])).toEqual(scenes.map(({ from, to }, at) => [at + 1, `${from}–${to}`]));
  scenes.forEach(({ says, keys, shot, then }, at) => {
    const [, , , , , caption, pressed, pictures] = rows[at];
    expect(caption).toBe(says?.[0] ?? "—");
    if (says) expect(storyboard).toContain(`镜 ${at + 1}　${says[1]}`);
    expect(pressed).toBe(keys?.join("　") ?? "—");
    if (shot) expect(pictures).toBe([shot, then].filter(Boolean).join("、"));
  });
});

test("the questions on the page are the ones that are asked", () => {
  const shown = [...index.matchAll(/<p class="(?:zh|en)" lang="[^"]+">(.*?)<\/p>/g)].map(([, text]) => text);
  const asked = [...inputs.matchAll(/^> (.+)$/gm)].map(([, text]) => text);
  expect(shown).toHaveLength(6);
  expect(shown).toEqual(asked);
});

test("the mark in grains is the mark", () => {
  const outlines = (text: string) => [...text.matchAll(/"(M-?\d[^"]+Z)"/g)].map(([, path]) => path);
  expect(outlines(read("promo/assets/grains.js"))).toEqual(outlines(read("promo/assets/mark.svg")));
  expect(outlines(read("promo/assets/mark.svg"))).toHaveLength(4);
});
