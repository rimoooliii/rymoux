import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { join } from "node:path";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { Store } from "../src/server/store.js";
import { Runner } from "../src/server/runner.js";
import { Microphone, Segments, rightControl } from "../src/web/voiceCapture.js";
import type { RunEvent, RuntimeConfig } from "../src/server/types.js";
import { system } from "../src/system/index.js";
import { CodexRuntime } from "../src/server/codex.js";
import { VoiceSessions } from "../src/server/voice.js";
import { remove, repository } from "./here.js";

const previous = system.turnReview;
let store: Store, runner: Runner;
let send: (event: RunEvent) => void;
let end: () => void;
const prompts: string[] = [];
const respond = vi.fn();
beforeEach(async () => {
  system.turnReview = true;
  store = new Store(await mkdtemp(join(tmpdir(), "rymoux-voice-test-")));
  await store.init();
  prompts.length = 0;
  respond.mockClear();
  runner = new Runner(store, (_, emit) => ({
    alive: true, async start() { return "fixture"; }, async cancel() { end(); }, respond, kill() { end?.(); },
    async prompt(_id, input) {
      prompts.push(input.text);
      if (prompts.length === 1) {
        send = emit;
        await new Promise<void>(resolve => { end = resolve; });
        return "cancelled";
      }
      emit({ type: "text", text: "星河晚安" });
      return "end_turn";
    },
  }));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  runner.close();
  await runner.settle();
  system.turnReview = previous;
  await remove(store.root);
});

async function running(id: string) {
  const config: RuntimeConfig = { id, label: id, kind: id === "codex" ? "app-server" : "acp" };
  const meta = await store.create({ title: "虚构灯塔" }, id);
  await runner.start(meta, "写长文", config);
  await vi.waitFor(() => expect(prompts.length).toBe(1), { interval: 5 });
  const started = runner.snapshot(meta.id)!.startedAt;
  const interrupt = () => runner.interrupt(meta, started, "a", "改成四个字", config, [], {});
  return { id: meta.id, interrupt };
}
for (const runtime of ["codex", "google"]) {
  test.each(["thinking", "writing", "permission"])("%s interruption for " + runtime, async state => {
    const { id, interrupt } = await running(runtime);
    if (state === "writing") send({ type: "text", text: "灯塔的夜晚。" });
    if (state === "permission") {
      send({ type: "tool", id: "read", status: "pending" });
      send({ type: "permission", permission: { requestId: "ask", title: "读取示例", options: [] } });
    }
    await interrupt();
    await runner.settle();
    const history = await store.messages(id);
    expect(history.map(m => m.content)).toEqual(["写长文", state === "writing" ? "灯塔的夜晚。" : "", "改成四个字", "星河晚安"]);
    expect(history[1]).toMatchObject({ stopReason: "interjected", status: "cancelled" });
    if (state === "permission") expect(respond).toHaveBeenCalledWith("ask", null);
    expect(prompts[1]).toContain("先处理本条");
    await expect(interrupt()).rejects.toThrow();
    expect(prompts.length).toBe(2);
  });

  test.each(["finished", "force", "cancel"])("%s during a tool for " + runtime, async decision => {
    const { id, interrupt } = await running(runtime);
    send({ type: "tool", id: "job", status: runtime === "codex" ? "inProgress" : "in_progress", command: "dir" });
    const result = interrupt();
    await expect(interrupt()).rejects.toThrow();
    expect(prompts.length).toBe(1);
    if (decision === "finished") send({ type: "tool", id: "job", status: "completed" });
    else runner.decideInterruption(id, "a", decision === "force");
    if (decision === "cancel") {
      expect(await result).toEqual({ cancelled: true });
      expect(runner.isRunning(id)).toBe(true);
      end();
    } else await result;
    await runner.settle();
    expect(prompts.length).toBe(decision === "cancel" ? 1 : 2);
  });
}
test("other adapters keep their queue", async () => {
  const { interrupt } = await running("claude");
  await expect(interrupt()).rejects.toThrow();
  end();
});
test("segments retain speech at 800 ms pauses, split long audio and reject clicks and noise", async () => {
  const blobs: ArrayBuffer[] = [];
  const frames = new Segments(24000, blob => blobs.push(blob));
  const sound = Float32Array.from({ length: 480 }, (_, i) => .12 * Math.sin(i / 16));
  const hiss = sound.map((_, i) => .033 * (i % 2 ? -1 : 1));
  const silence = new Float32Array(480);
  const feed = (sample: Float32Array, times: number) => { for (let i = 0; i < times; i++) frames.push(sample); };
  feed(hiss, 100); feed(sound, 2); feed(silence, 80);
  expect(blobs).toHaveLength(0);
  feed(sound, 16); feed(silence, 39);
  expect(blobs).toHaveLength(0);
  feed(silence, 1);
  expect(blobs).toHaveLength(1);
  const header = new DataView(blobs[0]);
  expect(header.getUint32(24, true)).toBe(24000);
  expect(header.getUint32(40, true)).toBe(blobs[0].byteLength - 44);
  feed(sound, 1350); frames.flush();
  expect(blobs).toHaveLength(3);
});
test("right Ctrl accepts only a short unaccompanied tap", () => {
  const target = new EventTarget();
  vi.stubGlobal("window", target);
  const toggle = vi.fn(), off = rightControl(toggle);
  const key = (type: string, code = "ControlRight", at = 10) => {
    const e = new Event(type);
    Object.defineProperties(e, { code: { value: code }, timeStamp: { value: at } });
    target.dispatchEvent(e);
  };
  key("keydown", "AltRight"); key("keyup", "AltRight");
  key("keydown", "ControlLeft"); key("keyup", "ControlLeft");
  key("keydown"); key("keyup", undefined, 511);
  key("keydown"); key("keydown", "KeyK"); key("keyup", "KeyK"); key("keyup");
  key("keydown"); key("pointerdown"); key("pointerup"); key("keyup");
  key("keydown"); key("blur"); key("keyup");
  expect(toggle).not.toHaveBeenCalled();
  key("keydown"); key("keyup", undefined, 500);
  off();
  expect(toggle).toHaveBeenCalledTimes(1);
});

const fixture: RuntimeConfig = { id: "codex", label: "fixture", kind: "app-server", command: process.execPath,
  args: ["--import", import.meta.resolve("tsx"), repository("tests/fake-codex.ts")] };
const audio = "data:audio/wav;base64,UklGRg==";
test("voice selects a hidden audio model and reuses one ephemeral thread for both segments and editing", async () => {
  const voice = new VoiceSessions();
  const cfg = { ...fixture, args: [...fixture.args!, "--voice-test"] };
  try {
    await expect(voice.run("first", fixture, { audio })).rejects.toThrow("音频输入");
    const a = await voice.run("second", cfg, { audio });
    const b = await voice.run("second", cfg, { audio });
    expect(a + b).toBe("明天九点不对，可能是三点");
    expect(await voice.run("second", cfg, { text: a + b, style: "改成英文" })).toBe("Maybe three tomorrow");
  } finally { voice.close(); }
});
test("a disconnected voice turn is stopped by the 30 s deadline", async () => {
  const voice = new VoiceSessions();
  vi.useFakeTimers();
  vi.spyOn(CodexRuntime.prototype, "startVoice").mockImplementation(async () => new Promise<string>(() => {}));
  const kill = vi.spyOn(CodexRuntime.prototype, "kill");
  const result = expect(voice.run("offline", fixture, { audio })).rejects.toThrow("超时");
  await vi.advanceTimersByTimeAsync(30000);
  await result;
  expect(kill).toHaveBeenCalledTimes(1);
});

test("idle timeout closes a late media stream without starting capture or writing noise", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  let grant!: (stream: unknown) => void;
  const stop = vi.fn(), emit = vi.fn();
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => new Promise(resolve => { grant = resolve; }) } });
  const idle = vi.fn(() => mic.close());
  const mic = new Microphone(emit, idle);
  const starting = mic.start();
  await vi.advanceTimersByTimeAsync(29999);
  expect(idle).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(idle).toHaveBeenCalledTimes(1);
  grant({ getTracks: () => [{ stop }] });
  await starting;
  expect(stop).toHaveBeenCalledTimes(1);
  expect(emit).not.toHaveBeenCalled();
});
