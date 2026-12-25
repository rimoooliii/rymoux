import { writeFileSync } from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";

// The artwork has a 100 px grid margin on each side. Rasterise directly from
// the source. An image embedded inside an SVG was point-sampled at icon sizes.
const source = await loadImage("desktop/macos/AppIcon.png");
const sizes = [256, 224, 192, 160, 144, 128, 120, 112, 96, 84, 80, 72, 64, 60, 56, 48, 44, 40, 36, 32, 28, 24, 20, 16];

function png(size) {
  // Use a power-of-two supersample, then average each 2x2 block in premultiplied
  // alpha. Keep the spiral and rounded exterior smooth on fractional DPI scales.
  let n = size;
  while (n < 824) n *= 2;
  let canvas = createCanvas(n, n);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 100, 100, 824, 824, 0, 0, n, n);
  while (n > size) {
    n /= 2;
    const next = createCanvas(n, n);
    next.getContext("2d").drawImage(canvas, 0, 0, n, n);
    canvas = next;
  }
  return canvas.encodeSync("png");
}

// One PNG per Windows scale in the ICO directory, largest first for Tauri's default window icon.
const directory = Buffer.alloc(6 + 16 * sizes.length);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(sizes.length, 4);
let offset = directory.length;
const frames = sizes.map((size, i) => {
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
