// Draws one nebula: the picture taken apart into grains and soft cloud at their own depths, its stars apart from them,
// and a viewpoint that drifts among them. On a dark page it glows in deep space; on a light one it is the same
// picture through a soft filter, thinning out into the page.
import type { Nebula } from "./list.js";

export interface Material { image: ImageBitmap; depth: ImageBitmap; sprites: ImageBitmap; stars: number[][]; width: number; height: number }
/** `quiet`: 1 keeps the middle calm for the greeting and the composer, 0 shows the nebula alone. */
export interface View { width: number; height: number; scale: number; dark: boolean; paper: [number, number, number]; quiet: number }

const grains = 420_000, streaks = 46_000, columns = 128, rows = 96;

// A point of the picture at depth z (near is positive) lies on the line from the resting viewpoint through its place in
// the picture, so that at rest the picture is exactly the original; every step aside pulls the depths apart.
const space = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D image, relief;
uniform vec2 frame, centre, size;
uniform vec3 eye;
uniform float time, scale, dark, quiet;
uniform vec4 hole;
uniform vec3 source;
float hash(uint n) { n = (n << 13U) ^ n; n = n * (n * n * 15731U + 789221U) + 1376312589U; return float(n & 0x7fffffffU) / float(0x7fffffff); }
// Around a black hole space is a well: the nearer to the middle, the deeper.
float near(vec2 at) { return hole.w > 0.0 ? 0.1 - 0.5 / (0.6 + length((at - hole.xy) * size) / hole.z) : (texture(relief, at).r * 0.8 - 0.58) * (1.0 + 0.35 * source.z); }
vec3 place(vec2 at, float z) {
  vec2 flat_ = (at - centre) * size;
  float reach = 1.0 - z;
  vec2 seen = (flat_ * reach - eye.xy) / max(0.05, reach - eye.z);
  return vec3(seen.x / frame.x, -seen.y / frame.y, reach - eye.z);
}
// Where the gas streams at a place (in halves of the window's height, at most about 1 long): away from the star that drives
// it, or with a wind that turns from place to place; and where there are threads, along them. Last: how much thread there is.
vec3 stream(vec2 at) {
  vec2 from = (at - source.xy) * size, step_ = 0.022 / size;
  float turn = 2.1 * sin(at.x * 3.1 + 1.3) + 1.7 * sin(at.y * 2.7 + at.x * 1.9);
  vec2 wind = source.z > 0.5 ? from / (length(from) + 0.06) : vec2(cos(turn), sin(turn));
  vec3 slope = textureLod(image, at + vec2(step_.x, 0), 4.5).rgb - textureLod(image, at - vec2(step_.x, 0), 4.5).rgb, rise = textureLod(image, at + vec2(0, step_.y), 4.5).rgb - textureLod(image, at - vec2(0, step_.y), 4.5).rgb;
  vec2 across = vec2(slope.r + slope.g + slope.b, rise.r + rise.g + rise.b);
  float steep = length(across);
  vec2 along = vec2(-across.y, across.x) / max(steep, 0.0001);
  float thread = steep / (steep + 0.12);
  return vec3(mix(wind * 0.7, along * dot(along, wind), thread), thread);
}
// The gas itself stirs: broad slow swells, so nothing blurs and nothing jumps.
vec2 sway(vec2 at) {
  return 0.0024 * vec2(sin(at.y * 9.0 + time * 0.19) + 0.6 * sin(at.x * 13.0 - at.y * 6.0 + time * 0.13), sin(at.x * 8.0 - time * 0.16) + 0.6 * sin(at.y * 14.0 + at.x * 5.0 - time * 0.11));
}
// The middle, where the greeting and the composer are, stays quiet.
float calm(vec2 at, float much) { return 1.0 - much * quiet * exp(-pow(abs(at.x) * frame.x / 0.76, 4.0) - pow(abs(at.y - 0.15) / 0.45, 4.0)); }
// The grains end with the picture.
float rim(vec2 at) { vec2 d = min(at, 1.0 - at); return smoothstep(0.0, 0.035, min(d.x * size.x / size.y, d.y)); }
`;
const cloudVertex = space + `
uniform vec2 past; uniform ivec2 grid;
out vec2 at; out vec2 seen;
void main() {
  ivec2 cell = ivec2(gl_VertexID / 6 % grid.x, gl_VertexID / 6 / grid.x);
  int corner = gl_VertexID % 6;
  cell += ivec2(corner == 1 || corner == 2 || corner == 4 ? 1 : 0, corner == 2 || corner == 4 || corner == 5 ? 1 : 0);
  at = mix(-past, 1.0 + past, vec2(cell) / vec2(grid));
  // Waves run through the gas the way it streams; an open sky with its stars keeps still.
  vec3 course = hole.w > 0.0 ? vec3(0) : stream(clamp(at, 0.0, 1.0));
  vec2 way = course.xy * mix(smoothstep(0.05, 0.5, course.z), 1.0, source.z), from = (at - source.xy) * size;
  float phase = (source.z > 0.5 ? length(from) * 8.0 : dot(from, vec2(5.0, 3.6))) + 1.4 * sin(at.x * 7.0 + at.y * 5.0) - time * 0.55;
  vec3 p = place(at + sway(at) + way / size * (0.0075 + 0.004 * source.z) * sin(phase), near(at));
  seen = p.xy;
  gl_Position = vec4(p.xy, 0, 1);
}`;
const cloudFragment = `#version 300 es
precision highp float;
uniform sampler2D image; uniform vec2 frame, size; uniform vec3 paper; uniform float dark, quiet, time, page, clipped; uniform vec4 hole; uniform vec3 eye, source;
in vec2 at; in vec2 seen; out vec4 color;
// Smooth at any enlargement: a cubic spline out of four samples.
vec3 smoothAt(vec2 at, int level) {
  vec2 size = vec2(textureSize(image, level)), p = at * size - 0.5, f = fract(p), base = p - f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0, w3 = f * f * f / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3, a = (base - 0.5 + w1 / g0) / size, b = (base + 1.5 + w3 / g1) / size;
  float lod = float(level);
  return g0.y * (g0.x * textureLod(image, a, lod).rgb + g1.x * textureLod(image, vec2(b.x, a.y), lod).rgb)
    + g1.y * (g0.x * textureLod(image, vec2(a.x, b.y), lod).rgb + g1.x * textureLod(image, b, lod).rgb);
}
// OKLab: lightness and colour as the eye judges them.
vec3 lab(vec3 rgb) {
  rgb = pow(max(rgb, vec3(0)), vec3(2.2));
  vec3 lms = pow(mat3(0.4122214708, 0.2119034982, 0.0883024619, 0.5363325363, 0.6806995451, 0.2817188376, 0.0514459929, 0.1073969566, 0.6299787005) * rgb, vec3(1.0 / 3.0));
  return mat3(0.2104542553, 1.9779984951, 0.0259040371, 0.7936177850, -2.4285922050, 0.7827717662, -0.0040720468, 0.4505937099, -0.8086757660) * lms;
}
vec3 shown(float lightness, vec2 colour) {
  vec3 lms = mat3(1.0, 1.0, 1.0, 0.3963377774, -0.1055613458, -0.0894841775, 0.2158037573, -0.0638541728, -1.2914855480) * vec3(lightness, colour);
  vec3 rgb = mat3(4.0767416621, -1.2684380046, -0.0041960863, -3.3077115913, 2.6097574011, -0.7034186147, 0.2309699292, -0.3413193965, 1.7076147010) * (lms * lms * lms);
  // Too strong for the screen: less of it, in the same hue.
  float grey = lightness * lightness * lightness;
  vec3 off = rgb - grey, room = mix(vec3(grey), vec3(1.0 - grey), step(0.0, off)) / max(abs(off), vec3(0.0001));
  float most = min(room.r, min(room.g, room.b));
  return pow(max(grey + off * most / pow(1.0 + pow(most, 6.0), 1.0 / 6.0), vec3(0)), vec3(1.0 / 2.2));
}
float calm(vec2 at, float much) { return 1.0 - much * quiet * exp(-pow(abs(at.x) * frame.x / 0.76, 4.0) - pow(abs(at.y - 0.15) / 0.45, 4.0)); }
void main() {
  // The picture has no edge: towards its border it dissolves into its own soft light, which goes on beyond and fades into
  // the sky.
  vec2 over = max(vec2(0), max(-at, at - 1.0)), room = min(at, 1.0 - at) * size, from = clamp(at, 0.0, 1.0);
  float beyond = length(over * size), edge = exp(-beyond * beyond * 24.0), melt = beyond > 0.0 ? 1.0 : smoothstep(0.3, 0.0, min(room.x, room.y));
  vec3 far = melt > 0.0 ? max(vec3(0), smoothAt(from, 7) - 0.16 * clipped) : vec3(0);
  // Soft cloud, with some of the fine structure left in it.
  vec3 soft = textureLod(image, from, 3.6).rgb, fine = texture(image, from, -0.4).rgb, wide = mix(textureLod(image, from, 5.5).rgb, far, melt);
  float still = calm(seen, dark > 0.5 ? 0.84 : page == 2.0 ? 0.48 : 0.34);
  // As sharp as the picture is, its threads a little lifted off the glow around them.
  vec3 light = max(vec3(0), mix(fine + (fine - soft) * 0.22, far, melt)) * edge;
  // The stars that were left in the picture go on where it ends: the same sky, turned over like a page.
  if (melt > 0.0) {
    vec2 turned = 1.0 - abs(1.0 - mod(at, 2.0));
    vec3 specks = textureLod(image, turned, 0.0).rgb - textureLod(image, turned, 3.0).rgb;
    light += max(vec3(0), specks - 0.10) * 1.15 * melt;
  }
  // Light wanders through the gas: outwards from the star, or across the land.
  vec2 out_ = (at - source.xy) * size;
  float wave = source.z > 0.5 ? length(out_) * 5.0 + 0.9 * smoothstep(0.1, 0.7, length(out_)) * sin(atan(out_.y, out_.x + 0.0001) * 3.0 + time * 0.05) : dot(out_, vec2(2.6, 1.7)) + 1.3 * sin(out_.y * 2.3 - time * 0.09);
  float wander = hole.w > 0.0 ? 1.0 : 1.0 + (0.13 + 0.05 * source.z) * sin(wave - time * 0.42) + 0.07 * sin(wave * 1.7 + out_.x * 2.0 - time * 0.27);
  light *= wander;
  float top = max(light.r, max(light.g, light.b));
  if (dark > 0.5) {
    // Dimmed by the same factor in every channel, so that the hue is the picture's own.
    vec3 glow = (light * (hole.w > 0.0 ? 0.78 : 1.0) + wide * edge * 0.06) * still;
    float most = max(glow.r, max(glow.g, glow.b));
    color = vec4(vec3(0.028, 0.026, 0.047) * (1.0 - 0.7 * most) + glow * pow(most, 0.12) * (1.0 - exp(-1.9 * most)) / max(most * 1.08, 0.001), 1);
  } else {
    // By day the picture is seen as through a photographer's soft filter: the broad differences of light are drawn
    // together, the threads and torn edges of the gas stay as sharp as they are, and the deep blues and reds stay deep.
    vec3 sharp = lab(mix(fine, far, melt) * edge), base = lab(mix(smoothAt(from, 5), far, melt) * edge), broad = lab(smoothAt(from, 7) * edge);
    vec3 body = lab(mix(smoothAt(from, 3), far, melt) * edge);
    float thread = sharp.x - base.x;
    // An object ends in its own wisps; in a landscape the dark folds belong to it, and only an empty sky is page.
    float cover = page == 2.0 ? 1.0 : page == 0.0 ? smoothstep(0.17, 0.36, max(broad.x, base.x))
      : hole.w > 0.0 ? smoothstep(0.25, 0.46, mix(body.x, sharp.x, 0.45)) : smoothstep(0.17, 0.54, max(mix(body.x, sharp.x, 0.45), base.x * 0.86));
    cover *= still;
    // Warm colours need more light than blue ones: dark blue is deep, dark orange is brown.
    float warm = smoothstep(-0.02, 0.06, body.y + 0.5 * body.z), floor_ = hole.w > 0.0 ? 0.47 : page == 1.0 ? mix(0.58, 0.68, warm) : page == 2.0 ? mix(0.56, 0.65, warm) : mix(0.50, 0.60, warm);
    float lightness = mix(floor_, 0.86, smoothstep(0.24, 0.82, base.x));
    lightness += thread * (thread > 0.0 ? 0.62 : mix(0.95, 0.72, warm)) + 0.03 * smoothstep(0.50, 0.80, base.x);
    lightness = lightness > 0.86 ? 0.86 + 0.11 * (1.0 - exp((0.86 - lightness) / 0.11)) : max(lightness, mix(0.38, 0.48, warm));
    // Raising a dark colour takes its strength along, up to a gentle limit; the hue is the picture's.
    vec2 tone = mix(sharp.yz, body.yz, 0.4) * clamp(lightness / max(mix(sharp.x, body.x, 0.4), 0.2), 1.0, 2.0);
    float strength = length(tone);
    tone *= 0.168 * (1.0 - exp(-strength * 1.35 / 0.168)) / max(strength, 0.0001);
    // Thinning out it grows light before it grows pale, so it never passes through grey.
    vec3 bare = lab(paper);
    color = vec4(shown(mix(bare.x, lightness, pow(cover, 1.35)), mix(bare.yz, tone, pow(cover, 0.7))), 1);
    // Less than one step of noise, or the wide gradients would show bands on a screen.
    vec2 cell = gl_FragCoord.xy;
    color.rgb += (fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453) + fract(sin(dot(cell, vec2(39.3461, 11.135))) * 24634.6345) - 1.0) / 255.0;
  }
}`;
const grainVertex = space + `
out vec4 tint;
void main() {
  uint n = uint(gl_VertexID);
  float own = hash(n + 7919U), kind = pow(own, 14.0), moment = time / (15.0 + 17.0 * own) + hash(n + 104729U);
  uint m = n + uint(floor(moment)) * 500009U;
  vec4 r = vec4(hash(m * 4U + 1U), hash(m * 4U + 2U), hash(m * 4U + 3U), hash(m * 4U + 4U));
  vec2 at = r.xy;
  vec3 light = textureLod(image, at, 0.7).rgb;
  float top = max(light.r, max(light.g, light.b));
  // Grains gather where the gas is bright.
  gl_Position = vec4(2, 2, 0, 1); gl_PointSize = 0.0; tint = vec4(0);
  if (r.z > 0.06 + 1.1 * top) return;
  // Each is carried along by the gas for a while, fades, and begins anew elsewhere: so there is always something under way.
  float life = fract(moment), way = (0.12 + 0.18 * own) * (1.0 + 0.4 * source.z) * life / 5.0;
  for (int i = 0; i < 5; i++) at += stream(at).xy / size * way;
  light = textureLod(image, at, 1.0).rgb;
  top = max(light.r, max(light.g, light.b));
  float z = near(at) + (r.w - 0.5) * (0.14 + 0.4 * kind) + 0.04 * own, shine = smoothstep(0.0, 0.18, life) * smoothstep(1.0, 0.75, life);
  vec3 p = place(at + sway(at), z);
  if (abs(p.x) > 1.04 || abs(p.y) > 1.04) return;
  float still = calm(p.xy, 0.88) * rim(at), closeness = 1.0 / p.z;
  gl_PointSize = (0.8 + 0.45 * r.w + 1.8 * kind) * closeness * scale;
  float glint = (0.68 + 0.32 * sin(time * (0.5 + 1.4 * r.z) + r.w * 40.0)) * shine;
  vec3 hue = light / max(top, 0.02);
  if (dark > 0.5) tint = vec4(mix(light, hue, 0.12 + 0.45 * kind) * (0.24 + 0.7 * kind) * (1.0 - 0.62 * smoothstep(0.35, 0.95, top)) * glint * still, 1);
  // By day: fine dust that catches the light, in the colour of its gas.
  else tint = vec4(mix(hue, vec3(1), 0.55 + 0.35 * kind), (0.12 + 0.6 * kind) * smoothstep(0.08, 0.5, top) * glint * still);
  gl_Position = vec4(p.xy, 0, 1);
}`;
const grainFragment = `#version 300 es
precision mediump float;
in vec4 tint; out vec4 color;
void main() { float d = length(gl_PointCoord - 0.5); color = vec4(tint.rgb, tint.a) * smoothstep(0.5, 0.1, d); color.rgb *= tint.a; }`;
// The gas around a black hole: threads of light that circle it, faster further in, and slowly fall. Each takes its
// colour and brightness from the picture where it is at that moment, so the ring keeps the shape that was observed.
const streakVertex = space + `
out vec4 tint;
void main() {
  uint n = uint(gl_VertexID / 12);
  float back = float((gl_VertexID % 12 + 1) / 2) / 6.0;
  vec4 r = vec4(hash(n * 4U + 1U), hash(n * 4U + 2U), hash(n * 4U + 3U), hash(n * 4U + 4U));
  float kind = pow(hash(n + 7919U), 5.0), span = 70.0 + 90.0 * r.y;
  float moment = time / span + r.x, life = fract(moment), then = max(0.0, life - back * (0.9 + 1.6 * r.z) / span);
  float outer = 1.5 + 1.5 * r.w, fall = outer - 0.46;
  float far = outer - fall * then;
  float turn = r.z * 6.2832 + floor(moment) * 2.4 + 0.21 * span * (2.0 / fall) * (inversesqrt(far) - inversesqrt(outer));
  vec2 at = hole.xy + vec2(cos(turn), sin(turn)) * far * hole.z / size;
  vec3 light = textureLod(image, at, 1.0).rgb;
  float top = max(light.r, max(light.g, light.b));
  vec3 p = place(at, near(at) + (r.y - 0.5) * 0.10);
  float fade = smoothstep(0.0, 0.08, life) * smoothstep(1.0, 0.9, life) * (1.0 - back) * calm(p.xy, 0.8);
  vec3 hue = light / max(top, 0.02);
  if (dark > 0.5) tint = vec4(mix(light, hue, 0.2 + 0.3 * kind) * smoothstep(0.02, 0.5, top) * (0.15 + 0.7 * kind) * fade, 1);
  // By day light and deep threads side by side.
  else tint = vec4(r.w < 0.55 ? pow(hue, vec3(1.5)) * 0.74 : mix(hue, vec3(1), 0.55), smoothstep(0.04, 0.4, top) * (0.16 + 0.5 * kind) * fade);
  gl_Position = vec4(p.xy, 0, 1);
}`;
const streakFragment = `#version 300 es
precision mediump float;
in vec4 tint; out vec4 color;
void main() { color = vec4(tint.rgb * tint.a, tint.a); }`;
const starVertex = space + `
// Light passing a mass is bent: a star behind it is seen further out, drawn along the ring around it.
vec2 bend(vec2 seen, vec2 middle, float strength) {
  vec2 from = (seen - middle) * frame;
  float apart = max(length(from), 0.0001);
  return middle + from / apart * 0.5 * (apart + sqrt(apart * apart + 4.0 * strength * strength)) / frame;
}
layout(location = 0) in vec4 star; layout(location = 1) in vec4 look;
out vec4 tint; out vec2 corner; flat out vec3 sheet; flat out float cut; flat out float inside;
void main() {
  corner = vec2(gl_VertexID % 2, gl_VertexID / 2) * 2.0 - 1.0;
  float seed = hash(uint(gl_InstanceID) * 31U + 5U), far = star.w;
  // Stars lie at every depth, most of them behind the gas; the second set, smaller, is the far background.
  float z = far > 0.5 ? -1.4 - 1.2 * seed : look.w >= 0.0 ? near(star.xy) + 0.03 + 0.08 * seed : -0.75 + 0.95 * seed * seed;
  vec2 at = star.xy;
  if (hole.w > 0.0) {
    // The sky behind the black hole turns slowly past it.
    float turn = time * 0.0035;
    vec2 about = vec2(0.36, 0.22), from = (at - hole.xy) * size - about;
    at = hole.xy + (about + mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * from) / size;
    z = -1.2 - 0.8 * seed;
  }
  vec3 p = place(at, z);
  cut = look.w;
  // Its place on the sheet of cut-outs, and how large it is there: 8 large ones, 16 middling, 64 small.
  sheet = cut < 8.0 ? vec3(mod(cut, 4.0), floor(cut / 4.0), 0.25) * vec3(0.25, 0.25, 1) : cut < 24.0 ? vec3(vec2(mod(cut - 8.0, 8.0), floor((cut - 8.0) / 8.0)) * 0.125 + vec2(0, 0.5), 0.125) : vec3(vec2(mod(cut - 24.0, 16.0), floor((cut - 24.0) / 16.0)) * 0.0625 + vec2(0, 0.75), 0.0625);
  float glint = 0.82 + 0.18 * sin(time * (0.5 + 1.2 * seed) + seed * 60.0);
  float still = calm(p.xy, 0.92), reach = star.z * size.x;
  vec2 half_ = vec2(reach) / frame;
  float smallest = 1.5 * scale / 1000.0;
  float body = cut >= 0.0 ? 1.0 : clamp(reach * 1000.0 / 1.6, 0.25, 1.0);
  if (cut < 0.0) half_ = max(vec2(reach * 1.9), vec2(hole.w > 0.0 ? 0.008 + 0.022 * pow(seed, 6.0) : 0.0021)) * (far > 0.5 ? 0.8 : 1.0) / frame;
  vec3 around = far > 0.5 || hole.w > 0.0 ? vec3(0) : textureLod(image, star.xy, 5.0).rgb * rim(star.xy);
  inside = smoothstep(0.10, 0.30, max(around.r, max(around.g, around.b)));
  tint = vec4(look.rgb, glint * still * body * (far > 0.5 ? 0.55 : 1.0));
  vec2 spot = p.xy + corner * half_ / p.z;
  if (hole.w > 0.0) {
    vec2 middle = place(hole.xy, -0.6).xy;
    float strength = hole.z * 1.25, apart = length((p.xy - middle) * frame) / strength;
    spot = bend(spot, middle, strength);
    // Bent light is also gathered: brighter the closer the star stands behind the middle.
    tint.a = max(tint.a, 0.5 * still) * 1.5 * min(3.0, 0.5 + (apart * apart + 2.0) / (2.0 * apart * sqrt(apart * apart + 4.0)));
  }
  gl_Position = vec4(spot, 0, 1);
}`;
const starFragment = `#version 300 es
precision highp float;
uniform sampler2D sprites; uniform float dark;
flat in float inside; in vec4 tint; in vec2 corner; flat in vec3 sheet; flat in float cut; out vec4 color;
void main() {
  float d = length(corner);
  vec3 light;
  if (cut >= 0.0) light = texture(sprites, sheet.xy + sheet.z * (0.5 + corner * 0.49)).rgb * smoothstep(1.0, 0.8, d) * 1.25;
  else light = tint.rgb * (exp(-d * d * 9.0) + 0.16 * exp(-d * d * 2.6)) * smoothstep(1.0, 0.7, d) * 1.25;
  light *= tint.a;
  if (dark > 0.5) { color = vec4(light, 0); return; }
  // By day a star is a white glint in the coloured light. On the bare page its white core would vanish and leave a ring:
  // there it is a small drop of its own colour.
  float top = max(light.r, max(light.g, light.b));
  vec3 ink = mix(mix(tint.rgb * tint.rgb, vec3(0.55, 0.60, 0.80), 0.35), vec3(1), inside);
  float load = smoothstep(mix(cut < 0.0 ? 0.12 : 0.4, 0.02, inside), 1.0, top) * mix(cut < 0.0 ? 0.5 : 0.3, 0.95, inside);
  color = vec4(ink * load, load);
}`;

const uniforms = ["image", "relief", "sprites", "frame", "size", "centre", "eye", "paper", "time", "scale", "dark", "quiet", "page", "clipped", "hole", "source", "past", "grid"] as const;

export class Scene {
  private readonly gl: WebGL2RenderingContext;
  private readonly programs: { program: WebGLProgram; at: Record<string, WebGLUniformLocation | null> }[];
  /** The stars of the picture, and with those around it. */
  private readonly count: number;
  private readonly all: number;
  // Every visit starts at another moment of the drift.
  private readonly phase = Array.from({ length: 6 }, () => Math.random() * 1000);

  constructor(canvas: HTMLCanvasElement, private readonly material: Material, private readonly nebula: Nebula) {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, powerPreference: "low-power" });
    if (!gl) throw new Error("WebGL is not available");
    this.gl = gl;
    this.programs = [[cloudVertex, cloudFragment], nebula.hole ? [streakVertex, streakFragment] : [grainVertex, grainFragment], [starVertex, starFragment]].map((sources) => {
      const program = gl.createProgram();
      sources.forEach((source, index) => {
        const shader = gl.createShader(index ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER)!;
        gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader);
      });
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getAttachedShaders(program)!.map((shader) => gl.getShaderInfoLog(shader)).join("\n"));
      // Asked for once: each question goes to the graphics process and waits for its answer.
      return { program, at: Object.fromEntries(uniforms.map((name) => [name, gl.getUniformLocation(program, name)])) };
    });
    [material.image, material.depth, material.sprites].forEach((bitmap, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      bitmap.close();
    });
    // The picture's own stars, and once more, mirrored and spread wide, as the far background beyond its borders.
    // Around a black hole the picture is shown much larger than the sky: the stars are brought closer together.
    const pack = nebula.hole ? 0.42 : 1, packed = (value: number) => 0.5 + (value - 0.5) * pack;
    const own = material.stars.map(([x, y, r, ...rest]) => [packed(x), packed(y), r * pack, ...rest]).flatMap(([x, y, r, red, green, blue, cut = -1, half = 0]) =>
      // A bright star whose spikes run into the border was cut off there with the picture: left out where that would show.
      nebula.whole && cut >= 0 && Math.min(x, 1 - x) < half ? [] : [
        [x, y, cut >= 0 ? half * pack : r, 0, red, green, blue, cut],
        ...cut < 0 ? [[(1 - x) * 2.4 - 0.7, y * 2.4 - 0.7, r * 0.6, 1, red, green, blue, -1]] : [],
      ]);
    this.count = own.length;
    // The same sky goes on around the picture, for windows wider or higher than it; turned over, so that no pattern repeats.
    const around = nebula.hole ? [] : own.filter(([, , , far, , , , cut]) => !far && cut < 0);
    const list = [...own, ...[-1, 0, 1].flatMap((across) => [-1, 0, 1].flatMap((down) => !across && !down ? [] : around.map(([x, y, ...rest]) => [across + (down ? 1 - x : x), down + (across ? 1 - y : y), ...rest])))];
    this.all = list.length;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list.flat()), gl.STATIC_DRAW);
    for (const at of [0, 1]) { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 32, at * 16); gl.vertexAttribDivisor(at, 1); }
  }

  /** The viewpoint's place at a moment: slow swings whose periods share no common multiple, so it never comes back. */
  private eye(time: number) {
    const swing = (index: number, ...parts: [number, number][]) => parts.reduce((sum, [much, period]) => sum + much * Math.sin((time + this.phase[index]) * 2 * Math.PI / period), 0);
    return [swing(0, [0.072, 71], [0.030, 33.7]), swing(1, [0.042, 61], [0.020, 41.9]), swing(2, [0.060, 97], [0.026, 52.3])];
  }

  draw(view: View, time: number) {
    const { gl, material, nebula } = this, canvas = gl.canvas as HTMLCanvasElement;
    const width = Math.round(view.width * view.scale), height = Math.round(view.height * view.scale);
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    gl.viewport(0, 0, width, height);
    // Lengths are in halves of the window's height. The picture covers the window with room for the drift.
    const frame = [view.width / view.height, 1], ratio = material.width / material.height;
    const high = (nebula.whole ? 2 * Math.min(1, frame[0] / 1.25) : Math.max(2, 2 * frame[0] / ratio)) * nebula.zoom, size = [high * ratio, high];
    // As far off centre as asked, but never so far that the picture's border comes into the window.
    const centre = nebula.centre.map((value, axis) => { const spare = Math.max(0, 0.465 - (frame[axis] * 1.1 + 0.08) / size[axis]); return 0.5 + Math.max(-spare, Math.min(spare, value - 0.5)); });
    // How far the window reaches past the picture on each side, as a part of its size, with room for the drift.
    const past = size.map((value, axis) => Math.max(0, Math.min(1, (frame[axis] * 1.25 + 0.12) / value - 0.5 + Math.abs(centre[axis] - 0.5)))), wide = Math.max(...past) > 0, fine = wide ? 2 : 1;
    const eye = this.eye(time);
    this.programs.forEach(({ program, at }, index) => {
      gl.useProgram(program);
      gl.uniform1i(at.image, 0); gl.uniform1i(at.relief, 1); gl.uniform1i(at.sprites, 2);
      gl.uniform2fv(at.frame, frame); gl.uniform2fv(at.size, size); gl.uniform2fv(at.centre, centre);
      gl.uniform3fv(at.eye, eye); gl.uniform3fv(at.paper, view.paper);
      gl.uniform1f(at.time, time); gl.uniform1f(at.scale, view.scale); gl.uniform1f(at.dark, Number(view.dark)); gl.uniform1f(at.quiet, view.quiet);
      gl.uniform2fv(at.past, past); gl.uniform2i(at.grid, columns * fine, rows * fine); gl.uniform1f(at.page, ["sky", "around", "nowhere"].indexOf(nebula.page));
      gl.uniform4f(at.hole, nebula.hole?.x ?? 0, nebula.hole?.y ?? 0, (nebula.hole?.ring ?? 0) * size[0], Number(Boolean(nebula.hole)));
      gl.uniform1f(at.clipped, Number(Boolean(nebula.bare)));
      gl.uniform3fv(at.source, [...nebula.heart ?? nebula.centre, Number(Boolean(nebula.heart))]);
      if (!index) {
        gl.disable(gl.BLEND);
        const [r, g, b] = view.dark ? [0.03, 0.028, 0.051] : view.paper;
        gl.clearColor(r, g, b, 1); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLES, 0, columns * rows * fine * fine * 6);
        return;
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, view.dark ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
      if (index === 1) gl.drawArrays(nebula.hole ? gl.LINES : gl.POINTS, 0, nebula.hole ? streaks * 12 : grains);
      else gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, wide ? this.all : this.count);
    });
  }

  release() {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
    this.gl.canvas.width = this.gl.canvas.height = 0;
  }
}
