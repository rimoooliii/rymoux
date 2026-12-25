// The film as it will run (storyboard.md): the opening and the end are finished, the rest waits for its pictures in
// ../shots (<id>.mp4, or <id>.png until then). Space plays, ← → move a second, film.html?clean shows the picture alone.
const scenes = [
  { from: 0, to: 5, about: ["全屏粉色，标缓缓转动，中心张开，夜色降临", "The mark turns on rose; its centre opens and night falls"] },
  { from: 5, to: 10, shot: "home-dark", full: true, about: ["一颗星亮起，星云展开，首页浮现，打出第一句", "A star, the nebula around it, then the opening page; the first line is typed"] },
  { from: 10, to: 14, shot: "physics-ask", keys: ["↩"], says: ["从薛定谔方程，到魔角石墨烯。", "From Schrödinger’s equation to magic-angle graphene."], about: ["整段输入浮现，停住", "The whole question appears and rests"] },
  { from: 14, to: 20, shot: "physics-formula", about: ["公式一行行出现，慢慢推近", "The derivation appears line by line; a slow push in"] },
  { from: 20, to: 25, shot: "physics-figure", about: ["超流刚度的曲线", "The curve of the superfluid stiffness"] },
  { from: 25, to: 30, shot: "solar-ask", keys: ["⌘N", "⌘⇧I"], says: ["从八大行星，到每世纪 43 角秒。", "From eight planets to 43 arcseconds a century."], about: ["新会话，换成 Claude Code", "A new conversation, now with Claude Code"] },
  { from: 30, to: 36, shot: "solar-code", keys: ["⌘J", "⌘R"], about: ["代码栏展开，测试一条条通过", "The code column opens; the tests pass one by one"] },
  { from: 36, to: 41, shot: "solar-page", about: ["八颗行星转动，和片头的标呼应", "Eight planets turning, an echo of the mark"] },
  { from: 41, to: 46, shot: "home-dark", then: "home-light", full: true, keys: ["⌘N"], about: ["同一片星云，由深入浅，天亮了", "The same nebula, from dark to light: day breaks"] },
  { from: 46, to: 51, shot: "hegel-ask", keys: ["⌘⇧I"], says: ["从一句黑格尔，到今天的争论。", "From a line of Hegel to the debate today."], about: ["换成 Gemini，第三段输入", "Now with Gemini, the third question"] },
  { from: 51, to: 58, shot: "hegel-text", about: ["长文像书页一样展开", "The long answer unfolds like the pages of a book"] },
  { from: 58, to: 63, shot: "hegel-map", about: ["概念关系图，居中停住", "The map of concepts, held in the middle"] },
  { from: 63, to: 67, shot: "home-light", then: "home-english", full: true, about: ["界面从中文化成英文", "The interface turns from Chinese into English"] },
  { from: 67, to: 71, shot: "nebula-light", full: true, keys: ["⌘⇧B"], about: ["界面退去，只剩星云", "The interface withdraws; the nebula remains"] },
  { from: 71, to: 76, says: ["从容，抵达深处。", "At ease in the depths."], about: ["星云淡成粉色，标回到中央，标题出现", "The nebula fades to rose, the mark returns, the title appears"] },
];
const length = scenes.at(-1).to, night = [5, 43.5];

const $ = (selector) => document.querySelector(selector);
const stage = $(".film"), layers = $(".layers"), says = $(".says"), keys = $(".keycaps"), line = $(".line"), about = $(".about");
const clamp = (value) => Math.min(1, Math.max(0, value)), ease = (value) => { const v = clamp(value); return v * v * (3 - 2 * v); };
/** 0 before a, 1 after b, smoothly between. */
const over = (t, a, b) => ease((t - a) / (b - a));

for (const scene of scenes) {
  if (!scene.shot) continue;
  scene.box = document.createElement("div");
  scene.box.className = "window" + (scene.full ? " full" : "");
  scene.halves = [scene.shot, scene.then].filter(Boolean).map((id) => { const half = document.createElement("div"); half.className = "half"; half.dataset.id = id; scene.box.append(half); return half; });
  layers.append(scene.box);
}
function load() {
  for (const half of layers.querySelectorAll(".half")) {
    const id = half.dataset.id, video = document.createElement("video");
    half.classList.toggle("dark", shots[id].ground === "dark");
    video.muted = true; video.playsInline = true; video.preload = "auto";
    video.onloadeddata = () => half.replaceChildren(video);
    video.onerror = () => fill(half, id);
    video.src = `../shots/${id}.mp4`;
  }
}
load();
new MutationObserver(() => { load(); draw(); }).observe(root, { attributeFilter: ["lang"] });

for (const scene of scenes) {
  const part = document.createElement("button");
  part.type = "button"; part.style.flexGrow = scene.to - scene.from;
  part.setAttribute("aria-label", `${scenes.indexOf(scene) + 1}`);
  part.className = scene.from >= night[0] && scene.from < night[1] ? "dark" : "";
  part.onclick = () => { t = scene.from + 0.01; draw(); };
  line.append(part);
}

let t = Number(new URLSearchParams(location.search).get("t") ?? 0), playing = false, last = 0;
if (new URLSearchParams(location.search).has("clean")) document.body.classList.add("clean");
function draw() {
  const english = root.lang === "en" ? 1 : 0, now = scenes.find(({ to }) => t < to) ?? scenes.at(-1), number = scenes.indexOf(now) + 1;
  // The two ends: rose, the mark on it, and the night that comes out of its centre.
  const opening = over(t, 3.1, 5), closing = over(t, 71, 72.6);
  stage.style.setProperty("--open", opening * opening);
  stage.style.setProperty("--end", closing);
  stage.style.setProperty("--turn", t < 10 ? `${t * 5}deg` : `${-24 * (1 - over(t, 71, 74.6))}deg`);
  stage.style.setProperty("--title", over(t, 73.2, 74.4));
  stage.style.setProperty("--star", over(t, 4.9, 5.6) * (1 - over(t, 6.2, 7.4)));
  stage.classList.toggle("day", t >= night[1]);
  for (const scene of scenes) {
    if (!scene.box) continue;
    const first = scene.shot === "home-dark" && scene.from === 5;
    const shown = first ? over(t, 5.6, 7.2) * (1 - over(t, scene.to - 0.3, scene.to + 0.3)) : over(t, scene.from - 0.3, scene.from + 0.3) * (1 - over(t, scene.to - 0.3, scene.to + 0.3));
    scene.box.style.opacity = shown;
    scene.box.style.visibility = shown ? "visible" : "hidden";
    if (!shown) { scene.halves.forEach((half) => half.querySelector("video")?.pause()); continue; }
    if (!scene.full) scene.box.style.transform = `scale(${1 + 0.03 * clamp((t - scene.from) / (scene.to - scene.from))})`;
    if (scene.then) scene.halves[1].style.opacity = over(t, (scene.from + scene.to) / 2 - 1.2, (scene.from + scene.to) / 2 + 1.2);
    for (const half of scene.halves) {
      const video = half.querySelector("video"), at = Math.max(0, t - scene.from);
      if (!video) continue;
      if (!playing || Math.abs(video.currentTime - at) > 0.3) video.currentTime = at;
      if (playing) void video.play(); else video.pause();
    }
  }
  const last = now === scenes.at(-1);
  says.textContent = !last && now.says ? now.says[english] : "";
  says.style.opacity = now.says ? over(t, now.from + 0.5, now.from + 1.1) * (1 - over(t, now.to - 0.5, now.to)) : 0;
  $(".title").textContent = scenes.at(-1).says[english];
  // Each chord rises, stays 1.6 seconds and goes.
  const pressed = (now.keys ?? []).map((chord, index) => [chord, t - now.from - 0.4 - index * 1.7]).find(([, since]) => since >= 0 && since < 1.9);
  if (pressed && keys.dataset.chord !== pressed[0]) {
    keys.dataset.chord = pressed[0];
    keys.replaceChildren(...[...pressed[0]].map((key) => { const cap = document.createElement("kbd"); cap.textContent = key; return cap; }));
  }
  if (!pressed) delete keys.dataset.chord;
  keys.style.opacity = pressed ? over(pressed[1], 0, 0.2) * (1 - over(pressed[1], 1.6, 1.9)) : 0;
  keys.classList.toggle("over", Boolean(now.full));
  about.textContent = `${number} / ${scenes.length}　${now.about[english]}`;
  $(".time").textContent = `${t.toFixed(1)} / ${length}`;
  $(".head").style.left = `${100 * t / length}%`;
}
function tick(time) {
  if (!playing) return;
  t = Math.min(length, t + (time - last) / 1000); last = time;
  if (t >= length) play(false);
  draw();
  requestAnimationFrame(tick);
}
function play(on) {
  if (on && t >= length) t = 0;
  playing = on; last = performance.now();
  $(".play").classList.toggle("on", on);
  if (on) requestAnimationFrame(tick); else draw();
}
$(".play").onclick = () => play(!playing);
addEventListener("keydown", (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === " ") { event.preventDefault(); play(!playing); }
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); t = Math.min(length, Math.max(0, t + (event.key === "ArrowLeft" ? -1 : 1))); draw(); }
});
draw();
