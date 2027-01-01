import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { expect, test } from "vitest";
import { remove, repository } from "./here.js";

test("closing waits for the page's save and reports only that request's outcome to the window", async () => {
  const calls: { button: string; request: number }[] = [];
  const page = Object.assign(new EventTarget(), {
    __TAURI_INTERNALS__: { invoke(name: string, args: typeof calls[number]) {
      expect(name).toBe("window_button");
      calls.push(args);
    } },
  });
  Object.assign(page, { top: page });
  const root = { inert: false };
  runInNewContext(readFileSync("desktop/windows/shell/page.js", "utf8"), {
    window: page, Event, CustomEvent, AbortController, document: { readyState: "loading", addEventListener() {}, getElementById: () => root },
  });
  const { __rymouxQuit: quit, __rymouxCancelQuit: cancel } = page as typeof page & { __rymouxQuit(request: number): Promise<void>; __rymouxCancelQuit(): void };
  await quit(1); // Editor never loaded.
  let release = () => {};
  let save = new Promise<void>(done => { release = done; });
  page.addEventListener("rymoux:before-quit", event => { (event as CustomEvent).detail.wait.push(save); });
  const closing = quit(2);
  await Promise.resolve();
  expect(root.inert).toBe(true);
  expect(calls).toEqual([{ button: "saved", request: 1 }]);
  release();
  await closing;
  save = Promise.reject(new Error("conflict"));
  await quit(3);
  expect(root.inert).toBe(false);
  save = Promise.resolve();
  await quit(4);
  expect(calls.slice(1)).toEqual([{ button: "saved", request: 2 }, { button: "unsaved", request: 3 }, { button: "saved", request: 4 }]);
  save = new Promise<void>(done => { release = done; });
  const late = quit(5);
  cancel();
  expect(root.inert).toBe(false);
  save = Promise.resolve();
  await quit(6);
  release();
  await late;
  expect(calls.slice(4)).toEqual([{ button: "saved", request: 6 }]);
});

test("only the main window receives the desktop bridge and its commands", () => {
  const page = new EventTarget();
  Object.assign(page, { top: page });
  runInNewContext(readFileSync("desktop/windows/shell/page.js", "utf8"), {
    window: page, document: { readyState: "loading", addEventListener() {} },
  });
  const bridge = (page as EventTarget & { webkit: { messageHandlers: object } }).webkit;
  expect(Object.keys(bridge.messageHandlers).sort()).toEqual(["chooseWorkspace", "droppedFiles", "language"]);

  const folder = "desktop/windows/capabilities";
  expect(readdirSync(folder).filter(name => /\.(json|toml)$/.test(name))).toEqual(["page.json"]);
  const access = JSON.parse(readFileSync(folder + "/page.json", "utf8"));
  expect(access.windows).toEqual(["main"]);
  expect(access.permissions.sort()).toEqual(["allow-choose-workspace", "allow-drag-header", "allow-language", "allow-shortcuts", "allow-window-button", "allow-zoom"]);
});

test("the package check rejects retired window assets and commands without flagging syntax highlighting", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rymoux-payload-"));
  const check = (path: string) => execFileSync(process.execPath, [repository("scripts/check-windows-payload.mjs"), path], { stdio: "pipe" });
  try {
    const entry = join(dir, "index-sample.js");
    await writeFile(entry, 'const keywords = "companion constructor";');
    check(dir);
    await writeFile(entry, 'window.addEventListener("rymoux:companion", update);');
    expect(() => check(dir)).toThrow("Unexpected desktop component");
    await writeFile(entry, "");
    await writeFile(join(dir, "companion.html"), "");
    expect(() => check(dir)).toThrow("Unexpected desktop component");
    const exe = join(dir, "program.exe");
    for (const bytes of [Buffer.from("resize_mya"), Buffer.from("mya_visible", "utf16le"), Buffer.from("allow-companion"), Buffer.from("watchCompanion", "utf16le"),
      Buffer.concat([Buffer.from([1]), Buffer.from("companion/desktop.html", "utf16le")])]) {
      await writeFile(exe, bytes);
      expect(() => check(exe)).toThrow("Unexpected window commands");
    }
  } finally {
    await remove(dir);
  }
});

test("Windows icons include native taskbar and notification sizes at common display scales", () => {
  const ico = readFileSync("desktop/windows/icons/icon.ico");
  const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + i * 16] || 256);
  expect(sizes).toEqual(expect.arrayContaining([16, 20, 24, 32, 36, 40, 48, 60, 64, 72, 84, 96, 120, 144, 192, 256]));
  for (const [i, size] of sizes.entries()) {
    const offset = ico.readUInt32LE(6 + 16*i + 12);
    expect(ico.readUInt32BE(offset + 16)).toBe(size);
    expect(ico.readUInt32BE(offset + 20)).toBe(size);
  }
  expect(readFileSync("desktop/windows/icons/tray.png").readUInt32BE(16)).toBe(40);
});
