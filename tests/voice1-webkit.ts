// VOICE1 in a real page: what is said arrives in the composer at each pause, beside what is being typed there; a lost
// connection, another conversation and a restart lose nothing of it. The microphone is a tone that the test turns up and
// down. Run after npm run build with node --import tsx tests/voice1-webkit.ts. The content is made up.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import type { Runtime } from "../src/server/types.js";

const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await mkdtemp(join(tmpdir(), "rymoux-voice1-")), evidence = "tasks/evidence";
await mkdir(evidence, { recursive: true });
const store = new Store(join(root, "data"));
await store.init();
const say = async (id: string, question: string, answer: string, runtimeId: string) => { await store.append(id, record("user", question)); await store.append(id, record("assistant", answer, { runtimeId, status: "complete" })); };
const weather = await store.create({ title: "天气小程序" }, "codex"), other = await store.create({ title: "读书笔记" }, "claude");
await say(weather.id, "先搭个框架", "框架好了：首页、搜索和设置三个页面。", "codex");
const aside = await store.create({ title: "图标", parentId: weather.id }, "codex");
await say(aside.id, "图标用什么格式", "用 SVG，放大不糊。", "codex");
await say(other.id, "整理第一章", "第一章讲了三件事。", "claude");

/** What the recordings say, in order; an Error is a lost connection. `hold`: the answer waits for it. */
const words: (string | { text: string; said: string } | Error)[] = [], lengths: number[] = [], sent: string[] = [];
/** What was read over as a whole, and what came of it: itself unless said otherwise. */
const edits: string[][] = [], changed: string[] = [], whole: string[] = [], better: string[] = [], rules: (string | undefined)[] = [];
let reading: Promise<void> | undefined;
let hold: Promise<void> | undefined, opened = 0;
const { app, runner } = await createApp({ store, port, token: "t",
  factory: (config, emit): Runtime => ({ alive: true, async start() { return config.id; }, async restore() { return true; }, async cancel() {}, kill() {}, respond() {},
    async prompt(_id, input) { sent.push(input.text); emit({ type: "text", text: "收到。" }); return "end_turn"; } }),
  dictation: { async open() { opened++; }, close() {}, async polish(said, by) { whole.push(said); rules.push(by); await reading; return better.shift() ?? said; }, async edit(selection, request) { edits.push([selection, request]); return changed.shift() ?? null; }, async write(recording) {
    await hold;
    const next = words.shift();
    if (next instanceof Error) throw next;
    if (next === "") return { text: next };
    lengths.push((recording.length - 44) / 48000);
    assert.ok(next, "a recording nobody made");
    return typeof next === "string" ? { text: next } : next;
  } } });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const browser = await webkit.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => { if (!/ResizeObserver loop completed/.test(String(error))) throw error; });
  await page.addInitScript("globalThis.__name = (value) => value");
  await page.addInitScript(() => {
    const world = window as unknown as { voice(loud: number): void; refuse?: boolean; readonly listening: number; slow?: number; later: number };
    // Time can be moved on.
    const now = performance.now.bind(performance);
    world.later = 0;
    performance.now = () => now() + world.later;
    // The tracks themselves say whether the microphone is on.
    const tracks: MediaStreamTrack[] = [];
    Object.defineProperty(world, "listening", { get: () => tracks.filter(({ readyState }) => readyState === "live").length });
    let loud: GainNode | undefined;
    world.voice = (value) => { if (loud) loud.gain.value = value; };
    const getUserMedia = async () => {
      if (world.slow) await new Promise((resolve) => { setTimeout(resolve, world.slow); });
      if (world.refuse) throw new DOMException("denied", "NotAllowedError");
      const context = new AudioContext(), tone = new OscillatorNode(context, { frequency: 220 }), out = context.createMediaStreamDestination();
      loud = new GainNode(context, { gain: 0.0005 });
      tone.connect(loud).connect(out); tone.start();
      tracks.push(...out.stream.getTracks());
      return out.stream;
    };
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia } });
  });
  const shot = async (name: string) => { await page.waitForTimeout(250); await page.screenshot({ path: join(evidence, `VOICE1-${name}.jpg`), type: "jpeg", quality: 80 }); };
  const go = async (title: string) => { await page.locator(`.nav-main[title="${title}"]`).click(); await page.locator(`.nav-row.selected .nav-main[title="${title}"]`).waitFor(); };
  const main = page.locator(".pane-slot:not([hidden]) > .main"), box = main.locator(".composer textarea"), mic = main.locator('[data-key="dictate"]');
  const voice = (value: number) => page.evaluate((loud) => (window as unknown as { voice(loud: number): void }).voice(loud), value);
  /** Speaks for a moment; then a pause, unless the recording is to end with it. */
  const speak = async (pause = true) => { await voice(0.2); await page.waitForTimeout(700); await voice(0.0005); if (pause) await page.waitForTimeout(950); };
  const listening = () => page.evaluate(() => (window as unknown as { listening: number }).listening);
  const reads = (text: string) => page.waitForFunction((expected) => [...document.querySelectorAll<HTMLTextAreaElement>(".pane-slot:not([hidden]) > .main .composer textarea")].at(-1)?.value === expected, text)
    .catch(async () => assert.equal(await box.inputValue(), text));
  /** As the Mac app reports the key (RightOption.swift, tested in voice1.test.ts). */
  const rightOption = () => page.evaluate(() => { window.dispatchEvent(new Event("rymoux:dictate")); });
  await page.goto(`http://127.0.0.1:${port}/?token=t`);

  // Only where the agent can hear.
  await go("读书笔记"); await box.waitFor();
  assert.equal(await mic.count(), 0);
  await rightOption();
  assert.equal(await listening(), 0);

  await go("天气小程序"); await mic.waitFor();
  await rightOption();
  await main.locator(".mic.on").waitFor();
  assert.deepEqual([await listening(), opened, await box.getAttribute("placeholder")], [1, 1, "正在听，停顿一下就出字"]);
  await voice(0.2); await page.waitForTimeout(300); await shot("listening");
  // The first words come at the pause, with the microphone still on.
  words.push("给天气页加一个搜索框。");
  await speak();
  await reads("给天气页加一个搜索框。");
  assert.equal(await main.locator(".mic.on").count(), 1);
  assert.ok(lengths[0] > 0.9 && lengths[0] < 3, "one piece of a moment: " + lengths);

  // Changing what is there while speaking on: the next words go to the end, the caret stays.
  await box.focus();
  await box.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(1, 1));
  words.push("图标用 SVG。");
  await speak(false);
  await page.keyboard.type("我的");
  await reads("给我的天气页加一个搜索框。图标用 SVG。");
  assert.equal(await box.evaluate((node: HTMLTextAreaElement) => node.selectionStart), 3);
  await page.keyboard.type("新");
  await reads("给我的新天气页加一个搜索框。图标用 SVG。");

  // An input method in the middle of a word is left alone.
  await box.evaluate((node) => node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })));
  words.push("数据每十五分钟刷新。");
  await speak(); await page.waitForTimeout(300);
  assert.equal(words.length, 0);
  assert.equal(await box.inputValue(), "给我的新天气页加一个搜索框。图标用 SVG。");
  await box.evaluate((node) => node.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
  await reads("给我的新天气页加一个搜索框。图标用 SVG。数据每十五分钟刷新。");

  // Enter ends the recording and sends nothing; the words since the last pause still come, and sending waits for them.
  let arrive = () => {};
  hold = new Promise((resolve) => { arrive = resolve; });
  words.push("最后跑一下 npm test。");
  await speak(false);
  await page.keyboard.press("Enter");
  await main.locator(".composer .spark").waitFor();
  assert.deepEqual([await main.locator(".mic.on").count(), await listening(), await main.locator(".send").isDisabled(), sent.length], [0, 0, true, 0]);
  await page.keyboard.press("Enter"); await page.waitForTimeout(200);
  assert.equal(sent.length, 0);
  await shot("writing");
  arrive(); hold = undefined;
  const all = "给我的新天气页加一个搜索框。图标用 SVG。数据每十五分钟刷新。最后跑一下 npm test。";
  await reads(all);
  await main.locator(".send:enabled").waitFor();
  await page.keyboard.press("Enter");
  await reads("");
  await page.waitForFunction(() => document.querySelectorAll(".pane-slot:not([hidden]) > .main .message.user").length === 2);
  assert.ok(sent[0].includes(all), sent[0]);
  // Read over as a whole as it was then, with the changes made by hand; it needed none of its own.
  assert.deepEqual(whole, [all]);

  // Faster than it is written down: what has gathered meanwhile goes at once, as one.
  let catchUp = () => {}; hold = new Promise((resolve) => { catchUp = resolve; });
  await mic.click(); await main.locator(".mic.on").waitFor();
  const pieces = lengths.length; words.push("一。", "二三。"); await speak(); await speak(); await speak(); catchUp(); hold = undefined;
  await reads("一。二三。"); await mic.click(); await main.locator(".send:enabled").waitFor();
  assert.equal(lengths.length, pieces + 2); assert.ok(lengths.at(-1)! > 1.6 * lengths.at(-2)!, "two in one: " + lengths.slice(pieces));
  await box.fill("");

  // The connection is lost: nothing is, and nothing is sent without it.
  await mic.click(); await main.locator(".mic.on").waitFor();
  words.push("第一句。", new Error("stream disconnected before completion"));
  await speak(); await reads("第一句。");
  await speak(); await main.locator(".unwritten").waitFor();
  await speak(false); await mic.click();
  await main.locator(".unwritten", { hasText: "2 段录音没能转成文字" }).waitFor();
  assert.ok(await main.locator(".send").isDisabled());
  await shot("failed");
  // Not even by a restart of the app.
  await page.waitForTimeout(600);
  words.push("第二句。第三句。"); // the two that waited, as one
  await page.reload();
  await go("天气小程序");
  await reads("第一句。第二句。第三句。");
  assert.equal(await main.locator(".unwritten").count(), 0);

  // Another conversation ends the recording; the words are there on coming back.
  await mic.click(); await main.locator(".mic.on").waitFor();
  words.push("第四句。");
  await speak(false);
  await go("读书笔记");
  await page.waitForFunction(() => (window as unknown as { listening: number }).listening === 0);
  await go("天气小程序");
  await reads("第一句。第二句。第三句。第四句。");

  // Polished at the end: in place of what was said, not of what stood there before; taken back with one click.
  await box.fill("先看这个：");
  const spoken = "嗯按钮放左边。不对放右边。", neat = "按钮放右边。";
  const twice = async () => { await mic.click(); await main.locator(".mic.on").waitFor(); words.push("嗯按钮放左边。", "不对放右边。"); await speak(); await speak(); await mic.click(); await reads("先看这个：" + spoken); };
  better.push(neat); await twice();
  await reads("先看这个：" + neat);
  assert.equal(whole.at(-1), spoken);
  await shot("polished");
  await page.emulateMedia({ colorScheme: "dark" }); await page.evaluate(() => { document.documentElement.dataset.appearance = "dark"; }); await shot("polished-dark");
  await page.emulateMedia({ colorScheme: "light" }); await page.evaluate(() => { document.documentElement.dataset.appearance = "light"; });
  await main.locator(".unpolish", { hasText: "还原" }).click();
  await reads("先看这个：" + spoken);
  // Clicked by mistake: the polished text is still there, as often as one likes, until the text is changed.
  await shot("reverted");
  await main.locator(".unpolish", { hasText: "取消还原" }).click();
  await reads("先看这个：" + neat);
  await main.locator('.unpolish[aria-label="还原"]').click(); await reads("先看这个：" + spoken);
  await main.locator('.unpolish[aria-label="取消还原"]').click(); await reads("先看这个：" + neat);
  await box.press("End"); await page.keyboard.type("好");
  assert.equal(await main.locator(".unpolish").count(), 0);
  // Whoever types or sends meanwhile has the last word.
  let read = () => {};
  const slowly = () => { reading = new Promise((resolve) => { read = resolve; }); };
  slowly(); better.push(neat); await box.fill("先看这个："); await twice();
  await main.locator('.mic[title="正在润色"] .spark').waitFor();
  await box.press("End"); await page.keyboard.type("谢谢");
  read(); await page.waitForTimeout(300);
  assert.equal(await box.inputValue(), "先看这个：" + spoken + "谢谢");
  slowly(); better.push(neat); await box.fill("先看这个："); await twice();
  await main.locator('.mic[title="正在润色"] .spark').waitFor();
  await page.keyboard.press("Enter"); await reads("");
  read(); reading = undefined; await page.waitForTimeout(300);
  assert.equal(await box.inputValue(), "");
  assert.ok(sent.at(-1)!.includes("先看这个：" + spoken), sent.at(-1));
  // One piece was polished as it was written down.
  const before = whole.length;
  await mic.click(); await main.locator(".mic.on").waitFor(); words.push("就一句。"); await speak(); await mic.click(); await reads("就一句。");
  await page.waitForTimeout(200);
  assert.equal(whole.length, before);

  // Worded as chosen under 规范, a single sentence too; the choice holds everywhere and after a restart.
  assert.deepEqual(rules.filter(Boolean), []);
  const menu = page.locator(".spec-menu");
  await main.locator(".spec-pill").click(); await menu.waitFor();
  assert.deepEqual(await menu.locator("[role=menuitemradio]").evaluateAll((all) => all.map((row) => [row.querySelector(".menu-text > span")!.textContent, row.getAttribute("aria-checked")])),
    [["轻度整理", "true"], ["专业提示词", "false"], ["分条列清楚", "false"], ["英文提示词", "false"]]);
  await menu.locator("[role=menuitemradio]", { hasText: "专业提示词" }).click();
  await menu.locator('[aria-checked="true"]', { hasText: "专业提示词" }).waitFor();
  await shot("menu");
  // One of the user's own, made in the library.
  await menu.locator(".menu-item", { hasText: "管理规范" }).click();
  const library = page.locator(".spec-library");
  assert.deepEqual(await library.locator(".spec-group").allTextContents(), ["语音润色"]);
  await library.locator('[aria-label="新建规范"]').click();
  await library.locator("[role=radio]", { hasText: "语音润色" }).click();
  await library.locator(".spec-name").fill("写成任务单"); await library.locator("textarea").fill("- 第一行写目标\n- 后面一行一件事");
  await shot("library-new");
  await library.locator("footer .primary").click();
  await library.locator("h3", { hasText: "写成任务单" }).waitFor();
  // The light one is there as well, to be read and changed, not deleted.
  await library.locator("li button", { hasText: "轻度整理" }).click();
  await library.locator("footer", { hasText: "不能删除" }).waitFor();
  assert.deepEqual([await library.locator("footer button", { hasText: "删除" }).count(), await library.locator("footer button", { hasText: "编辑" }).count()], [0, 1]);
  await library.locator("li button", { hasText: "专业提示词" }).click(); await shot("library");
  await page.emulateMedia({ colorScheme: "dark" }); await page.evaluate(() => { document.documentElement.dataset.appearance = "dark"; }); await shot("library-dark");
  await page.emulateMedia({ colorScheme: "light" }); await page.evaluate(() => { document.documentElement.dataset.appearance = "light"; });
  await page.keyboard.press("Escape"); await library.waitFor({ state: "detached" });
  await page.reload(); await go("天气小程序"); await mic.waitFor();
  assert.match((await mic.getAttribute("title"))!, /专业提示词/);
  await box.fill("");
  words.push("那个小窗口弹出来卡卡的。"); better.push("模态对话框（modal）打开时掉帧。");
  await mic.click(); await main.locator(".mic.on").waitFor(); await speak(); await mic.click();
  await reads("模态对话框（modal）打开时掉帧。");
  assert.match(rules.at(-1)!, /专业名词/);
  assert.match((await main.locator(".unpolish").getAttribute("title"))!, /专业提示词/);
  await main.locator(".spec-pill").click(); await menu.locator("[role=menuitemradio]", { hasText: "写成任务单" }).click(); await page.keyboard.press("Escape");
  await box.fill("");
  words.push("先改标题。"); await mic.click(); await main.locator(".mic.on").waitFor(); await speak(); await mic.click(); await reads("先改标题。");
  await page.waitForTimeout(200);
  assert.match(rules.at(-1)!, /第一行写目标/);
  await main.locator(".spec-pill").click(); await menu.locator("[role=menuitemradio]", { hasText: "轻度整理" }).click(); await page.keyboard.press("Escape");
  // Where nothing can be dictated there is nothing to choose.
  await go("读书笔记"); await main.locator(".spec-pill").click(); await menu.waitFor();
  assert.equal(await menu.locator("[role=menuitemradio]").count(), 0);
  await page.keyboard.press("Escape"); await go("天气小程序");

  // Another way chosen afterwards words what was said anew, and what stood before it stays.
  await box.fill("先看这个："); await twice(); await page.waitForTimeout(200);
  better.push("按钮置于右侧。"); await main.locator(".spec-pill").click(); await menu.locator("[role=menuitemradio]", { hasText: "专业提示词" }).click();
  await reads("先看这个：按钮置于右侧。"); assert.equal(whole.at(-1), spoken);
  better.push(neat); await menu.locator("[role=menuitemradio]", { hasText: "轻度整理" }).click(); await reads("先看这个：" + neat); await page.keyboard.press("Escape");
  await main.locator(".unpolish").click(); await reads("先看这个：" + spoken);

  // A single sentence, tidied as it was written down: the words as they were spoken can be had back too. Edited by hand
  // while still recording, it is the user's.
  const single = { text: "按钮放右边。", said: "嗯按钮放左边，不对，放右边。" };
  await box.fill("先看这个："); words.push(single); const reads_before = whole.length;
  await rightOption(); await main.locator(".mic.on").waitFor(); await speak(); await rightOption(); await reads("先看这个：" + single.text);
  await main.locator('.unpolish[aria-label="还原"]').click(); await reads("先看这个：" + single.said);
  await main.locator('.unpolish[aria-label="取消还原"]').click(); await reads("先看这个：" + single.text);
  assert.equal(whole.length, reads_before, "asked once only");
  await box.fill("先看这个："); words.push(single);
  await rightOption(); await main.locator(".mic.on").waitFor(); await speak(); await reads("先看这个：" + single.text); await box.fill("先看这个：按钮放下边。");
  await rightOption(); await main.locator(".mic:not(.on)").waitFor(); await page.waitForTimeout(300); assert.equal(await main.locator(".unpolish").count(), 0);

  // With text marked, what is said is how to change it: as in the small window, and as easily taken back.
  const mark = (start: number, end: number) => box.evaluate((node: HTMLTextAreaElement, [from, to]) => { node.focus(); node.setSelectionRange(from, to); }, [start, end]);
  const asking = main.locator(".asking");
  await box.fill("各位：你们再改改吧。谢谢。"); await mark(3, 10);
  words.push("客气一点。"); changed.push("还有两处要调整，麻烦看一下。");
  await rightOption(); await main.locator(".mic.on").waitFor(); await asking.waitFor(); await speak();
  await asking.locator("span", { hasText: "客气一点。" }).waitFor(); await shot("change");
  assert.equal(await box.inputValue(), "各位：你们再改改吧。谢谢。"); assert.ok(await main.locator(".send").isDisabled());
  await rightOption(); await reads("各位：还有两处要调整，麻烦看一下。谢谢。"); await asking.waitFor({ state: "detached" });
  assert.deepEqual(edits, [["你们再改改吧。", "客气一点。"]]);
  await main.locator('.unpolish[aria-label="还原"]').click(); await reads("各位：你们再改改吧。谢谢。");
  await main.locator('.unpolish[aria-label="取消还原"]').click(); await reads("各位：还有两处要调整，麻烦看一下。谢谢。");
  // To be deleted; not a request; called off with Esc.
  await mark(3, 17); words.push("删掉。"); changed.push(""); await rightOption(); await main.locator(".mic.on").waitFor(); await speak(); await rightOption(); await reads("各位：谢谢。");
  await main.locator(".unpolish").click(); await reads("各位：还有两处要调整，麻烦看一下。谢谢。");
  await mark(0, 3); words.push("今天几号？"); await rightOption(); await main.locator(".mic.on").waitFor(); await speak(); await rightOption();
  await main.locator(".notice.error", { hasText: "不是修改要求" }).waitFor(); await reads("各位：还有两处要调整，麻烦看一下。谢谢。");
  await main.locator(".notice.error button").click();
  await mark(0, 3); await rightOption(); await main.locator(".mic.on").waitFor(); await asking.waitFor(); await page.keyboard.press("Escape");
  await main.locator(".mic:not(.on)").waitFor(); await asking.waitFor({ state: "detached" }); assert.ok(await main.locator(".send").isEnabled());
  assert.equal(words.length, 0);

  // Never on by itself: gone before the microphone was open, it does not open; nobody speaks, it goes off; noise is no text.
  const world = (values: object) => page.evaluate((given) => { Object.assign(window, given); }, values);
  await box.fill("");
  await world({ slow: 500 });
  await rightOption(); await page.waitForTimeout(100);
  await go("读书笔记"); await page.waitForTimeout(700);
  assert.equal(await listening(), 0);
  await go("天气小程序"); await page.waitForTimeout(200);
  assert.deepEqual([await main.locator(".mic.on").count(), await box.getAttribute("placeholder")], [0, "回复…"]);
  // Pressed again before it was open: off.
  await rightOption(); await page.waitForTimeout(100); await rightOption(); await page.waitForTimeout(700);
  assert.deepEqual([await listening(), await main.locator(".mic.on").count()], [0, 0]);
  await world({ slow: 0 });
  await rightOption(); await main.locator(".mic.on").waitFor();
  words.push(""); await speak(); await page.waitForTimeout(300);
  assert.deepEqual([words.length, await box.inputValue(), await main.locator(".mic.on").count()], [0, "", 1]);
  await world({ later: 31_000 });
  await main.locator(".mic:not(.on)").waitFor();
  assert.deepEqual([await listening(), await box.getAttribute("placeholder"), await main.locator(".notice.error").count()], [0, "回复…", 0]);

  // In the side panel too, where the focus is; there is one microphone, so the other recording ends.
  await mic.click(); await main.locator(".mic.on").waitFor();
  const side = page.locator(".side-pane.open");
  await page.keyboard.press("Meta+."); await side.locator(".composer textarea").waitFor();
  await side.locator(".composer textarea").click();
  words.push("侧栏的话。");
  await rightOption(); await side.locator(".mic.on").waitFor();
  await main.locator(".mic:not(.on)").waitFor();
  assert.equal(await listening(), 1);
  await page.emulateMedia({ colorScheme: "dark" }); await page.evaluate(() => { document.documentElement.dataset.appearance = "dark"; });
  await voice(0.2); await page.waitForTimeout(300); await shot("side-dark");
  await page.emulateMedia({ colorScheme: "light" }); await page.evaluate(() => { document.documentElement.dataset.appearance = "light"; });
  await speak();
  await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>(".side-pane.open .composer textarea")?.value === "侧栏的话。");
  await shot("side");
  await rightOption(); await side.locator(".mic:not(.on)").waitFor();
  await page.keyboard.press("Meta+.");
  await side.waitFor({ state: "detached" }).catch(() => undefined);

  // Discarded on request; silence and a refused microphone are said.
  await box.fill("留着的话。");
  words.push(new Error("offline"));
  await mic.click(); await main.locator(".mic.on").waitFor(); await speak(false); await mic.click();
  await main.locator(".unwritten button", { hasText: "丢弃" }).click();
  await main.locator(".unwritten").waitFor({ state: "detached" });
  assert.ok(await main.locator(".send").isEnabled());
  await mic.click(); await main.locator(".mic.on").waitFor(); await page.waitForTimeout(400); await mic.click();
  await main.locator(".notice.error", { hasText: "没有听到说话声" }).waitFor();
  await page.evaluate(() => { (window as unknown as { refuse: boolean }).refuse = true; });
  await mic.click();
  await main.locator(".notice.error", { hasText: "Rymoux 不能使用麦克风" }).waitFor();
  assert.deepEqual([await main.locator(".mic.on").count(), await listening(), words.length], [0, 0, 0]);
  console.log("voice1: passed");
} finally {
  await browser.close();
  runner.close(); server.close();
  await rm(root, { recursive: true, force: true });
}
