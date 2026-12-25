import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, test } from "vitest";

test("Mya coalesces wheel events, keeps fractional input during IPC and saves only at gesture end", async () => {
  const events: Record<string, (event: object) => void> = {};
  const frames: (() => Promise<void>)[] = [];
  const calls: { factor: number; finish: boolean }[] = [];
  let end: () => void, release: () => void;
  runInNewContext(readFileSync("desktop/windows/shell/mya.js", "utf8"), {
    window: { __TAURI_INTERNALS__: { invoke: (name: string, args: typeof calls[number]) => {
      expect(name).toBe("mya_scale");
      calls.push(args);
      return new Promise<void>(done => { release = done; });
    } } },
    addEventListener: (name: string, callback: (event: object) => void) => { events[name] = callback; },
    requestAnimationFrame: (fn: () => Promise<void>) => frames.push(fn),
    setTimeout: (fn: () => void) => { end = fn; }, clearTimeout() {},
  });
  const wheel = () => events.wheel({ preventDefault() {}, deltaY: -0.75 });
  wheel(); wheel();
  expect(frames).toHaveLength(1);
  const started = frames.shift()!();
  wheel(); wheel();
  expect(frames).toHaveLength(0);
  release!(); await started;
  end!();
  const last = frames.shift()!();
  release!(); await last;
  expect(calls.map(call => call.finish)).toEqual([false, true]);
  expect(calls[0].factor * calls[1].factor).toBeCloseTo(Math.exp(3 * 0.0008), 10);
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
