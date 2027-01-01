// FLOAT1 in a real page: the small window of dictation in other programs, with a stand-in for the Mac app and for the
// field that is written in, and the switch in the settings. Run after npm run build with node --import tsx
// tests/float1-webkit.ts. The content is made up.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { Store } from "../src/server/store.js";

const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await mkdtemp(join(tmpdir(), "rymoux-float1-"));
await mkdir("tasks/evidence", { recursive: true });
const store = new Store(join(root, "data"));
await store.init();
let slowly: Promise<void> | undefined;
const words: (string | { text: string; said: string } | Error)[] = [], better: string[] = [], rules: (string | undefined)[] = [], edits: string[][] = [];
const { app, runner } = await createApp({ store, port, token: "t", factory: () => { throw new Error("no agent needed"); }, dictation: { async open() {}, close() {},
  async write() { const next = words.shift(); if (next instanceof Error) throw next; assert.ok(next !== undefined, "a recording nobody made"); return typeof next === "string" ? { text: next } : next; },
  async polish(said, by) { rules.push(by); await slowly; return better.shift() ?? said; },
  async edit(selection, request) { edits.push([selection, request]); return better.shift() ?? null; } } });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
type World = { voice(loud: number): void; listening: number; field: string; there: string; marked: string; place: object; board: string; fixed: boolean; away: boolean; asked: string[]; size: number[]; hidden: boolean; pointer: number[] | null; later: number; state: { on: boolean; allowed: boolean } };
try {
  const context = await browser.newContext({ viewport: { width: 520, height: 130 }, deviceScaleFactor: 2 });
  await context.addInitScript("globalThis.__name = (value) => value");
  await context.addInitScript(() => {
    const world = window as unknown as World & { webkit: unknown }, tracks: MediaStreamTrack[] = [];
    let loud: GainNode | undefined;
    const now = performance.now.bind(performance);
    Object.assign(world, { field: "", there: "", marked: "", place: {}, board: "", fixed: false, away: false, asked: [], size: [], hidden: true, pointer: null, later: 0, state: { on: false, allowed: false } });
    performance.now = () => now() + world.later;
    Object.defineProperty(world, "listening", { get: () => tracks.filter(({ readyState }) => readyState === "live").length });
    world.voice = (value) => { if (loud) loud.gain.value = value; };
    Object.defineProperty(navigator, "mediaDevices", { value: { async getUserMedia() {
      const context = new AudioContext(), tone = new OscillatorNode(context, { frequency: 220 }), out = context.createMediaStreamDestination();
      loud = new GainNode(context, { gain: 0.0005 }); tone.connect(loud).connect(out); tone.start(); tracks.push(...out.stream.getTracks());
      return out.stream;
    } } });
    world.webkit = { messageHandlers: {
      dictationElsewhere: { async postMessage(on: "status" | boolean) { if (on !== "status") world.state = { ...world.state, on }; return world.state; } },
      float: { async postMessage(message: { do: string; text: string; for: string; width: number; height: number }) {
        world.asked.push(message.do);
        // As the Mac app does it (OtherField.swift): it knows itself what of this recording stands there.
        if (message.do === "look") return world.place;
        if (message.do === "begin") world.there = world.marked;
        if (message.do === "insert") { if (world.away) return false; world.field += message.text; world.there += message.text; return true; }
        if (message.do === "exchange") {
          const at = world.there ? world.field.lastIndexOf(world.there) : world.field.length;
          if (world.fixed || at < 0) return false;
          world.field = world.field.slice(0, at) + message.text + world.field.slice(at + world.there.length); world.there = message.text;
          return true;
        }
        if (message.do === "copy") { world.board = message.text; return true; }
        if (message.do === "size") world.size = [message.width, message.height];
        if (message.do === "pointer") return world.pointer;
        if (message.do === "hide") world.hidden = true;
        return null;
      } } } };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => { if (!/ResizeObserver loop completed/.test(String(error))) throw error; });
  const see = <Name extends keyof World>(name: Name) => page.evaluate((key) => (window as unknown as World)[key as "field"], name) as unknown as Promise<World[Name]>;
  const put = (values: Partial<World>) => page.evaluate((given) => { Object.assign(window, given); }, values);
  const until = async (what: string, name: keyof World, value: unknown) => { for (let i = 0; i < 100; i++) { if (JSON.stringify(await see(name)) === JSON.stringify(value)) return; await page.waitForTimeout(50); } assert.deepEqual(await see(name), value, what); };
  const key = async (now: { selection?: string | null; writable?: boolean; secret?: boolean } = { selection: null, writable: true }) => { await put({ hidden: false, marked: now.selection ?? "", place: now }); await page.evaluate((detail) => { window.dispatchEvent(new CustomEvent("rymoux:float", { detail })); }, { do: "key" }); };
  const float = page.locator(".float"), bars = float.locator(".voice-bars"), button = (name: string) => float.locator("button", { hasText: name });
  const voice = (value: number) => page.evaluate((loud) => (window as unknown as World).voice(loud), value);
  const speak = async () => { await voice(0.2); await page.waitForTimeout(650); await voice(0.0005); await page.waitForTimeout(950); };
  const shot = async (name: string) => { await page.waitForTimeout(200); await page.screenshot({ path: `tasks/evidence/FLOAT1-${name}.png`, omitBackground: true }); };

  await page.goto(`http://127.0.0.1:${port}/?token=t`, { waitUntil: "networkidle" }).catch(() => undefined); await page.locator(".sidebar").waitFor(); await page.waitForTimeout(500);
  await page.goto(`http://127.0.0.1:${port}/float`);
  await float.waitFor({ state: "attached" });

  // Straight into the field, at each pause, and nothing of it in the small window.
  await put({ field: "各位：" }); await key(); await bars.waitFor(); await voice(0.2); await page.waitForTimeout(250); await shot("listening");
  words.push("嗯明天三点开会。", "不对四点开会。"); better.push("明天四点开会。");
  await speak(); await until("the first piece", "field", "各位：嗯明天三点开会。");
  assert.equal(await float.locator(".float-text").count(), 0);
  await speak(); await until("the second", "field", "各位：嗯明天三点开会。不对四点开会。");
  await key();
  await until("polished in its place", "field", "各位：明天四点开会。");
  assert.equal(await see("listening"), 0);
  await button("还原").waitFor(); await shot("done");
  await page.evaluate(() => { document.documentElement.dataset.appearance = "dark"; }); await shot("done-dark"); await page.evaluate(() => { delete document.documentElement.dataset.appearance; });
  await button("还原").click(); await until("taken back", "field", "各位：嗯明天三点开会。不对四点开会。");
  await button("取消还原").click(); await until("and again", "field", "各位：明天四点开会。");
  const copies = float.locator('[aria-label="复制"]');
  await copies.click(); await until("copied", "board", "明天四点开会。");
  // Worded another way: the same words, and the choice stays for the next time.
  better.push("会议时间：明天 16:00。");
  const choose = float.locator('[aria-haspopup="menu"]'), menu = page.locator(".float-menu");
  assert.equal(await choose.innerText(), "轻度整理");
  const low = (await see("size"))[1]; await choose.click(); await menu.waitFor(); await shot("menu");
  assert.deepEqual(await menu.locator("button").evaluateAll((all) => all.map((row) => [row.textContent, row.getAttribute("aria-checked")])), [["轻度整理", "true"], ["专业提示词", "false"], ["分条列清楚", "false"], ["英文提示词", "false"]]);
  await page.waitForTimeout(100); assert.ok((await see("size"))[1] > low + 80, "the window grows for it");
  await menu.locator("button", { hasText: "专业提示词" }).click(); await until("reworded", "field", "各位：会议时间：明天 16:00。");
  assert.deepEqual([await menu.count(), await choose.innerText()], [0, "专业提示词"]);
  assert.match(rules.at(-1)!, /专业名词/);
  // It goes by itself, but not from under a pointer that moves over it. That has clicked here and is never said to have
  // left, as in the Mac app in the background: where it is now has to be asked.
  await put({ pointer: [60, 28] }); await page.waitForTimeout(5000); await put({ pointer: [64, 30] }); await page.waitForTimeout(3600); assert.equal(await see("hidden"), false, "time to reach for it");
  await put({ pointer: null }); await page.waitForTimeout(8300); assert.equal(await see("hidden"), true);
  // One that merely rests where it comes up does not keep it. A click elsewhere ends it at once, but not what is being said.
  const outside = () => page.evaluate(() => { window.dispatchEvent(new CustomEvent("rymoux:float", { detail: { do: "outside" } })); });
  words.push("先到这里。"); better.push("先到这里。"); await put({ field: "", pointer: [60, 28] }); await key(); await bars.waitFor(); await outside(); await speak();
  await outside(); await until("still listening", "field", "先到这里。"); assert.deepEqual([await see("listening"), await see("hidden")], [1, false]);
  // Nothing to take back: a little shorter.
  await key(); await copies.waitFor(); await page.waitForTimeout(6300); assert.equal(await see("hidden"), true); await put({ pointer: null });
  words.push("好的。"); better.push("好的。"); await put({ field: "" }); await key(); await bars.waitFor(); await speak(); await key(); await copies.waitFor(); await choose.click(); await menu.waitFor();
  await outside(); await until("gone at once", "hidden", true); assert.deepEqual([await see("field"), await menu.count(), await float.locator("button").count()], ["好的。", 0, 0]);

  // One sentence is worded as chosen too. Edited since, it is the user's: the other version is only copied.
  words.push("再带上进度表。"); better.push("请携带进度表。");
  await put({ field: "" }); await key(); await bars.waitFor(); await speak(); await key(); await until("one sentence", "field", "请携带进度表。");
  await put({ field: "请携带最新的进度表。" }); await button("还原").click();
  await float.locator(".float-text", { hasText: "已经改过" }).waitFor();
  assert.deepEqual([await see("field"), await see("board")], ["请携带最新的进度表。", "再带上进度表。"]);
  await float.evaluate(() => localStorage.setItem("rymoux.floatPolish", "")); await page.evaluate(() => { window.dispatchEvent(new Event("rymoux:specs")); });
  // A single sentence, tidied as it was written down: the words as they were spoken can be had back.
  words.push({ text: "四点开会。", said: "嗯三点，不对，四点开会。" }); await put({ field: "" }); await key(); await bars.waitFor(); await speak(); await key(); await until("tidied", "field", "四点开会。");
  await button("还原").click(); await until("as it was spoken", "field", "嗯三点，不对，四点开会。"); await button("取消还原").click(); await until("tidied again", "field", "四点开会。"); await outside(); await until("gone", "hidden", true);

  // Marked text: what is said is the request, shown here and not written there.
  words.push("客气一点。"); better.push("还有两处要调整，麻烦看一下。");
  await put({ field: "你们再改改吧。" }); await key({ selection: "你们再改改吧。", writable: true }); await float.locator("b", { hasText: "修改选中" }).waitFor();
  await speak(); await float.locator(".float-text", { hasText: "客气一点。" }).waitFor(); await shot("request");
  assert.equal(await see("field"), "你们再改改吧。");
  await key(); await until("changed", "field", "还有两处要调整，麻烦看一下。");
  assert.deepEqual(edits, [["你们再改改吧。", "客气一点。"]]);
  await button("还原").click(); await until("as it was", "field", "你们再改改吧。");
  // To be deleted: gone, and back on request.
  words.push("把这段删掉。"); better.push(""); await put({ field: "前面。你们再改改吧。" }); await key({ selection: "你们再改改吧。", writable: true }); await bars.waitFor(); await speak(); await key();
  await until("deleted", "field", "前面。"); await float.locator(".float-text", { hasText: "已删除" }).waitFor(); await shot("deleted");
  assert.equal(await copies.count(), 0);
  await button("还原").click(); await until("back again", "field", "前面。你们再改改吧。");
  await put({ field: "你们再改改吧。" });
  words.push("今天几号？"); await key({ selection: "你们再改改吧。", writable: true }); await bars.waitFor(); await speak(); await key();
  await float.locator(".float-text", { hasText: "不是修改要求" }).waitFor(); assert.equal(await see("field"), "你们再改改吧。");

  // A program that does not let it be exchanged keeps what it has; nowhere to write, and another program in front: the clipboard.
  words.push("第一句。", "第二句。"); better.push("两句。");
  await put({ field: "", fixed: true }); await key(); await bars.waitFor(); await speak(); await speak(); await key();
  await float.locator(".float-text", { hasText: "这里换不了，润色后的版本已复制" }).waitFor(); await shot("copied");
  assert.deepEqual([await see("field"), await see("board")], ["第一句。第二句。", "两句。"]);
  await put({ fixed: false, field: "" }); words.push("记一下这句。"); await key({ selection: null, writable: false }); await bars.waitFor(); await speak(); await key();
  await until("copied for lack of a field", "board", "记一下这句。"); assert.equal(await see("field"), "");
  await float.locator(".float-text", { hasText: "记一下这句。" }).waitFor();
  words.push("前半句，", "后半句。"); await key(); await bars.waitFor(); await speak(); await until("the first half", "field", "前半句，"); await put({ away: true }); await speak(); await key();
  await until("all of it", "board", "前半句，后半句。"); assert.equal(await see("field"), "前半句，"); await put({ away: false });

  // The next recording need not wait until the one before is polished: that still happens, in its place.
  let polish = () => {}; slowly = new Promise((resolve) => { polish = resolve; });
  words.push("甲。", "乙。", "丙。"); better.push("甲和乙。");
  await put({ field: "" }); await key(); await bars.waitFor(); await speak(); await speak(); await key(); await float.locator(".spark").waitFor();
  await key(); await bars.waitFor(); await speak(); await page.waitForTimeout(200);
  assert.equal(await see("field"), "甲。乙。"); polish(); slowly = undefined;
  await until("polished, then the next", "field", "甲和乙。丙。"); await key(); await button("轻度整理").waitFor();
  await page.waitForTimeout(200);

  // Called off, lost connection, password fields, and nobody speaking.
  await key(); await bars.waitFor(); await voice(0.2); await page.waitForTimeout(300);
  await page.evaluate(() => { window.dispatchEvent(new CustomEvent("rymoux:float", { detail: { do: "cancel" } })); });
  await until("gone", "hidden", true); assert.equal(await see("listening"), 0); await page.waitForTimeout(300); assert.equal(words.length, 0);
  await put({ field: "" }); words.push(new Error("Connection failed"), "还在。"); await key(); await bars.waitFor(); await speak(); await key();
  await button("重试").click(); await until("tried again", "field", "还在。");
  // The microphone opens before it is known that this is one: closed again, also if it only opened after the remark.
  await key({ secret: true }); await float.locator(".float-text", { hasText: "密码框" }).waitFor(); await page.waitForTimeout(300); await until("closed again", "listening", 0);
  await key(); await bars.waitFor(); await put({ later: 31_000 }); await until("off by itself", "hidden", true); assert.equal(await see("listening"), 0);
  const [width, height] = await see("size"); assert.ok(width < 440 && height < 56, "small: " + [width, height]);

  // The switch, off until it is wanted, and what is still missing.
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.goto(`http://127.0.0.1:${port}/`); await page.keyboard.press("Meta+,").catch(() => undefined);
  await page.evaluate(() => { window.dispatchEvent(new Event("rymoux:settings")); });
  const row = page.locator(".settings-panel .checkbox", { hasText: "在其他软件里语音输入" }), on = row.locator("input");
  await page.locator(".settings-panel").waitFor();
  await row.waitFor(); assert.equal(await on.isChecked(), false);
  await on.click(); await row.locator(".dictation-missing").waitFor(); await page.screenshot({ path: "tasks/evidence/FLOAT1-settings.png" });
  await put({ state: { on: true, allowed: true } }); await row.locator(".dictation-missing").waitFor({ state: "detached" });
  assert.deepEqual(await page.locator(".dictation-polish option").allTextContents(), ["轻度整理", "专业提示词", "分条列清楚", "英文提示词"]);
  await page.locator(".dictation-polish select").selectOption({ label: "英文提示词" });
  assert.equal(await page.evaluate(() => [localStorage.getItem("rymoux.floatPolish"), localStorage.getItem("rymoux.polish")].join()), "polish-english,");
  console.log("FLOAT1 WebKit: ok");
} finally {
  await browser.close();
  runner.close(); server.close();
  await rm(root, { recursive: true, force: true });
}
