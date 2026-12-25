// Prepares the nebulae behind a new conversation from the images ESA/Hubble and ESA/Webb publish:
//   node --import tsx scripts/nebulae.ts <folder of originals> [id …]
// For each entry of src/web/nebulae/list.ts it reads <folder>/<id>.jpg and writes, next to the list,
//   <id>.avif        the picture without its stars (what was behind each one is filled in from around it), as fine as the
//                    original allows; written by sips, so this script runs on a Mac
//   <id>-depth.jpg   how near each part is taken to be (white is near), from its brightness and colour
//   <id>-stars.avif  the brightest stars, cut out with their spikes
//   <id>.json        every star: place, size, colour, and where the brightest are in the cut-outs
// Hue and shape stay those of the original. The app only reads these files; nothing is fetched when it runs.
import { execFile } from "node:child_process";
import { readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";
import { webkit } from "playwright";
import { nebulae } from "../src/web/nebulae/list.js";

/** `every`: all stars leave the picture, for one that lies on the bare page by day. The stars are looked for at `width`; the picture itself is kept at `fine`, or as the original is. */
interface Recipe { crop?: [number, number, number, number]; width: number; fine: number; quality: number; black: number; star: number; warm: number; rise: number; light: number; spikes: number[]; core: number; halo: number; every?: boolean; sky?: Partial<Recipe> }
export interface Prepared { image: string; depth: string; sprites: string; stars: number[][]; width: number; height: number }

/** Runs in the page: only there is a decoder and an encoder at hand. */
async function prepare(source: string, recipe: Recipe): Promise<Prepared> {
  const picture = new Image();
  picture.src = source;
  await picture.decode();
  const [cx, cy, cw, ch] = recipe.crop ?? [0, 0, 1, 1];
  const width = recipe.width, height = Math.round(width * (ch * picture.height) / (cw * picture.width)), size = width * height;
  const canvas = (w: number, h: number) => { const node = document.createElement("canvas"); node.width = w; node.height = h; return node.getContext("2d", { willReadFrequently: true })!; };
  const context = canvas(width, height);
  context.imageSmoothingQuality = "high";
  context.drawImage(picture, cx * picture.width, cy * picture.height, cw * picture.width, ch * picture.height, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height).data;
  const planes = [0, 1, 2].map((channel) => Float32Array.from({ length: size }, (_, i) => pixels[i * 4 + channel] / 255));
  const lum = Float32Array.from({ length: size }, (_, i) => Math.max(planes[0][i], planes[1][i], planes[2][i]));

  // The smallest (or largest) value within r of each point, in two passes.
  const extreme = (from: Float32Array, r: number, pick: (...values: number[]) => number) => {
    const across = new Float32Array(size), out = new Float32Array(size);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let value = from[y * width + x];
      for (let d = Math.max(0, x - r); d <= Math.min(width - 1, x + r); d++) value = pick(value, from[y * width + d]);
      across[y * width + x] = value;
    }
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let value = across[y * width + x];
      for (let d = Math.max(0, y - r); d <= Math.min(height - 1, y + r); d++) value = pick(value, across[d * width + x]);
      out[y * width + x] = value;
    }
    return out;
  };
  const opened = (r: number) => extreme(extreme(lum, r, Math.min), r, Math.max);
  const blur = (from: Float32Array, r: number) => {
    let current = from;
    for (let pass = 0; pass < 3; pass++) for (const across of [true, false]) {
      const next = new Float32Array(size), lines = across ? height : width, length = across ? width : height, step = across ? 1 : width, stride = across ? width : 1;
      for (let line = 0; line < lines; line++) {
        const at = (i: number) => current[line * stride + Math.max(0, Math.min(length - 1, i)) * step];
        let sum = 0;
        for (let i = -r; i <= r; i++) sum += at(i);
        for (let i = 0; i < length; i++) { next[line * stride + i * step] = sum / (2 * r + 1); sum += at(i + r + 1) - at(i - r); }
      }
      current = next;
    }
    return current;
  };

  // A star stands out from what is around it and is narrower than the gas.
  const near = opened(Math.round(width / 500));
  const wide = opened(Math.round(width / 100));
  const small = lum.map((value, i) => value - near[i]), flare = lum.map((value, i) => value - wide[i]);
  const owner = new Int32Array(size), groups: number[][] = [], bright = new Set<number>();
  const order = Array.from({ length: size }, (_, i) => i);
  // The bright ones first: a round core, as far as its light falls off, and the straight spikes the telescope's mirror
  // gives it. Only those lines are followed, so the gas around the star stays in the picture.
  const at = (x: number, y: number) => lum[Math.max(0, Math.min(height - 1, Math.round(y))) * width + Math.max(0, Math.min(width - 1, Math.round(x)))];
  const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1];
  const ring = (x: number, y: number, r: number) => middle(Array.from({ length: 32 }, (_, i) => at(x + r * Math.cos(i * Math.PI / 16), y + r * Math.sin(i * Math.PI / 16))));
  // Their middle is white, where bright gas keeps its colour.
  const white = Float32Array.from({ length: size }, (_, i) => Math.min(planes[0][i], planes[1][i], planes[2][i]));
  const claimed = new Uint8Array(size), unit = width / 2200;
  const middles: { patch: number[]; wideness: number }[] = [];
  for (const seed of order.filter((i) => lum[i] > 0.93 && (white[i] > recipe.core && (small[i] > 0.2 || flare[i] > 0.35) || small[i] > 0.62 + (recipe.core - 0.72))).sort((a, b) => white[b] - white[a])) {
    if (claimed[seed]) continue;
    // The middle of the saturated patch.
    const patch = [seed];
    claimed[seed] = 1;
    for (let head = 0; head < patch.length; head++) for (const step of [1, -1, width, -width]) {
      const next = patch[head] + step;
      if (next >= 0 && next < size && !claimed[next] && (white[next] > 0.66 && flare[next] > 0.2 || small[next] > 0.55)) { claimed[next] = 1; patch.push(next); }
    }
    middles.push({ patch, wideness: Math.sqrt(patch.length / Math.PI) });
  }
  // The largest first: its spikes run through the smaller stars beside it, not the other way round.
  for (const { patch, wideness } of middles.sort((a, b) => b.wideness - a.wideness)) {
    if (wideness < 1.5 * unit || wideness > 26 * unit) continue;
    const sx = patch.reduce((sum, i) => sum + i % width, 0) / patch.length, sy = patch.reduce((sum, i) => sum + Math.floor(i / width), 0) / patch.length;
    if (Math.max(...patch.map((i) => Math.hypot(i % width - sx, Math.floor(i / width) - sy))) > wideness * 6) continue;
    let core = wideness;
    const limit = wideness * recipe.halo + 3 * unit, behind = ring(sx, sy, limit * 1.4);
    // Against empty sky the whole glow belongs to the star, down to the level of the sky.
    while (core < limit && ring(sx, sy, core) - (recipe.halo > 2 ? behind : ring(sx, sy, core * 1.5 + 3)) > 0.03) core++;
    core = core * 1.2 + 2;
    const number = groups.length + 1, group: number[] = [];
    const claim = (x: number, y: number) => {
      const i = Math.round(y) * width + Math.round(x);
      if (x < 0 || y < 0 || x > width - 1 || y > height - 1 || owner[i]) return;
      owner[i] = number; claimed[i] = 1; group.push(i);
    };
    for (let y = Math.floor(sy - core); y <= sy + core; y++) for (let x = Math.floor(sx - core); x <= sx + core; x++) if (Math.hypot(x - sx, y - sy) <= core) claim(x, y);
    for (const angle of recipe.spikes.flatMap((degrees) => [degrees, degrees + 180])) {
      const dx = Math.cos(angle * Math.PI / 180), dy = -Math.sin(angle * Math.PI / 180);
      let faint = 0;
      const length = wideness * 18;
      for (let far = core * 0.8; far < length && faint < 9 * unit; far += 0.7) {
        const thick = Math.max(1.5, core * 0.3 * (1 - far / length)), x = sx + dx * far, y = sy + dy * far, side = thick * 2 + 3;
        const line = Math.max(at(x, y), at(x - dy, y + dx), at(x + dy, y - dx)), one = [1, 1.7].map((times) => at(x - dy * side * times, y + dx * side * times)), other = [1, 1.7].map((times) => at(x + dy * side * times, y - dx * side * times));
        // It has to stand out by more than the gas on either side varies.
        const rough = Math.max(...one, ...other) - Math.min(...one, ...other);
        faint = line - Math.max(...one, ...other) > 0.02 + rough * 0.6 ? 0 : faint + 0.7;
        for (let across = -thick; across <= thick; across += 0.7) claim(x - dy * across, y + dx * across);
      }
    }
    group.unshift(Math.round(sy) * width + Math.round(sx));
    bright.add(number);
    groups.push(group);
  }
  // Stars with a wide glow of their own: taken whole where the glow is round, which gas never is.
  if (recipe.halo > 2) {
    for (const seed of order.filter((i) => flare[i] > 0.3).sort((a, b) => flare[b] - flare[a])) {
      if (owner[seed]) continue;
      const limit = width / 60, group = [seed], sx = seed % width, sy = (seed - sx) / width, seen = new Set(group);
      let reach = 0;
      for (let head = 0; head < group.length; head++) for (const step of [1, -1, width, -width]) {
        const next = group[head] + step, far = Math.hypot(next % width - sx, Math.floor(next / width) - sy);
        if (next < 0 || next >= size || seen.has(next) || owner[next] || far > limit || flare[next] < 0.035) continue;
        seen.add(next); group.push(next); reach = Math.max(reach, far);
      }
      if (reach > limit * 0.96 || group.length < Math.PI * reach * reach * 0.45) continue;
      for (const i of group) owner[i] = groups.length + 1;
      groups.push(group);
      bright.add(groups.length);
    }
  }
  // Then all the others: a small spot around each peak.
  for (const seed of order.filter((i) => small[i] > recipe.star).sort((a, b) => small[b] - small[a])) {
    if (owner[seed]) continue;
    const limit = width / 200, faint = Math.max(recipe.star * 0.3, small[seed] * (recipe.every ? 0.07 : 0.14)), group = [seed], number = groups.length + 1, sx = seed % width, sy = (seed - sx) / width;
    owner[seed] = number;
    for (let head = 0; head < group.length; head++) {
      const from = group[head], x = from % width, y = (from - x) / width;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, next = ny * width + nx;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || owner[next] || Math.hypot(nx - sx, ny - sy) > limit || small[next] < faint) continue;
        owner[next] = number; group.push(next);
      }
    }
    // A star is small and round. What goes on beyond that is a thread of gas; a star on top of one keeps its core.
    const radius = 4 * unit, outside = group.filter((i) => Math.hypot(i % width - sx, Math.floor(i / width) - sy) > radius);
    if (outside.length > group.length * 0.3) {
      const sharp = small[seed] > recipe.star * 2.2;
      for (const i of sharp ? outside : group) owner[i] = 0;
      if (!sharp) continue;
      const far = new Set(outside);
      groups.push(group.filter((i) => !far.has(i)));
    } else groups.push(group);
  }
  // Only these leave the picture: the brightest, each cut out whole, and the many small ones, each a few points wide. All
  // others stay where they are, so that the gas between the stars keeps its own detail.
  const light = (group: number[]) => group.reduce((sum, i) => sum + flare[i], 0);
  // A star's light is gathered in its middle; a knot of gas or a cluster is as bright further out. (Stars measure 0.38 and
  // more, what was taken for one by mistake 0.30 and less.)
  const gathered = (group: number[]) => {
    const cx = group[0] % width, cy = Math.floor(group[0] / width), near = Math.sqrt(group.length / Math.PI) * 0.45;
    return light(group.filter((i) => Math.hypot(i % width - cx, Math.floor(i / width) - cy) < near)) / light(group);
  };
  const numbered = groups.map((group, index) => ({ group, number: index + 1, light: light(group) })).sort((a, b) => b.light - a.light);
  const real = numbered.filter(({ number, group }) => bright.has(number) && gathered(group) > 0.34), cuts = new Set(real.slice(0, recipe.every ? 88 : 24).map(({ number }) => number));
  const taken = [...recipe.every ? real : real.slice(0, 24), ...numbered.filter(({ number }) => !bright.has(number)).slice(0, recipe.every ? 9000 : 4500)];
  let hole = new Uint8Array(size);
  for (const { group } of taken) for (const i of group) hole[i] = 1;
  for (let grow = 0; grow < (recipe.every ? 2 : 1); grow++) {
    const next = hole.slice();
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (!hole[i] && (hole[i - 1] || hole[i + 1] || hole[i - width] || hole[i + width])) next[i] = 1;
    }
    hole = next;
  }

  // Fill each hole from coarser and coarser averages of what is around it.
  const fill = (plane: Float32Array) => {
    type Level = { w: number; h: number; value: Float32Array; weight: Float32Array };
    const levels: Level[] = [{ w: width, h: height, value: plane.map((value, i) => hole[i] ? 0 : value), weight: Float32Array.from(hole, (value) => value ? 0 : 1) }];
    while (levels.at(-1)!.w > 2 && levels.at(-1)!.h > 2) {
      const from = levels.at(-1)!, w = from.w + 1 >> 1, h = from.h + 1 >> 1, value = new Float32Array(w * h), weight = new Float32Array(w * h);
      for (let y = 0; y < from.h; y++) for (let x = 0; x < from.w; x++) { const to = (y >> 1) * w + (x >> 1), i = y * from.w + x; value[to] += from.value[i]; weight[to] += from.weight[i]; }
      for (let i = 0; i < value.length; i++) if (weight[i] > 1) { value[i] /= weight[i]; weight[i] = 1; }
      levels.push({ w, h, value, weight });
    }
    for (let l = levels.length - 2; l >= 0; l--) {
      const to = levels[l], from = levels[l + 1];
      for (let y = 0; y < to.h; y++) for (let x = 0; x < to.w; x++) {
        const i = y * to.w + x;
        if (to.weight[i] >= 1) continue;
        const fx = Math.max(0, Math.min(from.w - 1.001, (x - 0.5) / 2)), fy = Math.max(0, Math.min(from.h - 1.001, (y - 0.5) / 2)), x0 = Math.floor(fx), y0 = Math.floor(fy);
        const at = (a: number, b: number) => from.value[Math.min(from.h - 1, b) * from.w + Math.min(from.w - 1, a)];
        const coarse = (at(x0, y0) * (1 - fx + x0) + at(x0 + 1, y0) * (fx - x0)) * (1 - fy + y0) + (at(x0, y0 + 1) * (1 - fx + x0) + at(x0 + 1, y0 + 1) * (fx - x0)) * (fy - y0);
        to.value[i] = to.weight[i] ? to.value[i] + coarse * (1 - to.weight[i]) : coarse;
      }
    }
    return levels[0].value;
  };
  const clean = planes.map(fill);

  // The picture itself at its full size, with the places of the stars covered by what was filled in there.
  const cover = canvas(width, height), patches = cover.createImageData(width, height);
  for (let i = 0; i < size; i++) if (hole[i]) {
    for (let channel = 0; channel < 3; channel++) patches.data[i * 4 + channel] = 255 * clean[channel][i];
    patches.data[i * 4 + 3] = 255;
  }
  cover.putImageData(patches, 0, 0);
  const wideness = Math.round(Math.min(recipe.fine, cw * picture.width)), highness = Math.round(wideness * height / width), whole = canvas(wideness, highness), original = canvas(wideness, highness);
  original.imageSmoothingQuality = whole.imageSmoothingQuality = "high";
  original.drawImage(picture, cx * picture.width, cy * picture.height, cw * picture.width, ch * picture.height, 0, 0, wideness, highness);
  whole.drawImage(original.canvas, 0, 0);
  whole.drawImage(cover.canvas, 0, 0, wideness, highness);
  // Where each star is, how bright, and in what colour: from the light that was taken out.
  const stars: { x: number; y: number; r: number; color: number[]; flux: number; group: number[]; bright: boolean; half: number }[] = taken.map(({ group, number }) => {
    let flux = 0, x = 0, y = 0;
    const color = [0, 0, 0];
    for (const i of group) {
      const parts = planes.map((plane, channel) => Math.max(0, plane[i] - clean[channel][i])), light = Math.max(...parts);
      flux += light; x += light * (i % width); y += light * Math.floor(i / width);
      for (let channel = 0; channel < 3; channel++) color[channel] += parts[channel];
    }
    const top = Math.max(...color, 1e-6);
    return { x: x / flux, y: y / flux, r: Math.sqrt(flux / Math.PI), color: color.map((value) => value / top), flux, group, bright: cuts.has(number), half: Math.ceil(Math.max(...group.map((i) => Math.max(Math.abs(i % width - group[0] % width), Math.abs(Math.floor(i / width) - Math.floor(group[0] / width)))))) + 3 };
  }).filter(({ flux }) => flux > 0.4).sort((a, b) => b.flux - a.flux);
  // Their cut-outs share one sheet: 8 large, 16 middling and 64 small ones, the furthest reaching first.
  const sheet = canvas(2048, 2048);
  sheet.fillRect(0, 0, 2048, 2048);
  sheet.imageSmoothingQuality = "high";
  const cell = (cut: number) => cut < 8 ? [cut % 4 * 512, Math.floor(cut / 4) * 512, 512] : cut < 24 ? [(cut - 8) % 8 * 256, 1024 + Math.floor((cut - 8) / 8) * 256, 256] : [(cut - 24) % 16 * 128, 1536 + Math.floor((cut - 24) / 16) * 128, 128];
  let cut = 0;
  stars.sort((a, b) => Number(b.bright) - Number(a.bright) || (a.bright ? b.half - a.half : b.flux - a.flux));
  const rows = stars.map((star) => {
    const row = [...[star.x / width, star.y / height, star.r / width].map((value) => Math.round(value * 1e4) / 1e4), ...star.color.map((value) => Math.round(value * 100) / 100)];
    if (star.bright) {
      const cx = star.group[0] % width, cy = Math.floor(star.group[0] / width), times = wideness / width, half = Math.round(star.half * times), left = Math.round((cx + 0.5) * times) - half, top = Math.round((cy + 0.5) * times) - half;
      // What the picture lost there is the star.
      const patch = canvas(half * 2, half * 2), was = original.getImageData(left, top, half * 2, half * 2), is = whole.getImageData(left, top, half * 2, half * 2);
      for (let i = 0; i < was.data.length; i += 4) {
        const far = Math.hypot(i / 4 % (half * 2) - half, Math.floor(i / 4 / (half * 2)) - half) / half;
        for (let channel = 0; channel < 3; channel++) was.data[i + channel] = Math.max(0, was.data[i + channel] - is.data[i + channel]) * Math.max(0, Math.min(1, (1 - far) * 12));
        was.data[i + 3] = 255;
      }
      patch.putImageData(was, 0, 0);
      // Only its own: a neighbour's light is in the neighbour's cut-out.
      const own = canvas(star.half * 2, star.half * 2), mask = own.createImageData(star.half * 2, star.half * 2);
      for (const i of star.group) for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const px = i % width - cx + star.half + dx, py = Math.floor(i / width) - cy + star.half + dy;
        if (px >= 0 && py >= 0 && px < star.half * 2 && py < star.half * 2 && !(owner[i + dx + dy * width] && owner[i + dx + dy * width] !== owner[i])) mask.data[(py * star.half * 2 + px) * 4 + 3] = 255;
      }
      own.putImageData(mask, 0, 0);
      patch.globalCompositeOperation = "destination-in";
      patch.drawImage(own.canvas, 0, 0, half * 2, half * 2);
      const [x, y, side] = cell(cut);
      sheet.drawImage(patch.canvas, x, y, side, side);
      row[0] = Math.round((cx + 0.5) / width * 1e4) / 1e4; row[1] = Math.round((cy + 0.5) / height * 1e4) / 1e4;
      row.push(cut++, Math.round(half / wideness * 1e4) / 1e4);
    }
    return row;
  });

  // The sky of the original is never quite black: take that level away, so that the picture ends without an edge.
  for (let y = 0; y < highness; y += 256) {
    const strip = whole.getImageData(0, y, wideness, Math.min(256, highness - y)), { data } = strip;
    for (let i = 0; i < data.length; i += 4) {
      const top = Math.max(data[i], data[i + 1], data[i + 2]) / 255, lift = Math.max(0, top - recipe.black) / (1 - recipe.black) / Math.max(top, 1e-4);
      for (let channel = 0; channel < 3; channel++) data[i + channel] *= lift;
    }
    whole.putImageData(strip, 0, y);
  }

  // Bright and warm parts are taken to be nearer than faint and blue ones, and (in a landscape) the foot nearer than the sky.
  const glow = blur(Float32Array.from({ length: size }, (_, i) => Math.max(clean[0][i], clean[1][i], clean[2][i])), Math.round(width / 160));
  const red = blur(clean[0], Math.round(width / 110)), blue = blur(clean[2], Math.round(width / 110));
  const near2 = Float32Array.from({ length: size }, (_, i) => {
    const y = Math.floor(i / width) / height;
    return 0.5 + recipe.light * (glow[i] - 0.4) + recipe.warm * (red[i] - blue[i]) / (red[i] + blue[i] + 0.08) + recipe.rise * (y - 0.5);
  });
  const depthWidth = 640, depthHeight = Math.round(depthWidth * height / width), full = canvas(width, height), data = full.createImageData(width, height);
  for (let i = 0; i < size; i++) { data.data.fill(255 * Math.max(0, Math.min(1, near2[i])), i * 4, i * 4 + 3); data.data[i * 4 + 3] = 255; }
  full.putImageData(data, 0, 0);
  const depth = canvas(depthWidth, depthHeight);
  depth.imageSmoothingQuality = "high";
  depth.drawImage(full.canvas, 0, 0, depthWidth, depthHeight);
  const jpeg = (from: CanvasRenderingContext2D, quality: number) => from.canvas.toDataURL("image/jpeg", quality);
  return { image: whole.canvas.toDataURL("image/png"), depth: jpeg(depth, 0.85), sprites: sheet.canvas.toDataURL("image/png"), stars: rows, width, height };
}

const standard: Recipe = { width: 2200, fine: 3400, quality: 84, black: 0.02, star: 0.15, warm: 0.3, rise: 0, light: 0.35, spikes: [45, 135], core: 0.72, halo: 1.8 };
const recipes: Record<string, Partial<Recipe>> = {
  cliffs: { every: true, spikes: [90, 30, 150, 0], star: 0.12, warm: 0.42, rise: 0.35, light: 0.25 },
  m87: { quality: 92, crop: [0.16, 0, 0.68, 0.892], width: 1400, black: 0.05, star: 2, sky: { star: 0.09, spikes: [40, 130] } },
  pillars: { width: 2000, core: 0.955, halo: 2.6, star: 0.12, light: 0.1, warm: 0.45, rise: 0.25 },
  southern: { halo: 2.1, core: 0.93, spikes: [90, 30, 150, 0], star: 0.12, black: 0.04, warm: 0.3 },
  helix: { halo: 6, star: 0.12, black: 0.05, warm: 0.35 },
  butterfly: { every: true, halo: 4, star: 0.10, black: 0.05, warm: 0.1, light: 0.4 },
  crab: { width: 1900, core: 0.97, halo: 2.6, star: 0.34, black: 0.05, warm: 0.3 },
  orion: { star: 0.12, light: 0.45 },
  tarantula: { core: 0.985, spikes: [90, 30, 150, 0], star: 0.12, light: 0.45 },
  horsehead: { every: true, halo: 5, star: 0.12, warm: 0.5, rise: 0.3 },
  lagoon: { width: 2000, core: 0.985, star: 0.12, light: 0.3, warm: 0.3 },
  veil: { core: 0.995, star: 0.4, black: 0.04, light: 0.5 },
  catseye: { quality: 92, width: 1400, star: 0.12, black: 0.03, light: 0.5 },
  bubble: { width: 2000, star: 0.12, light: 0.3, warm: 0.2 },
  ring: { spikes: [40, 130], star: 0.12, warm: 0.4, light: 0.25, black: 0.045 },
  rho: { width: 2000, spikes: [90, 30, 150, 0], halo: 2.1, core: 0.95, star: 0.34, light: 0.4, warm: 0.3 },
  casa: { every: true, crop: [0.03, 0, 0.94, 1], width: 1900, spikes: [90, 30, 150, 0], halo: 2.1, core: 0.985, star: 0.36, black: 0.04, light: 0.4, warm: 0.2 },
  protostar: { width: 1800, halo: 2.1, star: 0.12, black: 0.04, light: 0.45, warm: 0.3 },
  serpens: { crop: [0.12, 0, 0.755, 1], width: 1900, spikes: [90, 30, 150, 0], halo: 2.1, star: 0.12, light: 0.4, warm: 0.3 },
  ngc604: { width: 2000, spikes: [90, 30, 150, 0], halo: 2.1, star: 0.12, light: 0.4, warm: 0.3 },
  pismis: { quality: 78, width: 1700, spikes: [90, 30, 150, 0], core: 0.94, halo: 2.1, star: 0.12, light: 0.25, warm: 0.45, rise: 0.3 },
  spider: { every: true, quality: 76, width: 1900, spikes: [90, 30, 150, 0], halo: 2.1, core: 0.85, star: 0.12, black: 0.05, light: 0.4, warm: 0.3 },
  n346: { every: true, width: 1800, spikes: [90, 30, 150, 0], halo: 2.1, core: 0.97, star: 0.3, black: 0.04, light: 0.45, warm: 0.25 },
  webbpillars: { quality: 78, width: 1650, spikes: [90, 30, 150, 0], halo: 2.1, star: 0.12, light: 0.2, warm: 0.45, rise: 0.25 },
};

const [folder, ...only] = process.argv.slice(2);
if (!folder) throw new Error("用法: node --import tsx scripts/nebulae.ts <原图文件夹> [id …]");
const out = resolve("src/web/nebulae");
const browser = await webkit.launch();
try {
  // Four at a time: each holds its picture in memory several times over.
  const waiting = nebulae.map(({ id }) => id).filter((id) => !only.length || only.includes(id));
  await Promise.all(Array.from({ length: 4 }, async () => { for (let id = waiting.shift(); id; id = waiting.shift()) {
    const page = await browser.newPage();
    await page.addInitScript("globalThis.__name = (value) => value");
    await page.goto("about:blank");
    const make = async (name: string, own?: Partial<Recipe>) => {
      const source = "data:image/jpeg;base64," + (await readFile(join(folder, name + ".jpg"))).toString("base64");
      const recipe: Recipe = { ...standard, ...own };
      return await page.evaluate(([run, from, how]) => (0, eval)("(" + run + ")")(from, how), [prepare.toString(), source, recipe] as const) as Prepared;
    };
    const made = await make(id, recipes[id]);
    // The stars around the black hole come from a picture of its galaxy.
    if (recipes[id]?.sky) { const { stars, sprites } = await make(id + "-sky", recipes[id].sky); Object.assign(made, { stars, sprites }); }
    const bytes = (url: string) => Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
    const picture = join(out, id + ".avif"), cuts = join(out, id + "-stars.avif");
    for (const [file, url, quality] of [[picture, made.image, recipes[id]?.quality ?? standard.quality], [cuts, made.sprites, 72]] as const) {
      const png = join(tmpdir(), `rymoux-${basename(file)}-${process.pid}.png`);
      await writeFile(png, bytes(url));
      await promisify(execFile)("sips", ["-s", "format", "avif", "-s", "formatOptions", String(quality), png, "--out", file], { shell: false });
      await rm(png);
    }
    await writeFile(join(out, id + "-depth.jpg"), bytes(made.depth));
    await writeFile(join(out, id + ".json"), JSON.stringify({ width: made.width, height: made.height, stars: made.stars }));
    console.log(id, `${made.width}×${made.height}`, made.stars.length, "stars", [(await stat(picture)).size, bytes(made.depth).length, (await stat(cuts)).size].map((size) => Math.round(size / 1024) + " KB").join(", "));
    await page.close();
  } }));
} finally { await browser.close(); }
