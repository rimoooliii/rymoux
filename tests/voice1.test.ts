// VOICE1: speaking instead of typing in a Codex conversation. The sounds and words are made up.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, onTestFinished, test } from "vitest";
import { agents } from "../src/server/agents/index.js";
import { CodexRuntime } from "../src/server/codex.js";
import { Dictation } from "../src/server/dictation.js";
import { createApp } from "../src/server/index.js";
import { inOrder } from "../src/server/polishes.js";
import { activeSpecs, listSpecs, listSpecsTool, readSpecTool, removeSpec, saveSpec } from "../src/server/specs.js";
import { Store } from "../src/server/store.js";
import { joined, wav } from "../src/web/dictation.js";
import { Pieces } from "../src/web/pauses.js";

const rate = 24000, size = 1024;
/** Plays sound of a loudness for some seconds; gives back when pieces ended and how long they were, in seconds. */
function player(pieces = new Pieces(rate)) {
  let now = 0, room = 0.001;
  const cuts: { at: number; length: number }[] = [];
  const play = (seconds: number, loud: number) => {
    if (loud < 0.01) room = loud;
    for (let i = 0; i < Math.round(seconds * rate / size); i++) {
      // Syllables: every quarter of a second the voice drops for a moment, and the room is heard.
      const voice = (now % 0.25) > 0.2 ? room : loud;
      const piece = pieces.add(Float32Array.from({ length: size }, (_, n) => voice * Math.SQRT2 * Math.sin(n / 9)));
      now += size / rate;
      if (piece) cuts.push({ at: now, length: piece.length / rate });
    }
  };
  return { play, cuts, rest: () => { const piece = pieces.rest(); return piece && piece.length / rate; } };
}

describe("where a recording is cut", () => {
  test("at a pause, not at the short stops within a sentence; the silence before it is left out", () => {
    const { play, cuts, rest } = player();
    play(4, 0.001); play(3, 0.05); play(0.4, 0.001); play(2, 0.05); play(3, 0.001);
    expect(cuts).toHaveLength(1);
    expect(cuts[0].at).toBeCloseTo(10, 0);
    expect(cuts[0].length).toBeGreaterThan(7); expect(cuts[0].length).toBeLessThan(8);
    expect(rest()).toBeUndefined();
  });
  test("whoever speaks at once loses nothing, before the voice can be told from the room", () => {
    const pieces = new Pieces(rate), cuts: number[] = [], frames = (seconds: number) => Math.round(seconds * rate / size);
    // Without a dip for a whole second: as loud as the room, for all that is known.
    const say = (seconds: number, loud: number) => { for (let i = 0; i < frames(seconds); i++) { const piece = pieces.add(new Float32Array(size).fill(loud)); if (piece) cuts.push(piece.length / rate); } };
    say(1, 0.06); say(0.1, 0.001); say(1, 0.06); say(1, 0.001);
    expect(cuts).toHaveLength(1); expect(cuts[0]).toBeGreaterThan(2.6);
  });
  test("what was said since the last pause comes when the recording ends", () => {
    const { play, cuts, rest } = player();
    play(0.3, 0.001); play(2, 0.05);
    expect(cuts).toEqual([]);
    expect(rest()).toBeCloseTo(2.3, 0);
  });
  test("a quiet voice counts, a click and a noisy room do not", () => {
    const quiet = player(); quiet.play(1, 0.0005); quiet.play(2, 0.012); quiet.play(1, 0.0005);
    expect(quiet.cuts).toHaveLength(1);
    const click = player(); click.play(1, 0.001); click.play(0.1, 0.3); click.play(3, 0.001);
    expect(click.cuts).toEqual([]); expect(click.rest()).toBeUndefined();
    const fan = player(); fan.play(8, 0.009); fan.play(3, 0.1); fan.play(1.2, 0.009);
    expect(fan.cuts).toHaveLength(1); expect(fan.cuts[0].length).toBeLessThan(6);
  });
  test("someone who hardly pauses still sees their words: a breath is enough after a while, and a minute is the limit", () => {
    const breathing = player(); breathing.play(0.5, 0.001); breathing.play(16, 0.05); breathing.play(0.4, 0.001);
    expect(breathing.cuts).toHaveLength(1);
    const endless = player(); endless.play(0.5, 0.001); endless.play(70, 0.05);
    expect(endless.cuts).toHaveLength(1); expect(endless.cuts[0].length).toBeCloseTo(60, 0);
    expect(endless.rest()).toBeGreaterThan(8);
  });
});

test("pieces follow one another as written text does, and are ordinary sound files", () => {
  expect(joined("", "先看首页。")).toBe("先看首页。");
  expect(joined("先看首页。", "再看 README")).toBe("先看首页。再看 README");
  expect(joined("Open the file.", "Then run it.")).toBe("Open the file. Then run it.");
  expect(joined("清单：\n", "First")).toBe("清单：\nFirst");
  const view = new DataView(wav(Float32Array.of(0, 1, -1, 2)));
  expect([view.getUint32(24, true), view.getUint16(22, true), view.getUint16(34, true), view.getUint32(40, true), view.byteLength]).toEqual([24000, 1, 16, 8, 52]);
  expect([0, 1, 2, 3].map((i) => view.getInt16(44 + 2 * i, true))).toEqual([0, 32767, -32767, 32767]);
});

describe("the hidden session", () => {
  const config = { ...agents.codex.config, command: process.execPath, args: ["--import", import.meta.resolve("tsx"), new URL("./fake-codex.ts", import.meta.url).pathname] };
  const bytes = (text: string) => new TextEncoder().encode(text);
  const folders = async () => (await readdir(tmpdir())).filter((name) => name.startsWith("rymoux-dictation-"));
  test("one for all pieces, in their order, reading only, with the model that can hear; no recording stays", async () => {
    const before = await folders(), made: CodexRuntime[] = [];
    const dictation = new Dictation((emit) => { made.push(new CodexRuntime(config, emit)); return made.at(-1)!; });
    try {
      await dictation.open();
      const [folder] = (await folders()).filter((name) => !before.includes(name));
      const [one, two] = (await Promise.all([dictation.write(bytes("第一段")), dictation.write(bytes("第二段"))])).map(({ text }) => text);
      expect(one).toMatch(/^dictation-\d+-fixture-ears-never-read-only\|fixture-ears\|low\|第一段$/);
      expect(two).toBe(one.replace("第一段", "第二段"));
      // A piece that failed leaves the next one alone.
      await expect(dictation.write(bytes("broken"))).rejects.toThrow("stream disconnected");
      expect(await dictation.write(bytes("第三段"))).toEqual({ text: one.replace("第一段", "第三段") });
      expect(await readdir(join(tmpdir(), folder))).toEqual([]);
      // The program went away: the next piece opens another.
      made[0].kill();
      await expect.poll(() => made[0].alive).toBe(false);
      expect((await dictation.write(bytes("第四段"))).text).toMatch(/第四段$/);
      expect(made).toHaveLength(2);
      expect(existsSync(join(tmpdir(), folder))).toBe(false);
    } finally { dictation.close(); }
    expect((await folders()).filter((name) => !before.includes(name))).toEqual([]);
  }, 20_000);
  test("connects while the user is still speaking; when that fails, the first piece says so and can be tried again", async () => {
    const asked: (string | undefined)[] = [];
    let connect = { resolve: () => {}, reject: (_: Error) => {} };
    const dictation = new Dictation((emit) => ({ alive: true, async listen() { return "s"; }, kill() {},
      async hear(_id, said) {
        asked.push("path" in said ? "piece" : "connect");
        if (!("path" in said)) { await new Promise<void>((resolve, reject) => { connect = { resolve, reject }; }); emit({ type: "text", text: "<none>" }); }
        else emit({ type: "text", text: "写好了" });
        return "end_turn";
      } }));
    try {
      await dictation.open(); await dictation.open();
      const piece = dictation.write(bytes("一"));
      await expect.poll(() => asked).toEqual(["connect"]);
      connect.reject(new Error("offline"));
      await expect(piece).rejects.toThrow("offline");
      // What the connection was answered with is not in the text.
      expect(await dictation.write(bytes("一"))).toEqual({ text: "写好了" });
      expect(asked).toEqual(["connect", "piece"]);
    } finally { dictation.close(); }
  });
  test("writes nothing where nobody spoke, and reads the whole over at the end", async () => {
    const answers = ["<none>", "-", "。", " …\n", "好。", "5"], given: string[] = [];
    const dictation = new Dictation((emit) => ({ alive: true, async listen() { return "s"; }, kill() {},
      async hear(_id, said) { if ("text" in said) { given.push(said.text); emit({ type: "text", text: "整段 " }); } else emit({ type: "text", text: answers.shift()! }); return "end_turn"; } }));
    try {
      const texts: string[] = [];
      for (let i = 0; i < 6; i++) texts.push((await dictation.write(bytes("一"))).text);
      expect(texts).toEqual(["", "", "", "", "好。", "5"]);
      expect(await dictation.polish("第一句。第二句。")).toBe("整段");
      await dictation.polish("第一句。", "用英文。");
      expect(given).toEqual(["<dictation>\n第一句。第二句。\n</dictation>", "<polish>\n用英文。\n</polish>\n<dictation>\n第一句。\n</dictation>"]);
    } finally { dictation.close(); }
  });
  test("gives the words as they were spoken too, where tidying changed more than the punctuation", async () => {
    const answers = ["四点开会。\n<said>\n嗯，三点，不对，四点开会。", "好的。\n<said>\n好的", "好的。", "<none>\n<said>\n嗯"];
    const dictation = new Dictation((emit) => ({ alive: true, async listen() { return "s"; }, kill() {}, async hear() { emit({ type: "text", text: answers.shift()! }); return "end_turn"; } }));
    try {
      const got = [];
      for (let i = 0; i < 4; i++) got.push(await dictation.write(bytes("一")));
      expect(got).toEqual([{ text: "四点开会。", said: "嗯，三点，不对，四点开会。" }, { text: "好的。" }, { text: "好的。" }, { text: "" }]);
    } finally { dictation.close(); }
  });
  test("says so when no model can hear", async () => {
    const dictation = new Dictation((emit) => new CodexRuntime({ ...config, args: [...config.args, "--deaf"] }, emit));
    await expect(dictation.open()).rejects.toThrow("没有能听录音的模型");
    dictation.close();
  }, 20_000);
});

test("the right ⌥ alone is the microphone’s key; within a shortcut, with a click or held down it is not", async () => {
  const folder = await mkdtemp(join(tmpdir(), "rymoux-voice1-key-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, "main.swift"), `import AppKit
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
MainActor.assumeIsolated {
    var times = 0, now = 100.0
    let watching = RightOption { times += 1 }
    let right: UInt = 0x80040, left: UInt = 0x80020, shift: UInt = 0x20002
    func key(_ type: NSEvent.EventType, _ code: UInt16, _ flags: UInt, after seconds: Double = 0.05, _ text: String = "") {
        now += seconds
        app.sendEvent(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: .init(rawValue: flags), timestamp: now, windowNumber: 0, context: nil,
            characters: text, charactersIgnoringModifiers: text, isARepeat: false, keyCode: code)!)
    }
    func click() { now += 0.05; app.sendEvent(NSEvent.mouseEvent(with: .leftMouseDown, location: .zero, modifierFlags: .command, timestamp: now, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!) }
    func tell(_ name: String, _ act: () -> Void) { times = 0; act(); print(name, times) }
    tell("alone") { key(.flagsChanged, 61, right); key(.flagsChanged, 61, 0, after: 0.1) }
    tell("again") { key(.flagsChanged, 61, right); key(.flagsChanged, 61, 0, after: 0.3) }
    tell("left") { key(.flagsChanged, 58, left); key(.flagsChanged, 58, 0) }
    tell("shortcut") { key(.flagsChanged, 61, right); key(.keyDown, 45, right, "n"); key(.flagsChanged, 61, 0) }
    tell("click") { key(.flagsChanged, 61, right); click(); key(.flagsChanged, 61, 0) }
    tell("held") { key(.flagsChanged, 61, right); key(.flagsChanged, 61, 0, after: 0.7) }
    tell("shift") { key(.flagsChanged, 61, right); key(.flagsChanged, 56, right | shift); key(.flagsChanged, 56, right); key(.flagsChanged, 61, 0) }
    tell("both") { key(.flagsChanged, 58, left); key(.flagsChanged, 61, left | right); key(.flagsChanged, 61, left); key(.flagsChanged, 58, 0) }
    withExtendedLifetime(watching) {}
}
`);
  const program = join(folder, "rymoux-voice1-key"), run = promisify(execFile);
  await run("xcrun", ["swiftc", "-target", (process.arch === "arm64" ? "arm64" : "x86_64") + "-apple-macos13.0", "-Onone", join(folder, "main.swift"), "desktop/macos/RightOption.swift", "-o", program]);
  const { stdout } = await run(program);
  expect(stdout.trim().split("\n")).toEqual(["alone 1", "again 1", "left 0", "shortcut 0", "click 0", "held 0", "shift 0", "both 0"]);
}, 60_000);

describe("in the app", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-voice1-"));
  afterAll(() => rm(root, { recursive: true, force: true }));
  test("only the page with its token can have something written down", async () => {
    const got: number[] = [];
    const { app, runner } = await createApp({ store: new Store(root), port: 4999, token: "t", factory: () => { throw new Error("no agent needed"); },
      dictation: { async open() {}, async write(recording) { got.push(recording.length); return { text: "写下来了", said: "嗯写下来了" }; }, async polish(said, rules) { return said + "｜" + rules; }, async edit(selection, request) { return selection + "→" + request; }, close() {} } });
    const post = (headers: Record<string, string>) => app.request("http://127.0.0.1:4999/api/dictation", { method: "POST", headers: { host: "127.0.0.1:4999", ...headers }, body: new Uint8Array(5) });
    expect((await post({})).status).toBe(401);
    const login = await app.request("http://127.0.0.1:4999/?token=t", { headers: { host: "127.0.0.1:4999" } });
    const answer = await post({ cookie: login.headers.get("set-cookie")!.split(";")[0], origin: "http://127.0.0.1:4999" });
    expect([answer.status, await answer.json(), got]).toEqual([200, { text: "写下来了", said: "嗯写下来了" }, [5]]);
    // Worded as the chosen polish says, by its id; one that is gone leaves light tidying.
    const call = async (path: string, method: string, body?: object) => {
      const response = await app.request("http://127.0.0.1:4999/api" + path, { method, headers: { host: "127.0.0.1:4999", "content-type": "application/json", cookie: login.headers.get("set-cookie")!.split(";")[0], origin: "http://127.0.0.1:4999" }, body: body && JSON.stringify(body) });
      return response.json();
    };
    const mine = await call("/specs", "POST", { kind: "polish", name: "写成邮件", text: "写成一封短邮件。" });
    expect(await call("/dictation/polish", "POST", { text: "明天开会", polish: mine.id })).toEqual({ text: "明天开会｜写成一封短邮件。" });
    expect(await call("/dictation/polish", "POST", { text: "明天开会", polish: "gone" })).toEqual({ text: "明天开会｜undefined" });
    // The light one asks for nothing beyond what is done anyway, until the user has changed it; it is there to stay.
    expect(await call("/dictation/polish", "POST", { text: "明天开会", polish: "polish-light" })).toEqual({ text: "明天开会｜undefined" });
    await call("/specs/polish-light", "PUT", { name: "轻度整理", text: "保留口头禅。" });
    expect(await call("/dictation/polish", "POST", { text: "明天开会", polish: "polish-light" })).toEqual({ text: "明天开会｜保留口头禅。" });
    expect(await call("/specs/polish-light", "DELETE")).toEqual({ error: "默认的润色不能删除，可以修改" });
    expect(inOrder(await call("/specs", "GET")).map(({ kind, name }) => [kind, name])).toEqual([["polish", "轻度整理"], ["polish", "专业提示词"], ["polish", "分条列清楚"], ["polish", "英文提示词"], ["polish", "写成邮件"]]);
    runner.close();
  });
  test("polishes are kept with the specs and never reach an agent; what the user deleted stays away", async () => {
    const folder = await mkdtemp(join(tmpdir(), "rymoux-voice1-specs-"));
    onTestFinished(() => rm(folder, { recursive: true, force: true }));
    const store = new Store(folder);
    await store.init();
    const style = await saveSpec(store, { name: "写作规范", text: "短句。" }), session = await store.create({ title: "试写" }, "codex");
    session.specs = [style.id, "polish-expert"];
    await store.save(session);
    expect((await activeSpecs(store, session)).map(({ name }) => name)).toEqual(["写作规范"]);
    expect((await listSpecsTool(store, session.id)).specs.map(({ name }) => name)).toEqual(["写作规范"]);
    await expect(readSpecTool(store, { name: "专业提示词" })).rejects.toThrow("没有名为");
    // Changed, it is still a polish, with its text before; the two kinds may share a name.
    expect(await saveSpec(store, { id: "polish-expert", name: "写作规范", text: "改过。" })).toMatchObject({ kind: "polish", text: "改过。", previous: { text: expect.stringContaining("专业名词") } });
    await removeSpec(store, "polish-english");
    await new Store(folder).init();
    expect((await listSpecs(store, "polish")).map(({ id }) => id)).toEqual(["polish-light", "polish-outline", "polish-expert"]);
    // Those who had the polishes before get the light one too, and keep theirs.
    await writeFile(join(folder, "polishes.json"), JSON.stringify((await listSpecs(store, "polish")).slice(1)));
    await new Store(folder).init();
    expect((await listSpecs(store, "polish")).map(({ id }) => id)).toEqual(["polish-light", "polish-outline", "polish-expert"]);
    expect((await listSpecs(store)).map(({ name }) => name)).toEqual(["写作规范"]);
  });
  test("the Mac app says what the microphone is for: without that its page has none", async () => {
    expect(await readFile("desktop/macos/Info.plist", "utf8")).toMatch(/<key>NSMicrophoneUsageDescription<\/key>\s*<string>.+<\/string>/);
  });
  test("the microphone is Codex’s alone", () => {
    expect(Object.keys(agents).filter((id) => agents[id].dictates)).toEqual(["codex"]);
  });
});
