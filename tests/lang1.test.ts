// LANG1 (0.5.35): changing the interface language makes the Mac app's menus again. Its own Swift code is run for that:
// a menu that still hung in the menu bar being replaced once ended the app at the first change.
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, onTestFinished, test } from "vitest";

const run = promisify(execFile);
test("the menus are made again in each language, as often as it changes, with Mya's part whole", async () => {
  const folder = await mkdtemp(join(tmpdir(), "rymoux-lang1-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, "main.swift"), `import AppKit
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
MainActor.assumeIsolated {
    let companion = Companion()
    for language in ["zh", "en", "zh", "en"] {
        // Held in memory only: the test leaves nothing among the user's preferences.
        UserDefaults.standard.setVolatileDomain(["interfaceLanguage": language, "MyaVisible": false], forName: UserDefaults.argumentDomain)
        let view = NSMenu(title: "View"), holder = NSMenuItem(), bar = NSMenu()
        companion.install(in: view)
        holder.submenu = view; bar.addItem(holder); app.mainMenu = bar
        print(([language] + view.items.map(\\.title) + (view.items.last?.submenu?.items.map(\\.title) ?? [])).filter { !$0.isEmpty }.joined(separator: "|"))
    }
}
`);
  const program = join(folder, "rymoux-lang1");
  await run("xcrun", ["swiftc", "-target", (process.arch === "arm64" ? "arm64" : "x86_64") + "-apple-macos13.0", "-enable-bare-slash-regex", "-Onone", join(folder, "main.swift"),
    ...["Companion", "Language", "Variant"].map((name) => `desktop/macos/${name}.swift`), "-o", program]);
  const { stdout } = await run(program);
  const zh = "zh|显示 Mya|Mya 选项|窗口置顶|鼠标穿透|小|中|大|放大|缩小|移回右下角", en = "en|Show Mya|Mya options|Keep in front|Let clicks through|Small|Medium|Large|Larger|Smaller|Back to the lower right";
  expect(stdout.trim().split("\n")).toEqual([zh, en, zh, en]);
}, 60_000);
