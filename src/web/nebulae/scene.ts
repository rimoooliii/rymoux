// Draws one nebula: the picture taken apart into grains and soft cloud at their own depths, its stars apart from them,
// and a viewpoint that drifts among them. On a dark page it glows in deep space; on a light one it is the same
// picture through a soft filter, thinning out into the page.
import type { Nebula } from "./list.js";

export interface Material { flow?: "radial" | "filament"; image: ImageBitmap; depth: ImageBitmap; sprites: ImageBitmap; stars: number[][]; width: number; height: number }
export interface View { width: number; height: number; scale: number; dark: boolean; paper: [number, number, number] }

const motes = 32_000, grains = 420_000, streaks = 46_000, columns = 128, rows = 96;

// A point of the picture at depth z (near is positive) lies on the line from the resting viewpoint through its place in
// the picture, so that at rest the picture is exactly the original; every step aside pulls the depths apart.
const space = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D image, relief;
uniform vec2 frame, centre, size;
uniform vec3 eye;
uniform float time, scale, dark, quiet, flow;
uniform vec4 hole;
float hash(uint n) { n = (n << 13U) ^ n; n = n * (n * n * 15731U + 789221U) + 1376312589U; return float(n & 0x7fffffffU) / float(0x7fffffff); }
// Around a black hole space is a well: the nearer to the middle, the deeper.
float near(vec2 at) { return hole.w > 0.0 ? 0.1 - 0.5 / (0.6 + length((at - hole.xy) * size) / hole.z) : (flow > 0.0 ? textureLod(relief, at, 3.0).r : texture(relief, at).r) * 0.8 - 0.58; }
vec3 place(vec2 at, float z) {
  vec2 flat_ = (at - centre) * size;
  float reach = 1.0 - z;
  vec2 seen = (flat_ * reach - eye.xy) / max(0.05, reach - eye.z);
  return vec3(seen.x / frame.x, -seen.y / frame.y, reach - eye.z);
}
// A tangent to the local gas contours, oriented along the prevailing wind.
// The same vector field carries the material, dust and moving illumination.
vec2 wind(vec2 at) {
  vec2 delta = (at - centre) * size;
  if (flow == 1.0) return delta / max(length(delta), .12);
  return textureLod(relief, at, 0.0).gb * 2.0 - 1.0;
}
// The gas itself stirs, a few points at most and over a minute or more: one continuous motion, so nothing blurs.
vec2 sway(vec2 at) {
  if (flow > 0.0) {
    if (hole.w > 0.0) return vec2(0);
    vec2 d = (at - centre) * size;
    vec2 along = flow == 1.0 ? wind(at) : textureLod(relief, at, 4.0).gb * 2.0 - 1.0;
    float distanceAlong = flow == 1.0 ? length(d) : dot(d, vec2(.8,-.6));
    float wave = sin(time * .32 - distanceAlong * 3.8);
    float swell = sin(time * .24 - distanceAlong * 2.1 + d.y * 1.2);
    return along * (.012 * wave + .009 * swell) / size;
  }
  return 0.0016 * vec2(sin(at.y * 9.0 + time * 0.083) + 0.6 * sin(at.x * 13.0 - at.y * 6.0 + time * 0.057), sin(at.x * 8.0 - time * 0.071) + 0.6 * sin(at.y * 14.0 + at.x * 5.0 - time * 0.049));
}
// The middle, where the greeting and the composer are, stays quiet.
float calm(vec2 at, float much) { return 1.0 - much * quiet * exp(-pow(abs(at.x) * frame.x / 0.76, 4.0) - pow(abs(at.y - 0.15) / 0.45, 4.0)); }
// The picture ends in nothing, never at an edge.
float rim(vec2 at) { vec2 d = min(at, 1.0 - at); return smoothstep(0.0, 0.035, min(d.x * size.x / size.y, d.y)); }
`;
const cloudVertex = space + `
out vec2 at; out vec2 seen; out float intensity;
void main() {
  ivec2 cell = ivec2(gl_VertexID / 6 % ${columns}, gl_VertexID / 6 / ${columns});
  int corner = gl_VertexID % 6;
  cell += ivec2(corner == 1 || corner == 2 || corner == 4 ? 1 : 0, corner == 2 || corner == 4 || corner == 5 ? 1 : 0);
  if (flow > 0.0) cell = ivec2(gl_VertexID % ${columns+1}, gl_VertexID / ${columns+1});
  at = vec2(cell) / vec2(${columns}.0, ${rows}.0);
  vec3 p = place(at + sway(at), near(at));
  seen = p.xy;
  vec2 d = (at - centre) * size;
  float path = flow == 1.0 ? length(d) : dot(d, vec2(.8,-.6));
  intensity = 1.0 + .055 * sin(path * 5.8 - time * .62 + .7 * sin(d.y * 4.0))
                    + .021 * sin(path * 11.0 - time * .83 + d.x);
  gl_Position = vec4(p.xy, 0, 1);
}`;
// Favour the finer mip when reducing a photograph. Recover only small local differences
// in luminance, with a soft limit so stars do not acquire bright or dark rings.
const litCloud = `#version 300 es
precision highp float;
uniform sampler2D image;
in vec2 at; in float intensity; out vec4 color;
void main() {
  vec3 fine = texture(image, at, -.58).rgb;
  vec3 body = texture(image, at, 1.25).rgb;
  vec3 luma = vec3(.2126, .7152, .0722);
  float y = dot(fine, luma), detail = y - dot(body, luma);
  float lift = .65 * detail / (1.0 + 15.0 * abs(detail));
  float light = lift + (intensity - 1.0) * y * (1.0 - y);
  color = vec4(fine * (1.0 + light / max(y, .12)), 1);
}`;
const cloudFragment = `#version 300 es
precision highp float;
uniform sampler2D image; uniform vec2 frame, size; uniform vec3 paper; uniform float dark, quiet, time, page; uniform vec4 hole; uniform vec3 eye;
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
float rim(vec2 at) { vec2 d = min(at, 1.0 - at); return smoothstep(0.0, 0.035, min(d.x * size.x / size.y, d.y)); }
void main() {
  // Soft cloud, with some of the fine structure left in it.
  vec3 soft = textureLod(image, at, 3.0).rgb, fine = textureLod(image, at, 0.4).rgb, wide = textureLod(image, at, 5.5).rgb;
  float edge = rim(at), still = calm(seen, dark > 0.5 ? 0.7 : page == 2.0 ? 0.48 : 0.34);
  vec3 light = mix(soft, fine, 0.7) * edge;
  float top = max(light.r, max(light.g, light.b));
  if (dark > 0.5) {
    // Dimmed by the same factor in every channel, so that the hue is the picture's own.
    vec3 glow = (light * (hole.w > 0.0 ? 0.78 : 0.95) + wide * edge * 0.10) * still;
    float most = max(glow.r, max(glow.g, glow.b));
    color = vec4(vec3(0.028, 0.026, 0.047) * (1.0 - 0.7 * most) + glow * (1.0 - exp(-1.35 * most)) / max(most * 1.12, 0.001), 1);
  } else {
    // By day the picture is seen as through a photographer's soft filter: the broad differences of light are drawn
    // together, the threads and torn edges of the gas stay as sharp as they are, and the deep blues and reds stay deep.
    vec3 sharp = lab(textureLod(image, at, 0.4).rgb * edge), base = lab(smoothAt(at, 5) * edge), broad = lab(smoothAt(at, 7) * edge);
    vec3 body = lab(smoothAt(at, 3) * edge);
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
const driftingDust = space + `
out vec4 tint;
void main() {
  uint seed = uint(gl_VertexID) * 11U;
  float speed = hash(seed+1U), age = time / (8.0 + 9.0 * speed) + hash(seed+2U);
  float life = fract(age);
  seed += uint(floor(age)) * 7013U;
  vec2 start = vec2(hash(seed+3U), hash(seed+4U));
  vec2 v = wind(start);
  // A grain follows one streamline for its entire lifetime, without orbiting its origin.
  vec2 at = start + v * (.035 + .035 * speed) * life / size;
  float z = near(start) + (hash(seed+5U) - .5) * .16;
  vec3 p = place(at + sway(at), z);
  // Anchor emission to ridges, not to uniform cloud or empty sky. Sample at
  // birth so a speck keeps the colour and brightness of the filament it left.
  vec3 gas = textureLod(image, start, 2.0).rgb;
  vec3 region = textureLod(image, start, 5.0).rgb;
  float peak = max(max(gas.r,gas.g),gas.b);
  float ridge = smoothstep(.008, .09, max(max(gas.r-region.r,gas.g-region.g),gas.b-region.b));
  float contrast = smoothstep(.035, .23, peak) * (1.0 - smoothstep(.50, .92, peak));
  float kind = pow(hash(seed+6U), 5.0);
  float fade = smoothstep(0.0,.22,life) * (1.0-smoothstep(.65,1.0,life));
  vec3 hue = gas / max(.12, peak);
  tint = vec4(hue, fade * rim(at) * contrast * (.09 + .33 * ridge + .28 * kind));
  gl_Position = vec4(p.xy, 0, 1);
  gl_PointSize = scale * (1.45 + 1.25 * kind + .36 * ridge) / clamp(p.z, .95, 1.24);
}`;
const grainVertex = space + `
out vec4 tint;
void main() {
  uint n = uint(gl_VertexID);
  vec4 r = vec4(hash(n * 4U + 1U), hash(n * 4U + 2U), hash(n * 4U + 3U), hash(n * 4U + 4U));
  float own = hash(n + 7919U), kind = pow(own, 14.0);
  vec2 at = r.xy;
  vec3 light = textureLod(image, at, 0.7).rgb;
  float top = max(light.r, max(light.g, light.b));
  // Grains gather where the gas is bright.
  gl_Position = vec4(2, 2, 0, 1); gl_PointSize = 0.0; tint = vec4(0);
  if (r.z > 0.06 + 1.1 * top) return;
  // They fill the depth around the gas they belong to, and turn slowly about their place.
  float z = near(at) + (r.w - 0.5) * (0.14 + 0.4 * kind) + 0.04 * own;
  float turn = time * (0.02 + 0.03 * own) + r.w * 6.2832;
  vec3 p = place(at + sway(at) + vec2(cos(turn), sin(turn)) * 0.0011 * (1.0 + 3.0 * kind), z);
  if (abs(p.x) > 1.04 || abs(p.y) > 1.04) return;
  float still = calm(p.xy, 0.88) * rim(at), closeness = 1.0 / p.z;
  gl_PointSize = (0.95 + 0.5 * r.w + 2.0 * kind) * closeness * scale;
  float glint = 0.72 + 0.28 * sin(time * (0.3 + r.z) + r.w * 40.0);
  vec3 hue = light / max(top, 0.02);
  if (dark > 0.5) tint = vec4(mix(light, hue, 0.15 + 0.4 * kind) * (0.26 + 0.6 * kind) * glint * still, 1);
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
// A stellar core was cut from the photo. Put it back on the very same triangle
// as its diffraction spikes. Only the background stars have independent parallax.
vec3 vertexAt(vec2 cell) {
  vec2 uv = cell / vec2(${columns}.0, ${rows}.0);
  return place(uv + sway(uv), near(uv));
}
vec3 stellarCore(vec2 uv) {
  vec2 grid = uv * vec2(${columns}.0, ${rows}.0);
  vec2 base = floor(grid), f = fract(grid);
  return vertexAt(base) * (1.0 - max(f.x, f.y)) + vertexAt(base + 1.0) * min(f.x, f.y)
      + vertexAt(base + (f.x > f.y ? vec2(1,0) : vec2(0,1))) * abs(f.x - f.y);
}
// Light passing a mass is bent: a star behind it is seen further out, drawn along the ring around it.
vec2 bend(vec2 seen, vec2 middle, float strength) {
  vec2 from = (seen - middle) * frame;
  float apart = max(length(from), 0.0001);
  return middle + from / apart * 0.5 * (apart + sqrt(apart * apart + 4.0 * strength * strength)) / frame;
}
layout(location = 0) in vec4 star; layout(location = 1) in vec4 look;
out vec4 tint; out vec2 corner; flat out vec2 sheet; flat out float cut; flat out float inside;
void main() {
  corner = vec2(gl_VertexID % 2, gl_VertexID / 2) * 2.0 - 1.0;
  float seed = hash(uint(gl_InstanceID) * 31U + 5U), far = star.w;
  // Stars lie at every depth, most of them behind the gas; the second set, smaller, is the far background.
  float z = far > 0.5 ? -1.4 - 1.2 * seed : look.w >= 0.0 ? 0.02 + 0.22 * seed : -0.75 + 0.95 * seed * seed;
  vec2 at = star.xy;
  if (hole.w > 0.0) {
    // The sky behind the black hole turns slowly past it.
    float turn = time * 0.0035;
    vec2 about = vec2(0.36, 0.22), from = (at - hole.xy) * size - about;
    at = hole.xy + (about + mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * from) / size;
    z = -1.2 - 0.8 * seed;
  }
  bool embedded = flow > 0.0 && far < .5 && hole.w == 0.0;
  vec3 p = embedded ? stellarCore(at) : place(at, z);
  if (embedded) p.z = 1.0;
  cut = look.w; sheet = vec2(mod(max(cut, 0.0), 6.0), floor(max(cut, 0.0) / 6.0));
  float glint = flow > 0.0 ? .94 + .05 * sin(.45 * time + seed * 60.0) : 0.86 + 0.14 * sin(time * (0.35 + seed) + seed * 60.0);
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
uniform sampler2D sprites; uniform float dark, flow; uniform vec4 hole;
flat in float inside; in vec4 tint; in vec2 corner; flat in vec2 sheet; flat in float cut; out vec4 color;
void main() {
  float d = length(corner);
  vec3 light;
  if (cut >= 0.0) light = texture(sprites, (sheet + 0.5 + corner * 0.49) / vec2(6, 4)).rgb * smoothstep(1.0, 0.45, d) * 1.5;
  else light = tint.rgb * (exp(-d * d * 9.0) + 0.16 * exp(-d * d * 2.6)) * smoothstep(1.0, 0.7, d) * 1.25;
  // The surrounding halo is already present in the photograph.
  if (flow > 0.0 && hole.w == 0.0 && cut >= 0.0) light *= 1.0 - smoothstep(.05, .105, d);
  light *= tint.a;
  if (dark > 0.5) { color = vec4(light, 0); return; }
  // By day a star is a white glint in the coloured light. On the bare page its white core would vanish and leave a ring:
  // there it is a small drop of its own colour.
  float top = max(light.r, max(light.g, light.b));
  vec3 ink = mix(mix(tint.rgb * tint.rgb, vec3(0.55, 0.60, 0.80), 0.35), vec3(1), inside);
  float load = smoothstep(mix(cut < 0.0 ? 0.12 : 0.4, 0.02, inside), 1.0, top) * mix(cut < 0.0 ? 0.5 : 0.3, 0.95, inside);
  color = vec4(ink * load, load);
}`;

const uniforms = ["flow", "image", "relief", "sprites", "frame", "size", "centre", "eye", "paper", "time", "scale", "dark", "quiet", "page", "hole"] as const;

export class Scene {
  private readonly gl: WebGL2RenderingContext;
  private readonly programs: { program: WebGLProgram; at: Record<string, WebGLUniformLocation | null> }[];
  private readonly count: number;
  // Every visit starts at another moment of the drift.
  private readonly phase = Array.from({ length: 6 }, () => Math.random() * 1000);

  private readonly ratio: number;
  private readonly flowing: boolean;
  constructor(canvas: HTMLCanvasElement, material: Material, private readonly nebula: Nebula) {
    this.flowing = !!material.flow;
    this.ratio = material.width / material.height;
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, powerPreference: "low-power" });
    if (!gl) throw new Error("WebGL is not available");
    this.gl = gl;
    this.programs = [[cloudVertex, this.flowing ? litCloud : cloudFragment], nebula.hole ? [streakVertex, streakFragment] : [this.flowing ? driftingDust : grainVertex, grainFragment], [starVertex, starFragment]].map((sources) => {
      const program = gl.createProgram();
      sources.forEach((source, index) => {
        const shader = gl.createShader(index ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER)!;
        gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader); gl.deleteShader(shader);
      });
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getAttachedShaders(program)!.map((shader) => gl.getShaderInfoLog(shader)).join("\n"));
      // Asked for once: each question goes to the graphics process and waits for its answer.
      return { program, at: Object.fromEntries(uniforms.map((name) => [name, gl.getUniformLocation(program, name)])) };
    });
    for (const { program, at } of this.programs) {
      gl.useProgram(program);
      gl.uniform1i(at.image, 0); gl.uniform1i(at.relief, 1); gl.uniform1i(at.sprites, 2);
      gl.uniform1f(at.flow, material.flow === "radial" ? 1 : this.flowing ? 2 : 0);
      gl.uniform1f(at.quiet, this.flowing ? 0 : 1); gl.uniform1f(at.page, ["sky", "around", "nowhere"].indexOf(nebula.page));
    }
    [material.image, material.depth, material.sprites].forEach((bitmap, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      const heightOnly = unit === 1 && !this.flowing;
      gl.texImage2D(gl.TEXTURE_2D, 0, heightOnly ? gl.R8 : gl.RGBA, heightOnly ? gl.RED : gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      bitmap.close();
    });
    if (this.flowing) {
      // Share neighbouring corners. Same triangles, one vertex evaluation per grid point.
      const indices = new Uint16Array(columns * rows * 6);
      for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
        const i = y * (columns + 1) + x, j = i + columns + 1;
        indices.set([i, i + 1, j + 1, i, j + 1, j], 6 * (y * columns + x));
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    }
    // The picture's own stars, and once more, mirrored and spread wide, as the far background beyond its borders.
    // Around a black hole the picture is shown much larger than the sky: the stars are brought closer together.
    const pack = nebula.hole ? 0.42 : 1, packed = (value: number) => 0.5 + (value - 0.5) * pack;
    this.count = material.stars.reduce((n, star) => n + (star[6] >= 0 ? 1 : 2), 0);
    const points = new Float32Array(this.count * 8);
    let offset = 0;
    for (const [sx, sy, radius, red, green, blue, cut = -1, half = 0] of material.stars) {
      const x = packed(sx), y = packed(sy), r = radius * pack;
      points.set([x, y, cut >= 0 ? half * pack : r, 0, red, green, blue, cut], offset);
      offset += 8;
      if (cut < 0) {
        points.set([(1 - x) * 2.4 - 0.7, y * 2.4 - 0.7, r * 0.6, 1, red, green, blue, -1], offset);
        offset += 8;
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
    for (const at of [0, 1]) { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 32, at * 16); gl.vertexAttribDivisor(at, 1); }
  }

  /** The viewpoint's place at a moment: slow swings whose periods share no common multiple, so it never comes back. */
  private eye(time: number) {
    const swing = (index: number, ...parts: [number, number][]) => parts.reduce((sum, [much, period]) => sum + much * Math.sin((time + this.phase[index]) * 2 * Math.PI / period), 0);
    if (this.flowing) return [
      swing(0, [.045, 72], [.008, 40.3]), swing(1, [.029, 85], [.006, 47.7]), swing(2, [.012, 104], [.003, 58.8]),
    ];
    return [swing(0, [0.062, 97], [0.026, 41.3]), swing(1, [0.036, 83], [0.016, 53.9]), swing(2, [0.055, 127], [0.022, 67.7])];
  }

  draw(view: View, time: number) {
    const { gl, ratio, nebula } = this, canvas = gl.canvas as HTMLCanvasElement;
    const width = Math.round(view.width * view.scale), height = Math.round(view.height * view.scale);
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    gl.viewport(0, 0, width, height);
    // Lengths are in halves of the window's height. The picture covers the window with room for the drift.
    const frame = [view.width / view.height, 1];
    const dark = this.flowing || view.dark;
    const high = (!this.flowing && nebula.whole ? 2 * Math.min(1, frame[0] / 1.25) : Math.max(2, 2 * frame[0] / ratio)) * nebula.zoom, size = [high * ratio, high];
    // As far off centre as asked, but never so far that the picture's border comes into the window.
    const centre = nebula.centre.map((value, axis) => { const spare = Math.max(0, 0.465 - (frame[axis] * 1.1 + 0.08) / size[axis]); return 0.5 + Math.max(-spare, Math.min(spare, value - 0.5)); });
    const eye = this.eye(time);
    this.programs.forEach(({ program, at }, index) => {
      gl.useProgram(program);
      gl.uniform2fv(at.frame, frame); gl.uniform2fv(at.size, size); gl.uniform2fv(at.centre, centre);
      gl.uniform3fv(at.eye, eye); gl.uniform3fv(at.paper, view.paper);
      gl.uniform1f(at.time, time); gl.uniform1f(at.scale, view.scale); gl.uniform1f(at.dark, Number(dark));
      gl.uniform4f(at.hole, nebula.hole?.x ?? 0, nebula.hole?.y ?? 0, (nebula.hole?.ring ?? 0) * size[0], Number(Boolean(nebula.hole)));
      if (!index) {
        gl.disable(gl.BLEND);
        const [r, g, b] = dark ? [0.03, 0.028, 0.051] : view.paper;
        gl.clearColor(r, g, b, 1); gl.clear(gl.COLOR_BUFFER_BIT);
        if (this.flowing) gl.drawElements(gl.TRIANGLES, columns * rows * 6, gl.UNSIGNED_SHORT, 0);
        else gl.drawArrays(gl.TRIANGLES, 0, columns * rows * 6);
        return;
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, dark ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
      if (index === 1) gl.drawArrays(nebula.hole ? gl.LINES : gl.POINTS, 0, nebula.hole ? streaks * 12 : this.flowing ? motes : grains);
      else gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
    });
  }

  release() {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
    this.gl.canvas.width = this.gl.canvas.height = 0;
  }
}
