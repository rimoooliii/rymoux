// FLOAT1: dictation in other programs. Exchanging a text in someone else's field touches that text and nothing else; the
// Mac app's own code is run for it, on a stand-in for the field. The content is made up.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, onTestFinished, test } from "vitest";
import { Dictation } from "../src/server/dictation.js";
import { createApp } from "../src/server/index.js";
import { Store } from "../src/server/store.js";

test("a text is exchanged where it stands, and left alone once it is the user's or the program does not play along", async () => {
  const folder = await mkdtemp(join(tmpdir(), "rymoux-float1-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, "main.swift"), `import AppKit
/// A program's field. "slow": what is asked of it happens a moment after it has said yes, as in Chromium.
@MainActor final class Stand: TextField {
    private var words: NSString?, at: NSRange?
    var deaf = false, stubborn = false, slow = false, curly = false, pasted = 0
    init(_ text: String?, caret: Int? = nil) { words = text as NSString?; at = text.map { NSRange(location: caret ?? ($0 as NSString).length, length: 0) } }
    var text: String? { words as String? }
    var marked: NSRange? { at }
    /// How often it was asked, and how long each answer takes: a busy program is slow with everything.
    var asked = 0, slowness = 0.0
    func read() async -> (text: String?, marked: NSRange?) { asked += 1; if slowness > 0 { try? await Task.sleep(nanoseconds: UInt64(slowness * 1e9)) }; return (text, marked) }
    private func later(_ act: @escaping @MainActor () -> Void) { if slow { Task { try? await Task.sleep(nanoseconds: 180_000_000); act() } } else { act() } }
    func mark(_ range: NSRange) async -> Bool { later { if !self.deaf { self.at = range } }; return true }
    func paste(_ new: String) async -> Bool {
        pasted += 1
        later {
            guard !self.stubborn, let old = self.words, let at = self.at else { return }
            let put = self.curly ? new.replacingOccurrences(of: "- ", with: "• ") : new
            self.words = old.replacingCharacters(in: at, with: put) as NSString
            self.at = NSRange(location: at.location + (put as NSString).length, length: 0)
        }
        return true
    }
    func type(_ text: String) { words = ((words! as String) + text) as NSString; at = NSRange(location: words!.length, length: 0) }
}
@MainActor func run() async {
    func tell(_ name: String, _ field: Stand, _ old: String, _ new: String) async {
        let done = await Written(in: field, marked: old, start: nil).exchange(for: new)
        print(name, done, field.text ?? "-", field.pasted, field.marked.map { "\\($0.location)+\\($0.length)" } ?? "-", separator: "|")
    }
    await tell("end", Stand("你好。嗯三点开会。"), "嗯三点开会。", "三点开会。")
    await tell("middle", Stand("前面😀三点开会。后面", caret: 9), "三点开会。", "3 点开会。")
    await tell("twice", Stand("好的。好的。再说", caret: 3), "好的。", "行。")
    await tell("twice, unclear", Stand("好的。好的。再说", caret: 8), "好的。", "行。")
    await tell("once, caret elsewhere", Stand("三点开会。谢谢", caret: 0), "三点开会。", "四点开会。")
    await tell("edited", Stand("四点开会。"), "三点开会。", "五点开会。")
    await tell("says nothing", Stand(nil), "三点", "四点")
    let slow = Stand("各位：三点开会。"); slow.slow = true; await tell("slow", slow, "三点开会。", "四点开会。")
    let deaf = Stand("三点开会。谢谢", caret: 2); deaf.deaf = true; await tell("does not mark", deaf, "三点开会。", "四点")
    let stubborn = Stand("三点开会。谢谢", caret: 7); stubborn.stubborn = true; await tell("does not take it", stubborn, "三点开会。", "四点")
    // A whole recording: pieces, polished, back and forth, in a program that puts it in its own way.
    let field = Stand("各位："); field.slow = true; field.curly = true
    let words = Written(in: field, marked: "", start: 3)
    _ = await words.add("先改标题，"); try? await Task.sleep(nanoseconds: 250_000_000); _ = await words.add("再跑测试。"); try? await Task.sleep(nanoseconds: 250_000_000); print("pieces", field.text!, separator: "|")
    print("polished", await words.exchange(for: "- 改标题 - 跑测试"), field.text!, words.text, separator: "|")
    print("back", await words.exchange(for: "先改标题，再跑测试。"), field.text!, separator: "|")
    // Taken away, and back to where it was; not once something else was written.
    print("gone", await words.exchange(for: ""), field.text!, separator: "|")
    _ = await field.mark(NSRange(location: 0, length: 0)); try? await Task.sleep(nanoseconds: 200_000_000)
    print("there again", await words.exchange(for: "先改标题，再跑测试。"), field.text!, separator: "|")
    _ = await words.exchange(for: ""); field.type("算了"); print("too late", await words.exchange(for: "先改标题，再跑测试。"), field.text!, separator: "|")
    // Put in with signs of its own, it is still known from where it began; with other words in it, it is not.
    let list = Stand("清单：甲"); list.curly = true
    let items = Written(in: list, marked: "", start: 4); _ = await items.add("- 买菜 - 做饭"); print("own signs", await items.exchange(for: "买菜，做饭。"), list.text!, separator: "|")
    let mixed = Stand("清单："); mixed.curly = true
    let others = Written(in: mixed, marked: "", start: 3); _ = await others.add("- 买菜"); mixed.type("和米"); print("own words", await others.exchange(for: "买菜。"), mixed.text!, separator: "|")
    // While the user speaks a busy program is asked nothing, and the next words do not wait for it.
    let busy = Stand("各位："); busy.slowness = 0.4
    let spoken = Written(in: busy, marked: "", start: 3), from = Date()
    for piece in ["一。", "二。", "三。", "四。", "五。"] { _ = await spoken.add(piece) }
    print("five pieces", busy.asked, Date().timeIntervalSince(from) < 0.1, busy.text!, separator: "|")
    exit(0)
}
Task { @MainActor in await run() }
RunLoop.main.run()
`);
  const program = join(folder, "rymoux-float1"), run = promisify(execFile);
  await run("xcrun", ["swiftc", "-target", (process.arch === "arm64" ? "arm64" : "x86_64") + "-apple-macos13.0", "-Onone", join(folder, "main.swift"), "desktop/macos/OtherField.swift", "-o", program]);
  const { stdout } = await run(program);
  expect(stdout.trim().split("\n")).toEqual([
    "end|true|你好。三点开会。|1|8+0", "middle|true|前面😀3 点开会。后面|1|10+0", "twice|true|行。好的。再说|1|2+0", "twice, unclear|false|好的。好的。再说|0|8+0",
    "once, caret elsewhere|true|四点开会。谢谢|1|5+0", "edited|false|四点开会。|0|5+0", "says nothing|false|-|0|-", "slow|true|各位：四点开会。|1|8+0",
    // Nothing is left marked where it did not work: the next key would take its place.
    "does not mark|false|三点开会。谢谢|0|2+0", "does not take it|false|三点开会。谢谢|1|7+0",
    "pieces|各位：先改标题，再跑测试。", "polished|true|各位：• 改标题 • 跑测试|• 改标题 • 跑测试", "back|true|各位：先改标题，再跑测试。",
    "gone|true|各位：", "there again|true|各位：先改标题，再跑测试。", "too late|false|各位：算了",
    "own signs|true|清单：甲买菜，做饭。", "own words|false|清单：• 买菜和米", "five pieces|0|true|各位：一。二。三。四。五。"]);
}, 60_000);

test("what was marked goes to the hidden session with the request, as material; no change and nothing left are told apart", async () => {
  const given: string[] = [], answers = [" 麻烦看一下。\n", "<none>", "<empty>"];
  const dictation = new Dictation((emit) => ({ alive: true, async listen() { return "s"; }, kill() {},
    async hear(_id, said) { if ("text" in said) given.push(said.text); emit({ type: "text", text: answers.shift()! }); return "end_turn"; } }));
  try {
    expect([await dictation.edit("改改吧。", "客气一点"), await dictation.edit("改改吧。", "今天几号"), await dictation.edit("改改吧。", "删掉")]).toEqual(["麻烦看一下。", null, ""]);
    expect(given[0]).toBe("<selection>\n改改吧。\n</selection>\n<request>\n客气一点\n</request>");
  } finally { dictation.close(); }
});

test("the small window's page needs no sign-in, what it asks for does; the key is listened for elsewhere only when switched on", async () => {
  const root = await mkdtemp(join(tmpdir(), "rymoux-float1-app-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const { app, runner } = await createApp({ store: new Store(root), port: 4999, token: "t", factory: () => { throw new Error("no agent needed"); },
    dictation: { async open() {}, async write() { return { text: "" }; }, async polish(said) { return said; }, async edit(selection, request) { return selection + "→" + request; }, close() {} } });
  const ask = (cookie?: string) => app.request("http://127.0.0.1:4999/api/dictation/edit", { method: "POST", headers: { host: "127.0.0.1:4999", "content-type": "application/json", ...(cookie && { cookie }) }, body: JSON.stringify({ selection: "三点", request: "改成四点" }) });
  expect((await ask()).status).toBe(401);
  const login = await app.request("http://127.0.0.1:4999/?token=t", { headers: { host: "127.0.0.1:4999" } });
  expect(await (await ask(login.headers.get("set-cookie")!.split(";")[0])).json()).toEqual({ text: "三点→改成四点" });
  runner.close();
  const swift = await readFile("desktop/macos/DictationFloat.swift", "utf8");
  expect(swift).toContain("guard on, let origin else { return close() }");
  expect(swift.match(/RightOption\(elsewhere: true\)/g)).toHaveLength(1);
});
