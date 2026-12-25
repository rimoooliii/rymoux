// node --import tsx scripts/windows-sky.mjs <folder> [id ...]
// Inputs are the publication JPEGs named by ESA/ESO id, or lossless <id>.tif.png
// exports of the full-size TIFFs. Only the generated assets ship with the app.
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { flowMap } from "./sky-flow.mjs";
import { sky } from "../src/system/sky.ts";

const [, , input, ...ids] = process.argv;
const output = "desktop/windows/sky";
mkdirSync(output, { recursive: true });
async function original(url, hole = false) {
  const path = join(input, url.split("/").at(-2));
  const image = await loadImage(path + (existsSync(path + ".tif.png") ? ".tif.png" : ".jpg"));
  // Exclude the caption below the Event Horizon Telescope image.
  const [x, w, h] = hole ? [.16 * image.width, .68 * image.width, .892 * image.height] : [0, image.width, image.height];
  const width = Math.min(3400, Math.round(w)), height = Math.round(width * h / w);
  const canvas = createCanvas(width, height), ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, x, 0, w, h, 0, 0, width, height);
  return canvas;
}

function separate(canvas, atlas) {
  const { width: w, height: h } = canvas, ctx = canvas.getContext("2d");
  const pixels = ctx.getImageData(0, 0, w, h), rgb = pixels.data, lum = new Uint8Array(w*h);
  for (let i = 0; i < lum.length; i++) lum[i] = (rgb[4*i] + 2*rgb[4*i+1] + rgb[4*i+2]) >> 2;
  const peaks = [];
  for (let y = 8; y < h-8; y++) for (let x = 8; x < w-8; x++) {
    const p = y*w+x, v = lum[p];
    if (v < 112 || v <= lum[p-1] || v < lum[p+1] || v <= lum[p-w] || v < lum[p+w]) continue;
    const edge = Math.max(lum[p+6],lum[p-6],lum[p-6*w],lum[p+6*w]);
    if (v - edge > 58) peaks.push({ x, y, p, score: v - edge + .4 * (lum[p+w]+lum[p-w]+lum[p-1]+lum[p+1]) });
  }
  peaks.sort((a,b) => b.score - a.score);
  const tile = 128, sheet = atlas.getContext("2d"), used = new Uint8Array(w*h);
  const stars = [], mounts = [];
  for (const {x,y,p} of peaks) {
    if (stars.length === 5000) break;
    if (used[p]) continue;
    const cut = mounts.length < 24 && lum[p] > 220 && x >= 64 && x < w-64 && y >= 64 && y < h-64 &&
      mounts.every(([u,v]) => (x-u)**2 + (y-v)**2 > 4096);
    const bg = [0,1,2].map(c => (rgb[4*(p+6)+c]+rgb[4*(p-6)+c]+rgb[4*(p-6*w)+c]+rgb[4*(p+6*w)+c])/4);
    const color = bg.map((v,c) => Math.max(0,rgb[4*p+c]-v)/255);
    const index = cut ? mounts.length : -1;
    if (cut) {
      const patch = ctx.getImageData(x-64,y-64,tile,tile);
      // Separate the diffraction pattern from the local sky, keeping its colour.
      for (let i=0; i<patch.data.length; i+=4) {
        for (let c=0; c<3; c++) patch.data[i+c] -= bg[c];
      }
      sheet.putImageData(patch, index%6*tile, Math.floor(index/6)*tile);
      mounts.push([x,y]);
    }
    // Leave faint surrounding filaments intact. A small star only gives up its own core.
    const r = cut ? 4 : lum[p] > 195 ? 2 : 1;
    for (let j=-r; j<=r; j++) for (let i=-r; i<=r; i++) {
      const q=p+j*w+i;
      if (i*i+j*j>r*r || lum[q]<lum[p]*.58) continue;
      used[q]=1;
      for (let c=0; c<3; c++) rgb[4*q+c] = Math.min(rgb[4*q+c], bg[c]);
    }
    const star = [(x+.5)/w,(y+.5)/h,r/w,...color];
    if (cut) star.push(index,64/w);
    stars.push(star.map(n=>Number(n.toFixed(6))));
  }
  ctx.putImageData(pixels,0,0);
  return stars;
}

for (const entry of sky) {
  if (ids.length && !ids.includes(entry.id)) continue;
  const photo = await original(entry.source, !!entry.hole), {width,height}=photo;
  const atlas = createCanvas(768,512), stars = separate(entry.sky ? await original(entry.sky.source) : photo, atlas);
  const relief = createCanvas(Math.round(width/8), Math.round(height/8)), ctx=relief.getContext("2d");
  ctx.imageSmoothingQuality="high";
  ctx.drawImage(photo,0,0,relief.width,relief.height);
  const depth = ctx.getImageData(0,0,relief.width,relief.height);
  for(let i=0; i<depth.data.length; i+=4) {
    const d=depth.data;
    d[i]=d[i+1]=d[i+2]=(d[i]+2*d[i+1]+d[i+2])/4;
  }
  ctx.putImageData(depth,0,0);
  const save=(suffix,data)=>writeFileSync(join(output,entry.id+suffix),data);
  save("-field.png", await flowMap(relief.encodeSync("webp",90)));
  save("-stars.webp",atlas.encodeSync("webp",93));
  save(".avif",photo.encodeSync("avif",{quality:86,speed:8,threads:6}));
  save(".json",JSON.stringify({width,height,stars}));
  console.log(entry.id,width,height,stars.length);
}
