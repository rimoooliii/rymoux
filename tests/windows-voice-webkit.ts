import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { chromium, webkit } from "playwright";
import { createApp } from "../src/server/index.js";
import { Store, record } from "../src/server/store.js";
import type { RunEvent } from "../src/server/types.js";
import { remove } from "./here.js";

const socket = createServer();
await new Promise<void>(done => socket.listen(0, "127.0.0.1", done));
const port = (socket.address() as AddressInfo).port;
await new Promise<void>(done => socket.close(() => done()));
const root = await realpath(await mkdtemp(join(tmpdir(), "rymoux-dictation-")));
const store = new Store(join(root, "data"));
await store.init();
const settings = await store.settings();
settings.runtimes = settings.runtimes.filter(r => ["codex", "google"].includes(r.id));
settings.activeRuntimeId = "codex";
await store.saveSettings(settings);
const main = await store.create({ title: "灯塔观测计划" }, "codex");
const second = await store.create({ title: "风向记录" }, "google");
for (const s of [main, second]) {
  await store.append(s.id, record("user", "日落前的观测要准备什么？"));
  await store.append(s.id, record("assistant", "先确定两个时间点：日落前 30 分钟和日落后 10 分钟。\n\n- 在灯塔北侧记录光线和风向。\n- 用相同的曝光参数拍摄，方便对比。", { runtimeId: s.runtimeId, status: "complete" }));
}
const out = "tasks/evidence/WIN10";
await mkdir(out, { recursive: true });
const prompts: string[] = [];
let finish = () => {};
let tool: ((event: RunEvent) => void) | undefined;
const { app, runner } = await createApp({ store, port, token: "fixture", factory: (config, emit) => ({
  alive: true, async start() { return config.id; }, async restore() { return true; }, async cancel() { finish(); }, respond() {}, kill() { finish(); },
  async prompt(_id, input) {
    prompts.push(input.text);
    if (prompts.length === 1 || prompts.length === 3) {
      emit({ type: "text", text: "海风绕过塔身，潮水刚刚退到礁石边。" });
      if (prompts.length === 3) {
        tool = emit;
        emit({ type: "tool", id: "weather", title: "整理观测记录", kind: "execute", status: "in_progress" });
      }
      await new Promise<void>(resolve => { finish = resolve; });
      return "cancelled";
    }
    emit({ type: "text", text: "改在下午三点集合，等现场确认风向。" });
    return "end_turn";
  }
}) });
const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
const edge = process.argv.includes("--edge");
const browser = edge ? await chromium.launch({ channel: "msedge" }) : await webkit.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1320, height: 786 }, ...(!edge && { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/605.1.15" }) });
  const errors: string[] = [];
  page.on("pageerror", e => { if (!/ResizeObserver loop/.test(e.message)) errors.push(e.message); });
  page.setDefaultTimeout(6500);
  let offline = false, style = "", polishing = false;
  const raw = "集合时间是九点，不对，改到下午三点，有可能下雨。";
  const polished = "集合时间改到下午三点，有可能下雨。";
  await page.route("**/api/voice/*", async route => {
    const body = route.request().postDataJSON();
    if (body.close) return route.fulfill({ json: { ok: true } });
    if (body.audio) {
      assert.match(body.audio, /^data:audio\/wav;base64,UklGR/);
      if (offline) return route.fulfill({ status: 503, json: { error: "语音处理超时" } });
    } else {
      style = body.style;
      polishing = true;
      await new Promise(resolve => setTimeout(resolve, 280));
    }
    return route.fulfill({ json: { text: body.audio ? raw : polished } });
  });
  await page.addInitScript(`
    localStorage.setItem("rymoux.leftWidth","235");
    localStorage.setItem("rymoux.language","zh");
    localStorage.setItem("rymoux.appearance","light");
    window.__TAURI_INTERNALS__={invoke:async ()=>undefined};
    window.starts=0;
    window.stops=0;
    // Edge runs the shipped worklet with a generated stream. WebKit gets the same frames directly.
    if (${edge}) {
      window.levels=[];
      window.AudioWorkletNode=class extends AudioWorkletNode {
        constructor(...args){
          super(...args);
          const level={frames:0,voiced:0};
          window.levels.push(level);
          this.port.addEventListener("message",({data})=>{level.frames++; if(data.some(x=>Math.abs(x)>.01))level.voiced++;});
        }
      };
      Object.defineProperty(navigator,"mediaDevices",{value:{getUserMedia:async()=>{
        window.starts++;
        const ctx=new AudioContext({sampleRate:24000});
        await ctx.resume();
        const output=ctx.createMediaStreamDestination();
        const track=output.stream.getAudioTracks()[0], stop=track.stop.bind(track);
        track.stop=()=>{window.stops++;stop();void ctx.close()};
        window.speak=async()=>{
          const signal=ctx.createOscillator();
          signal.frequency.value=260;
          signal.connect(output);
          signal.start(ctx.currentTime+.15);
          signal.stop(ctx.currentTime+.68);
          await new Promise(resolve=>setTimeout(resolve,1680));
        };
        return output.stream;
      }}});
    } else {
    Object.defineProperty(navigator,"mediaDevices",{value:{getUserMedia:async()=>{
      window.starts++;
      const track={stop(){window.stops++}};
      return {getTracks:()=>[track],getAudioTracks:()=>[track]};
    }}});
    window.AudioContext=class {
      sampleRate=24000;
      audioWorklet={addModule: async()=>{}};
      createMediaStreamSource(){return {connect(node){return node},disconnect(){}}}
      async close(){}
      async resume(){}
    };
    window.AudioWorkletNode=class {
      port={close(){}};
      connect(){ window.speak=()=>{for(let i=0;i<60;i++)this.port.onmessage({data:Float32Array.from({length:480},(_,j)=>i<20?.08*Math.sin(j/20):0)})}; }
      disconnect(){}
    };
    }
  ` + await readFile("desktop/windows/shell/page.js", "utf8"));
  const url = `http://127.0.0.1:${port}/?token=fixture`;
  const select = (title: string) => page.locator('.nav-main[title="' + title + '"]').click();
  const box = page.locator(".composer textarea:visible");
  const mic = page.locator(".voice-button:visible");
  const speak = async () => {
    await page.getByText("录音中", { exact: true }).waitFor();
    await page.evaluate("window.speak()");
  };
  const hasText = async (value: string) => page.waitForFunction(v =>
    [...document.querySelectorAll<HTMLTextAreaElement>(".composer textarea")].some(el => el.clientWidth && el.value === v), value);
  const press = (value: string) => page.keyboard.press(value);
  const shot = async (name: string) => {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: out + "/" + name + (edge ? "-edge" : "") + ".png" });
  };
  try {
    await page.goto(url);
    await select(main.title);
    await page.locator(".nav-row", { hasText: "规范" }).first().click();
    await page.getByRole("radio", { name: "语音润色" }).click();
    await page.getByRole("button", { name: "新建规范", exact: true }).click();
    await page.getByLabel("规范名称").fill("天气记录");
    await page.getByLabel("规范内容").fill("保留观测时间");
    await page.getByRole("button", { name: "存入规范库" }).click();
    await page.locator(".spec-detail h3", { hasText: "天气记录" }).waitFor();
    await page.locator(".spec-detail button", { hasText: "编辑" }).click();
    await page.getByLabel("规范名称").fill("天气记录示例");
    await page.locator(".spec-detail .primary").click();
    await page.locator(".spec-detail h3", { hasText: "天气记录示例" }).waitFor();
    await page.locator(".spec-detail button", { hasText: "删除" }).click();
    await page.locator(".dialog-backdrop button", { hasText: "删除" }).click();
    await page.locator(".spec-list strong", { hasText: "天气记录示例" }).waitFor({ state: "detached" });
    await page.getByRole("button", { name: "关闭规范库" }).click();
    await box.fill("请补充：");
    await press("ControlRight+KeyA");
    assert.equal(await page.evaluate("window.starts"), 0);
    await box.press("End");
    await page.locator(".spec-pill:visible").click();
    await page.waitForTimeout(180);
    await shot("styles");
    await page.getByRole("menuitemradio", { name: "分条列清楚" }).click();
    await box.focus();
    await press("ControlRight");
    await page.locator('.voice-button[aria-pressed="true"]').waitFor();
    await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(1, 1));
    await speak();
    await hasText("请补充：" + raw);
    assert.equal(await box.evaluate((el: HTMLTextAreaElement) => el.selectionStart), 1);
    await shot("light");
    await page.evaluate(() => document.documentElement.dataset.appearance = "dark");
    await page.waitForTimeout(200);
    await shot("voice-dark");
    await page.evaluate(() => document.documentElement.dataset.appearance = "light");
    await box.press("Enter");
    await hasText("请补充：" + polished);
    assert.ok(style.includes("编号列表"));
    assert.equal(prompts.length, 0);
    await page.getByRole("button", { name: "还原", exact: true }).click();
    await hasText("请补充：" + raw);
    await page.getByRole("button", { name: "取消还原" }).click();
    await hasText("请补充：" + polished);
    await box.fill("模拟断网。");
    assert.equal(await page.getByRole("button", { name: "还原", exact: true }).count(), 0);
    offline = true;
    await mic.click();
    await speak();
    await box.press("Enter");
    await page.locator(".voice-note:visible").getByRole("button", { name: "重试", exact: true }).waitFor();
    await select(second.title);
    await box.waitFor();
    assert.equal(await mic.count(), 0);
    await page.reload();
    await select(main.title);
    await page.locator(".voice-note:visible").getByRole("button", { name: "重试", exact: true }).waitFor();
    assert.equal(await page.evaluate("window.starts"), 0);
    offline = false;
    polishing = false;
    const rewrite = page.waitForRequest(r => r.url().includes("/api/voice/") && r.postDataJSON().text);
    await page.locator(".voice-note:visible").getByRole("button", { name: "重试", exact: true }).click();
    await rewrite;
    await hasText("模拟断网。" + raw);
    await page.getByText("润色中", { exact: true }).waitFor();
    await box.fill("保留手动修改。");
    await page.waitForTimeout(420);
    assert.equal(await box.inputValue(), "保留手动修改。");
    assert.equal(polishing, true);
    assert.ok(style.includes("编号列表"));
    await mic.click();
    await box.dispatchEvent("compositionstart");
    await speak();
    await page.waitForTimeout(140);
    assert.equal(await box.inputValue(), "保留手动修改。");
    await box.dispatchEvent("compositionend");
    await hasText("保留手动修改。" + raw);
    await press("ControlRight");
    await hasText("保留手动修改。" + polished);
    assert.equal(await page.evaluate("window.starts===window.stops"), true);
    // A later polish must not resurrect text that has already been sent.
    await box.fill("请写一篇关于灯塔的长文。");
    await mic.click();
    await speak();
    const polishingRequest = page.waitForRequest(r => r.url().includes("/api/voice/") && r.postDataJSON().text);
    await box.press("Enter");
    await polishingRequest;
    await box.press("Enter");
    await hasText("");
    await page.waitForTimeout(350);
    assert.equal(await box.inputValue(), "");
    assert.ok(prompts[0].includes(raw));
    await page.getByText("海风绕过塔身", { exact: false }).first().waitFor();
    await box.fill("改为一句集合通知。");
    await box.press("Enter");
    await page.getByText("插话，停在这里", { exact: true }).first().waitFor();
    await hasText("");
    assert.equal(prompts.length, 2);
    assert.ok(!prompts.join("").includes("按原意拆成简洁的编号列表"));
    await select(second.title);
    await box.fill("请整理观测记录。");
    await box.press("Enter");
    await page.locator(".composer.busy:visible .attach:enabled").waitFor();
    await page.locator('.composer:visible input[type=file]').setInputFiles({ name: "wind.txt", mimeType: "text/plain", buffer: Buffer.from("NE") });
    await page.locator(".composer:visible .file", { hasText: "wind.txt" }).waitFor();
    await box.fill("再加上下午三点的风向。");
    await box.press("Enter");
    await page.getByText("工具结束后插话", { exact: false }).waitFor();
    await shot("interrupt-light");
    await page.evaluate(() => document.documentElement.dataset.appearance = "dark");
    await page.waitForTimeout(220);
    await shot("dark");
    await page.locator(".queued-note:visible button", { hasText: "取消" }).click();
    await page.locator(".queued-note:visible").waitFor({ state: "hidden" });
    assert.equal(await box.inputValue(), "再加上下午三点的风向。");
    await box.press("Enter");
    await page.getByText("工具结束后插话", { exact: false }).waitFor();
    await select(main.title);
    tool!({ type: "tool", id: "weather", status: "completed" });
    await page.waitForTimeout(450);
    await select(second.title);
    await hasText("");
    assert.equal(prompts.length, 4);
    assert.ok(prompts[3].includes("wind.txt"));
    assert.equal((await store.messages(second.id)).filter(m => m.content === "再加上下午三点的风向。").length, 1);
    assert.deepEqual(errors, []);
    console.log("PASS", edge ? "Edge" : "WebKit", "voice, offline recovery, IME, interruptions, attachment, session change");
  } catch (e) {
    console.log("UI errors", errors.slice(0, 2), "prompts", prompts.length, await page.evaluate("[window.starts,window.stops,window.levels]"));
    await shot("debug");
    throw e;
  }
} finally {
  finish();
  await browser.close();
  runner.close();
  server.close();
  if ("closeAllConnections" in server) server.closeAllConnections();
  await runner.settle();
  await remove(root);
}
