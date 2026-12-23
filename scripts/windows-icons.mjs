import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

// Package the same artwork without the macOS icon grid's 100px optical margin.
const dir = mkdtempSync(join(tmpdir(), "rymoux-icons-"));
const source = readFileSync("desktop/macos/AppIcon.png").toString("base64");
const sizes = [16, 20, 24, 28, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128, 256];
try {
  const input = join(dir, "icon.svg");
  writeFileSync(input, '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="824" height="824" viewBox="100 100 824 824"><image width="1024" height="1024" xlink:href="data:image/png;base64,' + source + '"/></svg>');
  execFileSync(process.execPath, ["node_modules/@tauri-apps/cli/tauri.js", "icon", input, "-o", dir, ...[...sizes, 512].flatMap(size => ["-p", String(size)])]);
  const png = size => readFileSync(join(dir, size + "x" + size + ".png"));
  // One PNG per Windows scale in the ICO directory, largest first for Tauri's default window icon.
  const directory = Buffer.alloc(6 + 16 * sizes.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sizes.length, 4);
  let offset = directory.length;
  const frames = sizes.reverse().map((size, i) => {
    const frame = png(size), at = 6 + 16 * i;
    directory[at] = directory[at + 1] = size % 256;
    directory.writeUInt16LE(1, at + 4);
    directory.writeUInt16LE(32, at + 6);
    directory.writeUInt32LE(frame.length, at + 8);
    directory.writeUInt32LE(offset, at + 12);
    offset += frame.length;
    return frame;
  });
  writeFileSync("desktop/windows/icons/icon.ico", Buffer.concat([directory, ...frames]));
  writeFileSync("desktop/windows/icons/icon.png", png(512));
  writeFileSync("desktop/windows/icons/tray.png", png(40));
} finally { rmSync(dir, { recursive: true }); }
