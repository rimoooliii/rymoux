// The promotion page in a real page: the opening that goes by itself, the scenes and the ground that follow the reader,
// what answers to a click, a drag and a key, both languages, a phone's width and reduced motion; then the guide and the
// film. Run with node --import tsx tests/promo1-webkit.ts.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { webkit, type Page } from "playwright";

const evidence = "tasks/evidence", promo = pathToFileURL("promo/").href, faults: string[] = [];
await mkdir(evidence, { recursive: true });
const browser = await webkit.launch();
async function open(name: string, { locale = "zh-CN", width = 1440, height = 900, still = false } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, locale, reducedMotion: still ? "reduce" : "no-preference" });
  page.on("pageerror", (error) => faults.push(`${name}: ${error.message}`));
  // Pictures that have not been taken are looked for and not found.
  page.on("console", (message) => { if (["error", "warning"].includes(message.type()) && !/Not allowed to load local resource|Failed to load resource/.test(message.text())) faults.push(`${name}: ${message.text()}`); });
  await page.goto(promo + name);
  return page;
}
/** Goes to a part of a scene (0 to 1 of its way). */
const go = (page: Page, scene: string, part: number) => page.evaluate(([scene, part]) => {
  const node = document.querySelector(scene as string)!, { top, height } = node.getBoundingClientRect();
  scrollTo(0, top + scrollY + (part as number) * (node.matches(".pin") ? height - innerHeight : height));
}, [scene, part] as const);
const ground = (page: Page, name: string) => page.waitForFunction((name) => document.documentElement.dataset.ground === name, name);
const value = (page: Page, selector: string, name: string) => page.locator(selector).first().evaluate((node, name) => Number(getComputedStyle(node).getPropertyValue(name)), name);
const shot = (page: Page, name: string) => page.screenshot({ path: `${evidence}/PROMO1-${name}.png` });

async function opening() {
  const page = await open("index.html");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.ground), "rose");
  assert.ok((await page.locator(".opening .rose img").boundingBox())!.height > 700, "the mark fills the window");
  await shot(page, "opening");
  await page.waitForFunction(() => Number(getComputedStyle(document.querySelector(".opening")!).getPropertyValue("--open")) > 0.35);
  await shot(page, "opening-grains");
  // Without a touch: the title stands in the night.
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".title")!).opacity === "1");
  await ground(page, "dark");
  await shot(page, "opening-title");
  await page.close();
}
async function scenes() {
  const page = await open("index.html");
  await go(page, ".science", 0.9); await ground(page, "dark");
  await page.waitForFunction(() => document.querySelector(".angle output")!.textContent === "1.1");
  await shot(page, "science");
  await go(page, ".planets", 0.35); await page.waitForTimeout(300); await shot(page, "planets");
  await go(page, ".dawn", 0.49);
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".dawn")!).getPropertyValue("--night") === "0.5");
  await page.waitForTimeout(1200); await shot(page, "dawn");
  await go(page, ".letters", 0.95); await ground(page, "light");
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".path li:last-child")!).getPropertyValue("--lit") === "1");
  await go(page, ".closing", 1); await ground(page, "rose");
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".closing .rose img")!).opacity === "1");
  await page.close();
}
async function answers() {
  const page = await open("index.html");
  await go(page, ".compare", 0.2);
  await page.locator(".slide input").fill("20");
  assert.equal(await page.locator(".slide").evaluate((node) => (node as HTMLElement).style.getPropertyValue("--cut")), "20%");
  await go(page, ".tour", 0.3);
  // The stack turns by itself, and stays where it is put.
  await page.waitForFunction(() => document.querySelectorAll(".tabs button")[1].getAttribute("aria-pressed") === "true");
  await page.locator(".tabs button").nth(2).click();
  assert.equal(await page.locator(".tour figcaption > span.now").textContent().then((text) => text!.includes("⌘⇧D")), true);
  await page.waitForTimeout(1000); await shot(page, "window");
  await go(page, ".keyboard", 0.08);
  await page.keyboard.down("Meta"); await page.keyboard.down("j");
  assert.deepEqual(await page.locator(".key.down").evaluateAll((keys) => keys.map((key) => (key as HTMLElement).dataset.key)), ["J", "⌘"]);
  assert.ok((await page.locator(".does").textContent())!.startsWith("代码栏"));
  await page.waitForTimeout(900); await shot(page, "keyboard");
  await page.keyboard.up("Meta");
  assert.equal(await page.locator(".key.down").count(), 0);
  // The language changes in place.
  await page.evaluate(() => scrollTo(0, 0));
  await page.locator("[data-turn]").click();
  await page.waitForFunction(() => document.documentElement.lang === "en" && document.title.endsWith("At ease in the depths."));
  await page.waitForFunction(() => document.querySelectorAll(".deck > .half").length === 4 && document.querySelector(".slide .handle"));
  await page.close();
}
async function phone(name: string, locale: string) {
  const page = await open(name, { locale, width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${locale}: wider than a phone`);
  await page.close();
}
async function still() {
  const page = await open("index.html", { still: true });
  await page.waitForTimeout(2600);
  assert.equal(await value(page, ".opening", "--open"), 0, "nothing moves by itself");
  await go(page, ".opening", 0.9);
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".title")!).opacity === "1");
  await page.close();
}
async function guide() {
  const page = await open("guide.html", { locale: "en-GB" });
  assert.equal(await page.locator(".contents li").count(), await page.locator("main > section").count());
  await page.waitForFunction(() => document.querySelectorAll(".empty, .frame img").length >= document.querySelectorAll("figure").length);
  await shot(page, "guide");
  await page.close();
}
async function film() {
  const page = await open("work/film.html?t=74", { width: 1280, height: 860 });
  await page.keyboard.press("Space");
  await page.waitForFunction(() => document.querySelector(".time")!.textContent === "76.0 / 76" && !document.querySelector(".play.on"));
  await page.locator(".line button").nth(2).click();
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.locator(".says").textContent(), "从薛定谔方程，到魔角石墨烯。");
  await page.waitForTimeout(300); await shot(page, "film");
  await page.close();
}
await Promise.all([opening(), scenes(), answers()]);
await Promise.all([still(), guide(), film(), ...["index.html", "guide.html"].flatMap((name) => ["zh-CN", "en-GB"].map((locale) => phone(name, locale)))]);
await browser.close();
assert.deepEqual(faults, []);
console.log("promo1: ok");
