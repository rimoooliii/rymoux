// The app's own nebula for the promotion page: the same renderer (src/web/nebulae/scene.ts) and the same picture, packed
// into one file with its data so that the page also opens from the disk. Chrome cannot read the app's AVIF files, so the picture and
// its stars are here as JPEG, made with sips. Part of the window can be night and the rest day.
// Build: npx vite build -c promo/source/vite.config.ts  →  promo/assets/nebula.js
import { nebulae } from "../../src/web/nebulae/list.js";
import { Scene } from "../../src/web/nebulae/scene.js";
import picture from "./southern.jpg?inline";
import depth from "../../src/web/nebulae/southern-depth.jpg?inline";
import sprites from "./southern-stars.jpg?inline";
import sky from "../../src/web/nebulae/southern.json";

const paper: [number, number, number] = [0xfa / 255, 0xf9 / 255, 0xf5 / 255];
/** From the packed data straight to a bitmap, as the app does it. */
async function load(source: string) {
  const [head, data] = source.split(",");
  return createImageBitmap(new Blob([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], { type: head.slice(5, head.indexOf(";")) }));
}

/** Draws the Southern Ring Nebula into a canvas: night on the left up to `night` (0 to 1 of the width), day after it. */
export async function openSky(canvas: HTMLCanvasElement) {
  const [image, relief, stars] = await Promise.all([picture, depth, sprites].map(load));
  const scene = new Scene(canvas, { ...(sky as { stars: number[][]; width: number; height: number }), image, depth: relief, sprites: stars }, nebulae.find(({ id }) => id === "southern")!);
  const gl = canvas.getContext("webgl2")!;
  return (width: number, height: number, time: number, night: number, quiet: number) => {
    const scale = Math.min(devicePixelRatio, 2), across = Math.round(width * scale), high = Math.round(height * scale), edge = Math.round(across * night);
    if (canvas.width !== across || canvas.height !== high) { canvas.width = across; canvas.height = high; }
    gl.enable(gl.SCISSOR_TEST);
    for (const [dark, from, to] of [[true, 0, edge], [false, edge, across]] as const) {
      if (to <= from) continue;
      gl.scissor(from, 0, to - from, high);
      scene.draw({ width, height, scale, dark, paper, quiet }, time);
    }
    gl.disable(gl.SCISSOR_TEST);
  };
}
