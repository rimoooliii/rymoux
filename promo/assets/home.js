// The promotion page's scenes. Each pinned section gets its progress from the scroll position; what moves is drawn only
// while it is on screen. The nebula is the app's own (nebula.js), the mark in grains is grains.js.
const between = (p, a, b) => Math.min(1, Math.max(0, (p - a) / (b - a))), soft = (v) => v * v * (3 - 2 * v), smooth = (p, a, b) => soft(between(p, a, b));
const $ = (selector, from = document) => from.querySelector(selector), $$ = (selector, from = document) => [...from.querySelectorAll(selector)];
const make = (tag, text = "", name = "") => Object.assign(document.createElement(tag), { textContent: text, className: name });
const inView = (node, room = 0) => { const { top, bottom } = node.getBoundingClientRect(); return top < innerHeight * (1 - room) && bottom > innerHeight * room; };
const pins = $$("[data-pin]").map((node) => ({ node, name: node.dataset.pin, p: 0, seen: false, steps: $$("[data-in]", node).map((step) => ({ step, span: step.dataset.in.split(" ").map(Number) })) }));
const pin = Object.fromEntries(pins.map((item) => [item.name, item]));

for (const node of $$("[data-tex]")) katex.render(node.dataset.tex, node, { displayMode: true, output: "html" });

/** Takes a text apart into letters (words in English), each knowing its number; a mark of punctuation stays with its letter. */
function letters(node, english) {
  let n = 0;
  for (const text of [...node.childNodes]) {
    if (text.nodeType === Node.ELEMENT_NODE) { if (text.tagName !== "BR") letters(text, english); continue; }
    const parts = english ? text.textContent.match(/\S+\s*/g) ?? [] : text.textContent.trim().match(/[A-Za-z]+|\s|[^\s][，。、：；？！]?/gu) ?? [];
    text.replaceWith(...parts.map((part) => { const one = make("i", part); one.style.setProperty("--n", n); one.style.setProperty("--dx", Math.sin(n * 12.9) * 2.2); one.style.setProperty("--dy", Math.cos(n * 7.3) * 1.8); n++; return one; }));
  }
}
for (const node of $$("section h2, .title h1, .quote")) { node.classList.add("kinetic"); for (const side of node.children) if (side.matches(".zh, .en")) letters(side, side.matches(".en")); }
const arriving = $$("h2.kinetic, h1.kinetic");

// The opening goes by itself after a moment; scrolling can only hurry it.
const started = calm ? 0 : performance.now() + 1900;
let opened = 0;

// The nebula: how much of it is night, how calm its middle is, and whether it is there at all.
const sky = { canvas: $("#sky"), draw: undefined, night: 1, quiet: 1, shown: 0, time: 40, last: 0 };
nebula.openSky(sky.canvas).then((draw) => { sky.draw = draw; if (calm) update(); }).catch((error) => console.warn(error));
// The mark in grains, between its whole form and the nebula: at the beginning outwards, at the end back again.
const grains = { canvas: $("#grains"), draw: calm ? undefined : openGrains($("#grains")), burst: 0, open: 0, on: false };
const wheel = () => performance.now() / 1000 * 0.05;

// The questions light up word by word (letter by letter in Chinese).
const asked = $$(".asked blockquote p").map((node) => {
  const parts = node.lang === "en" ? node.textContent.split(/(?<= )/) : [...node.textContent];
  node.replaceChildren(...parts.map((part) => make("i", part)));
  return { node, words: [...node.children], lit: -1 };
});

function update() {
  const high = innerHeight;
  for (const item of pins) {
    const { top, height } = item.node.getBoundingClientRect();
    item.seen = top < high && top + height > 0;
    if (!item.seen) continue;
    item.p = between(-top, 0, height - high);
    for (const { step, span: [from, to] } of item.steps) {
      const before = from === 0 ? 1 : smooth(item.p, from, from + 0.045), after = to === 1 ? 0 : smooth(item.p, to - 0.045, to), on = before * (1 - after);
      step.style.setProperty("--on", on);
      step.style.setProperty("--from", after > 0 ? -1 : 1);
      step.style.visibility = on ? "visible" : "hidden";
    }
  }
  for (const node of arriving) if (inView(node, 0.1)) node.classList.add("in");
  for (const item of asked) {
    const { top, height } = item.node.getBoundingClientRect();
    if (!height) continue;
    const lit = Math.round(item.words.length * between(high * 0.8 - top, 0, height + high * 0.22));
    if (lit !== item.lit) { item.words.forEach((word, at) => word.classList.toggle("lit", at < lit)); item.lit = lit; }
  }
  for (const node of tilted) { const { top } = node.getBoundingClientRect(); node.style.setProperty("--up", calm ? 1 : smooth(high - top, high * 0.02, high * 0.72)); }
  for (const card of cards) card.style.setProperty("--rise", calm ? 1 : smooth(high - card.getBoundingClientRect().top, 0, high * 0.42));
  for (const item of pins) if (item.name === "shown" && item.seen) item.node.style.setProperty("--second", smooth(item.p, 0.36, 0.64));
  $(".board").style.setProperty("--rise", calm ? 1 : smooth(high - $(".desk").getBoundingClientRect().top, high * 0.05, high * 0.75));

  const { opening, dawn, letters, closing } = pin;
  // Rose; the mark breaks into grains that wheel out into the night; then the title.
  opened = Math.max(opened, opening.p > 0.02 ? between(opening.p, 0.02, 0.6) : 0, calm ? 0 : between(performance.now(), started, started + 4200));
  if (calm) opened = between(opening.p, 0, 0.6);
  const open = smooth(opened, 0.08, 0.66) ** 0.8;
  opening.node.style.setProperty("--open", open);
  grains.open = open;
  opening.node.style.setProperty("--turn", wheel() + "rad");
  $(".opening .rose img").style.opacity = opened > 0.001 && grains.draw ? 0 : 1;
  $(".title").style.setProperty("--on", smooth(opened, 0.66, 0.86));
  $(".title h1").classList.toggle("in", opened > 0.66);
  // Night gives way from the right, and rests where it is half and half.
  sky.night = dawn.seen ? 1 - 0.5 * smooth(dawn.p, 0.16, 0.4) - 0.5 * smooth(dawn.p, 0.58, 0.84) : closing.seen || letters.seen ? 0 : 1;
  dawn.node.style.setProperty("--night", sky.night);
  dawn.node.style.setProperty("--edge", smooth(1 - sky.night, 0, 0.04) * smooth(sky.night, 0, 0.04));
  const alone = smooth(closing.p, 0.04, 0.14) * (1 - smooth(closing.p, 0.3, 0.38)), rosy = smooth(closing.p, 0.4, 0.68), home = smooth(closing.p, 0.34, 0.86);
  for (const [name, value] of Object.entries({ alone, rosy, whole: home > 0.999 || !grains.draw ? 1 : 0, said: smooth(closing.p, 0.86, 0.97) })) closing.node.style.setProperty("--" + name, value);
  grains.on = Boolean(grains.draw) && ((opening.seen && opened > 0.001 && opened < 1) || (closing.seen && closing.p > 0.34 && home <= 0.999));
  grains.canvas.style.opacity = grains.on ? 1 : 0;
  grains.burst = closing.seen ? 1 - home : opened;
  sky.quiet = closing.seen && !dawn.seen ? 0 : 1;
  const edge = (item, lead) => { const { top, bottom } = item.node.getBoundingClientRect(); return smooth(high - top, 0, high * lead) * smooth(bottom, high * 0.35, high); };
  sky.shown = opening.seen ? smooth(opening.node.getBoundingClientRect().bottom, high * 0.25, high) : dawn.seen ? edge(dawn, 0.9) : closing.seen ? edge(closing, 0.9) : 0;
  if (closing.seen && closing.p >= 0.5) sky.shown = rosy < 1 ? 1 : 0;
  sky.canvas.style.opacity = sky.shown;

  letters.node.style.setProperty("--drawn", smooth(letters.p, 0.52, 0.9));
  $$(".path li").forEach((line, at) => line.style.setProperty("--lit", smooth(letters.p, 0.51 + at * 0.115, 0.57 + at * 0.115)));

  // The ground: that of the section in the middle of the window; inside the scenes, that of the moment.
  const ground = opening.seen && opening.node.getBoundingClientRect().bottom > high / 2 ? opened > 0.34 ? "dark" : "rose"
    : dawn.seen && dawn.p > 0 && dawn.p < 1 ? sky.night > 0.5 ? "dark" : "light"
    : closing.seen && closing.p > 0.52 ? "rose" : grounds.findLast((section) => section.getBoundingClientRect().top <= high / 2)?.dataset.on;
  if (ground && root.dataset.ground !== ground) root.dataset.ground = ground;
  if (calm) { paintSky(0); drawSheets(0); drawPlanets(0); }
}
follow = update;

function paintSky(now) {
  if (!sky.draw || !sky.shown || (now && now - sky.last < 30)) return;
  sky.time += now ? Math.min(0.1, (now - sky.last) / 1000) : 0;
  sky.last = now;
  sky.draw(innerWidth, innerHeight, sky.time, sky.night, sky.quiet);
}
function drawGrains() {
  if (!grains.on) return;
  const rose = $(pin.closing.seen ? ".closing .rose img" : ".opening .rose img"), size = rose.offsetWidth, box = rose.offsetParent && pin.closing.seen ? innerHeight / 2 - (rose.offsetTop + size / 2) : 0;
  grains.draw(innerWidth, innerHeight, size, pin.closing.seen ? 0 : wheel(), grains.burst, performance.now() / 1000, pin.closing.seen ? -100 : size * 0.0712 + grains.open ** 2 * 0.76 * Math.max(innerWidth, innerHeight), box * (1 - grains.burst));
}

// Two honeycombs of carbon. The view draws back from one ring of atoms to the whole sheet; a second sheet comes and turns,
// and at 1.1° a larger pattern appears by itself. Where atom lies on atom the electrons gather: there it glows.
const sheets = (() => {
  const canvas = $(".science .art"), gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
  const program = gl.createProgram();
  for (const [kind, source] of [[gl.VERTEX_SHADER, `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID % 2, gl_VertexID / 2) * 4.0 - 1.0, 0, 1); }`], [gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; uniform vec2 size; uniform float scale, turn, one, two, wide, time, gather; out vec4 color;
const vec2 cell = vec2(1.0, 1.7320508); const float bond = 0.57735027;
vec2 nearest(vec2 p) { vec2 a = p - cell * round(p / cell), b = p - cell * 0.5; b -= cell * round(b / cell); return dot(a, a) < dot(b, b) ? a : b; }
// Light of the atoms (x) and of the bonds between them (y); \`px\` is a pixel in units of the lattice.
vec2 sheet(vec2 p, float px) {
  float atom = min(length(nearest(p)), length(nearest(p - vec2(0, bond))));
  // The bonds are where two rings meet: equally far from both their middles.
  vec2 c = nearest(p + vec2(0, bond)); float first = length(c), second = 1e9;
  for (int i = 0; i < 6; i++) { float a = float(i) * 1.0471976; second = min(second, length(c - vec2(cos(a), sin(a)))); }
  float core = max(0.085, 1.15 * px);
  return vec2(smoothstep(core + px, core - px * 0.4, atom) + 0.55 * exp(-atom * atom * 26.0), smoothstep(0.022 + 1.6 * px, 0.0, second - first) );
}
void main() {
  vec2 at = (gl_FragCoord.xy - size * 0.5) / scale, p = at / wide; float half_ = turn * 0.5, px = 1.0 / wide / scale;
  mat2 left = mat2(cos(half_), sin(half_), -sin(half_), cos(half_)), right = transpose(left);
  vec2 a = left * p, b = right * p, first = sheet(a, px), second = sheet(b, px);
  float close = smoothstep(26.0, 90.0, wide), far = length(gl_FragCoord.xy - size * 0.5) / size.y;
  float wave = 0.62 + 0.38 * sin(length(p) * 5.2 - time * 2.2) * close;
  vec3 warm = vec3(0.98, 0.62, 0.42), cool = vec3(0.45, 0.66, 1.0);
  vec3 light = (warm * first.x * wave + warm * 0.5 * first.y * close) * one + (cool * second.x * wave + cool * 0.5 * second.y * close) * two;
  light *= mix(0.36, 0.95, close) * smoothstep(1.25, 0.2, far);
  // How far the two sheets are out of step here.
  float stack = length(nearest(a - b)), here = exp(-stack * stack * 17.0);
  light += (vec3(1.0, 0.50, 0.24) * here * 0.62 + vec3(0.36, 0.30, 0.75) * exp(-stack * stack * 5.0) * 0.20) * gather * two * (0.86 + 0.14 * sin(time * 1.4 + p.x * 0.2)) * (0.35 + 0.65 * (first.x + second.x));
  light += vec3(0.95, 0.42, 0.22) * here * gather * two * 0.13;
  color = vec4(vec3(0.0824, 0.0745, 0.0706) + light, 1);
}`]]) { const shader = gl.createShader(kind); gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader); }
  gl.linkProgram(program); gl.useProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  return { canvas, gl, at: Object.fromEntries(["size", "scale", "turn", "one", "two", "wide", "time", "gather"].map((name) => [name, gl.getUniformLocation(program, name)])) };
})();
function drawSheets(now) {
  if (!pin.science.seen) return;
  const { canvas, gl, at } = sheets, { p } = pin.science, scale = Math.min(devicePixelRatio, 2), width = Math.round(innerWidth * scale), high = Math.round(innerHeight * scale);
  if (canvas.width !== width || canvas.height !== high) { canvas.width = width; canvas.height = high; }
  const turned = smooth(p, 0.63, 0.75) * 1.1;
  gl.viewport(0, 0, width, high);
  gl.uniform2f(at.size, width, high); gl.uniform1f(at.scale, scale); gl.uniform1f(at.turn, turned * Math.PI / 180); gl.uniform1f(at.time, now / 1000);
  gl.uniform1f(at.one, smooth(p, 0.33, 0.42)); gl.uniform1f(at.two, smooth(p, 0.56, 0.63)); gl.uniform1f(at.gather, smooth(p, 0.68, 0.82));
  gl.uniform1f(at.wide, innerHeight * 0.34 * (8.5 / (innerHeight * 0.34)) ** smooth(p, 0.43, 0.63));
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  $(".angle output").textContent = turned.toFixed(1);
}

// The planets: mean distances (astronomical units, drawn closer together further out) and true periods in years. The view
// begins low above the plane, rises, and falls towards Mercury.
const planets = [[0.387, 0.2408, "185 163 141", 3.4], [0.723, 0.6152, "232 200 146", 5], [1, 1, "134 178 214", 5.2], [1.524, 1.8808, "214 118 84", 4.2], [5.203, 11.862, "222 182 142", 12], [9.537, 29.457, "226 206 152", 10], [19.19, 84.02, "168 208 208", 7.4], [30.07, 164.8, "124 154 220", 7]];
const system = { canvas: $(".planets .art"), years: 6.2, stars: Array.from({ length: 420 }, () => [Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random()]) };
function drawPlanets(passed) {
  if (!pin.planets.seen) return;
  const { canvas } = system, { p } = pin.planets, scale = Math.min(devicePixelRatio, 2), wide = innerWidth, high = innerHeight, c = canvas.getContext("2d");
  if (canvas.width !== Math.round(wide * scale) || canvas.height !== Math.round(high * scale)) { canvas.width = Math.round(wide * scale); canvas.height = Math.round(high * scale); }
  system.years += passed / 6;
  const closer = smooth(p, 0.46, 0.7), low = 0.26 + 0.74 * smooth(p, 0.1, 0.6), yaw = -0.5 + 0.55 * smooth(p, 0, 0.6) + system.years * 0.006;
  const reach = Math.max(wide * 0.52, high * 0.6), far = (a) => reach * (a / 30.07) ** 0.44, zoom = (Math.min(wide, high) * 0.26 / far(0.387)) ** closer;
  const seen = 0.45 + 0.55 * smooth(p, 0.12, 0.26), middle = [wide / 2, high * (0.5 - 0.12 * closer)];
  c.setTransform(scale, 0, 0, scale, 0, 0); c.globalCompositeOperation = "source-over"; c.globalAlpha = 1; c.fillStyle = "#151312"; c.fillRect(0, 0, wide, high);
  c.globalCompositeOperation = "lighter"; c.fillStyle = "#e9dcc8";
  for (const [x, y, depth] of system.stars) { const drift = (1 + depth * 0.5) * (1 + closer * (0.25 + depth * 1.1)); c.globalAlpha = 0.12 + 0.5 * depth * depth; const s = 0.7 + depth * depth * 1.3; c.fillRect(wide / 2 + x * wide * 0.6 * drift, high / 2 + y * high * 0.6 * drift, s, s); }
  const flat = (x, y) => [middle[0] + (x * Math.cos(yaw) - y * Math.sin(yaw)), middle[1] + (x * Math.sin(yaw) + y * Math.cos(yaw)) * low];
  const orbit = (draw) => { c.save(); c.translate(...middle); c.scale(1, low); c.rotate(yaw); draw(); c.restore(); };
  const discs = [];
  planets.forEach(([a, period, colour, size], at) => {
    const r = far(a) * zoom, turn = -system.years / period * 2 * Math.PI - at * 2.2, own = seen * (at ? 1 - closer : 1 - smooth(p, 0.58, 0.68));
    if (own < 0.01) return;
    // Each draws a crescent behind it, like the arms of the mark.
    orbit(() => {
      c.globalAlpha = own; c.lineWidth = 1; c.strokeStyle = "rgb(230 223 208 / 0.13)"; c.beginPath(); c.arc(0, 0, r, 0, 2 * Math.PI); c.stroke();
      const tail = c.createConicGradient(turn, 0, 0); tail.addColorStop(0, `rgb(${colour} / 0.9)`); tail.addColorStop(0.14, `rgb(${colour} / 0.28)`); tail.addColorStop(0.36, `rgb(${colour} / 0)`); tail.addColorStop(1, `rgb(${colour} / 0)`);
      c.strokeStyle = tail;
      for (const [width, much] of [[size * 3.4, 0.14], [size * 1.5, 0.4], [size * 0.5, 0.9]]) { c.globalAlpha = own * much; c.lineWidth = width; c.beginPath(); c.arc(0, 0, r, turn, turn + 2.3); c.stroke(); }
    });
    discs.push([...flat(r * Math.cos(turn), r * Math.sin(turn)), size, colour, own]);
  });
  const ball = ([x, y, size, colour, own]) => { const light = c.createRadialGradient(x, y, 0, x, y, size * 3.2); light.addColorStop(0, "rgb(255 250 240 / 1)"); light.addColorStop(0.24, `rgb(${colour} / 1)`); light.addColorStop(0.34, `rgb(${colour} / 0.35)`); light.addColorStop(1, `rgb(${colour} / 0)`); c.globalAlpha = own; c.fillStyle = light; c.beginPath(); c.arc(x, y, size * 3.2, 0, 7); c.fill(); };
  discs.forEach(ball);
  // Mercury alone: its ellipse with the true eccentricity, and where the ellipse goes, much exaggerated.
  const alone = smooth(p, 0.58, 0.7);
  if (alone) {
    const a = far(0.387) * zoom, e = 0.2056, drawn = smooth(p, 0.62, 0.97) * 16, point = (round) => { const angle = -round * 2 * Math.PI, r = a * (1 - e * e) / (1 + e * Math.cos(angle)), whole = angle - round * 0.3927; return flat(r * Math.cos(whole), r * Math.sin(whole)); };
    c.lineWidth = 1.5; c.strokeStyle = "rgb(240 168 128)";
    for (let i = 0; i < drawn * 72; i++) { c.globalAlpha = alone * (0.13 + 0.75 * (i / (drawn * 72)) ** 4); c.beginPath(); c.moveTo(...point(i / 72)); c.lineTo(...point((i + 1) / 72)); c.stroke(); }
    ball([...point(drawn), 7, "240 190 160", alone]);
  }
  const glow = (5 + 10 * closer) * 9, sun = c.createRadialGradient(...middle, 0, ...middle, glow);
  sun.addColorStop(0, "rgb(255 246 228 / 1)"); sun.addColorStop(0.1, "rgb(255 226 178 / 0.95)"); sun.addColorStop(0.24, "rgb(244 160 104 / 0.3)"); sun.addColorStop(1, "rgb(238 140 90 / 0)");
  c.globalAlpha = seen; c.fillStyle = sun; c.beginPath(); c.arc(...middle, glow, 0, 7); c.fill();
}

// Windows: the light under the pointer, the divider between night and day, the stack that turns by itself.
const tilted = $$(".tilt"), cards = $$(".close article");
for (const figure of $$("[data-crop]")) figure.dataset.crop.split(" ").forEach((value, at) => figure.style.setProperty(["--x", "--y", "--z"][at], value));
for (const box of $$(".frame")) box.addEventListener("pointermove", (event) => { const { left, top } = box.getBoundingClientRect(); box.style.setProperty("--mx", event.clientX - left + "px"); box.style.setProperty("--my", event.clientY - top + "px"); });
{
  const box = $(".slide"), range = Object.assign(make("input"), { type: "range", min: 0, max: 100, value: 50 });
  const place = () => { box.append(range, make("div", "", "handle")); };
  range.setAttribute("aria-label", "深色 / 浅色 · Dark / light");
  range.addEventListener("input", () => box.style.setProperty("--cut", range.value + "%"));
  place();
  // The pictures are put in again when the language changes.
  new MutationObserver(() => { if (!range.isConnected) place(); }).observe(box, { childList: true });
}
const tour = { at: 0, tabs: $$(".tabs button"), held: false, since: 0 };
function deal(at) {
  tour.at = at; tour.since = performance.now();
  const cards = $$(".deck > .half"), count = cards.length;
  cards.forEach((card, index) => { const behind = (index - at + count) % count; card.classList.toggle("gone", behind === count - 1); card.style.setProperty("--behind", Math.min(behind, 2)); });
  tour.tabs.forEach((tab, index) => tab.setAttribute("aria-pressed", index === at));
  $$(".tour figcaption > span").forEach((words, index) => words.classList.toggle("now", index === at));
}
tour.tabs.forEach((tab, at) => tab.addEventListener("click", () => { tour.held = true; $(".tabs").classList.remove("running"); deal(at); }));
new MutationObserver(() => deal(tour.at)).observe($(".deck"), { childList: true });
deal(0);
if (!calm) $(".tabs").classList.add("running");

// The greeting changes its language.
const greeting = $(".greeting");
greeting.append(...[["下午好", ""], ["Good afternoon", "en"]].map(([text, lang]) => { const side = make("span"); side.lang = lang || "zh-CN"; side.append(...[...text].map((one, n) => { const letter = make("i", one); letter.style.setProperty("--n", n); return letter; })); return side; }));
greeting.firstChild.classList.add("now");

// The keyboard: chords press themselves one after another; the visitor's own keys move it too.
const rows = ["` 1 2 3 4 5 6 7 8 9 0 - = ⌫:1.5", "⇥:1.5 Q W E R T Y U I O P [ ] \\", "⇪:1.8 A S D F G H J K L ; ' ↩:1.8", "⇧:2.35 Z X C V B N M , . / ⇧:2.35", "fn ⌃ ⌥ ⌘:1.3 ␣:5.4 ⌘:1.3 ⌥ ← ↕ →"];
$(".board").append(...rows.map((row) => { const line = make("div", "", "row"); line.append(...row.split(" ").map((entry) => { const [name, width] = entry.split(/(?<=.):/), key = make("span", name === "␣" ? "" : name, "key"); key.dataset.key = name; if (width) key.style.setProperty("--w", width); return key; })); return line; }));
const keyOf = (name) => $(`.key[data-key="${CSS.escape(name)}"]`);
const chords = [["⌘N", "新会话", "New conversation"], ["⌘⇧I", "换 agent 和模型", "Change agent and model"], ["⌘J", "代码栏", "Code column"], ["⌘R", "运行", "Run"], ["⌘K", "搜索全部对话", "Search conversations"], ["⌘/", "全部操作", "Every command"]];
let chord = 0, chosen = false;
function press(at) {
  chord = at;
  $$(".key.down").forEach((key) => key.classList.remove("down"));
  [...chords[at][0]].forEach((name, order) => setTimeout(() => { if (chord === at) keyOf(name).classList.add("down"); }, calm ? 0 : order * 130));
  tell(at);
}
/** Says what a chord does. */
function tell(at) {
  $(".does").replaceChildren(...both(chords[at].slice(1)));
  $$(".chords button").forEach((button, index) => button.setAttribute("aria-pressed", index === at));
}
$(".chords").append(...chords.map(([keys, ...names], at) => { const button = make("button"); button.type = "button"; button.title = keys; button.append(...both(names)); button.onclick = () => { chosen = true; press(at); }; return button; }));
press(0);
const caps = { Meta: "⌘", Shift: "⇧", Alt: "⌥", Control: "⌃", Enter: "↩", Tab: "⇥", Backspace: "⌫", CapsLock: "⇪", " ": "␣", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↕", ArrowDown: "↕" };
for (const [type, down] of [["keydown", true], ["keyup", false]]) addEventListener(type, (event) => {
  const key = keyOf(caps[event.key] ?? event.key.toUpperCase());
  if (!key || !inView($(".desk"))) return;
  if (down && !chosen) { chosen = true; $$(".key.down").forEach((other) => other.classList.remove("down")); }
  key.classList.toggle("down", down);
  const held = $$(".key.down").map((one) => one.dataset.key).sort().join(""), known = chords.findIndex(([keys]) => [...keys].sort().join("") === held);
  if (known >= 0) tell(known);
  // While ⌘ is held the system does not tell that another key was released.
  if (!down && event.key === "Meta") $$(".key.down").forEach((other) => other.classList.remove("down"));
});
if (!calm) {
  setInterval(() => { if (!chosen && inView($(".desk"))) press((chord + 1) % chords.length); }, 2600);
  setInterval(() => { if (inView(greeting)) [...greeting.children].forEach((side) => side.classList.toggle("now")); }, 3200);
}

let before = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const passed = Math.min(0.1, (now - before) / 1000);
  before = now;
  if (pin.opening.seen && now >= started && opened < 1) update();
  else if (pin.opening.seen) pin.opening.node.style.setProperty("--turn", wheel() + "rad");
  if (document.hidden) return;
  // The stack turns only while it is looked at.
  if (!tour.held && !inView($(".deck"), 0.2)) tour.since = now;
  if (!tour.held && now - tour.since > 5200) deal((tour.at + 1) % tour.tabs.length);
  paintSky(now); drawGrains(); drawSheets(now); drawPlanets(passed);
}
update();
if (!calm) requestAnimationFrame(frame);
