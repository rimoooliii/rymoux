const REPO = "https://github.com/rimoooliii/rymoux";

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const src = (name) => `img/${name}.${/^(?:sky|talk)-/.test(name) ? "avif" : "webp"}`;

/* What each picture shows: Chinese, English */
const ALT = {
  "science-dark": ["深色界面：一个物理问题，和带公式、表格、图的回答", "Dark: a physics question and its answer with formulas, a table and figures"],
  "science-light": ["同一个画面的浅色界面", "The same view in light"],
  "agent-menu": ["选择 agent 和模型的菜单打开着", "The menu for agents and models is open"],
  "handover": ["同一个会话里，Claude Code 接着 Codex 的推导回答追问", "In the same conversation, Claude Code answers a question about the derivation Codex wrote"],
  "talk-on": ["正在录音，说的话出现在输入框里", "Recording: what is said appears in the message box"],
  "talk-done": ["说完的话写成了提示词，旁边有“还原”按钮", "What was said, put as a prompt, with a button to bring back the original"],
  "talk-else": ["在另一个软件里写字，屏幕下方的小胶囊上有还原、复制和换润色", "Writing in another app; the small capsule at the bottom of the screen has buttons to take back, copy and reword"],
  "talk-cut": ["回答停在一半，agent 接着处理新消息", "The answer stops halfway and the agent takes up the new message"],
  "solar": ["对话旁边的代码栏里预览太阳系网页", "The solar system page previewed beside the conversation"],
  "evidence": ["回答里列出五条证据，说明 43 角秒不是数值误差", "The answer lists five checks that the 43 arcseconds are not a numerical error"],
  "code-tests": ["文件列表、代码和十二项测试的结果，在对话旁边", "Files, code and the results of twelve tests beside the conversation"],
  "code-full": ["代码占满窗口，下面是测试结果", "Code across the window, test results below"],
  "side-check": ["侧栏里 Codex 独立核对结果", "Codex checks the result in the side panel"],
  "changes": ["改动面板逐个文件列出增减的行", "The changes panel lists lines added and removed"],
  "search": ["搜索全部对话的结果", "Results from a search of every conversation"],
  "commands": ["操作面板列出全部快捷键", "The command panel with every shortcut"],
  "hegel": ["浅色界面：关于黑格尔的长文回答", "Light: a long answer on Hegel"],
  "nebula-1": ["新会话，背后是原恒星 LDN 1527", "A new conversation, protostar LDN 1527 behind it"],
  "nebula-2": ["新会话，背后是气泡星云", "A new conversation, the Bubble Nebula behind it"],
  "nebula-3": ["新会话，背后是创生之柱", "A new conversation, the Pillars of Creation behind it"],
  "nebula-4": ["新会话，背后是疏散星团 Pismis 24", "A new conversation, the cluster Pismis 24 behind it"],
  "nebula-5": ["新会话，背后是船底座星云的宇宙悬崖", "A new conversation, the Cosmic Cliffs of the Carina Nebula behind it"],
  "sky-1": ["原恒星 LDN 1527", "Protostar LDN 1527"], "sky-2": ["气泡星云", "The Bubble Nebula"], "sky-3": ["创生之柱", "The Pillars of Creation"], "sky-4": ["疏散星团 Pismis 24", "The cluster Pismis 24"], "sky-5": ["船底座星云的宇宙悬崖", "The Cosmic Cliffs of the Carina Nebula"],
  "home-zh": ["新会话，中文界面，背后是猎户座星云", "A new conversation in Chinese, the Orion Nebula behind it"],
  "home-en": ["新会话，英文界面，背后是猎户座星云", "A new conversation in English, the Orion Nebula behind it"],
  "home-light": ["新会话，浅色，背后是猎户座星云", "A new conversation in light, the Orion Nebula behind it"],
};
let lang = "zh";
const alt = (name) => (ALT[name.replace(/-s$/, "")] ?? ["", ""])[lang === "zh" ? 0 : 1];
function picture(name) { const img = new Image(); img.dataset.pic = name; img.alt = alt(name); img.decoding = "async"; img.src = src(name); return img; }

/* Pictures in the page load shortly before they are needed. */
const nearby = new IntersectionObserver((list) => list.forEach(({ isIntersecting, target }) => {
  if (!isIntersecting) return;
  nearby.unobserve(target);
  (target.matches("img") ? [target] : $$("img[data-pic]", target)).forEach((img) => { if (!img.src) { img.decoding = "async"; img.src = src(img.dataset.pic); } });
  target.dispatchEvent(new Event("nearby"));
}), { rootMargin: "900px 0px" });

/* Plays by itself while it is on screen. Once somebody chooses, it waits until they have moved on. */
function plays(box, seen, every, next) {
  let visible = false, chosen = false, timer;
  box.style.setProperty("--every", every + "ms");
  const set = () => {
    clearTimeout(timer);
    const go = visible && !chosen && !calm.matches;
    box.classList.toggle("playing", go);
    if (go) timer = setTimeout(() => { if (!document.hidden) next(); set(); }, every);
  };
  new IntersectionObserver(([x]) => { visible = x.isIntersecting; if (!visible) chosen = false; set(); }, { threshold: .45 }).observe(seen);
  calm.addEventListener("change", set);
  return { stop() { chosen = true; set(); }, get visible() { return visible; } };
}

/* A phone shows a square part of each window: how far to the right it lies, from 0 to 1. */
const PART = { "solar": 1, "code-tests": 1, "side-check": 1, "changes": 1, "agent-menu": .66, "search": 0, "code-full": .3 };

/* Puts a picture into a window. `from`: the part that comes in, in percent, as a panel does in the app. */
async function put(win, name, { from, zoom } = {}) {
  const plate = $(".plate", win), turn = win.turn = (win.turn ?? 0) + 1;
  const old = $$("img", plate), img = picture(name);
  await img.decode().catch(() => {});
  if (turn !== win.turn) return;
  // The whole message box, with the microphone at its end, has to fit into the square part on a phone.
  const narrow = name.startsWith("talk-") && innerWidth < 760;
  const middle = name === "talk-else";
  if (narrow) zoom = middle ? { z: 1.15, x: 50, y: 92 } : { z: 1.1, x: 58, y: 92 };
  const { z = 1, x = 50, y = 50 } = zoom ?? {}, keep = (c) => Math.min(0, Math.max(100 - 100 * z, 50 - c * z));
  win.style.setProperty("--part", narrow && !middle ? .594 : zoom ? .5 : PART[name] ?? .5);
  plate.style.transform = z === 1 ? "none" : `translate(${keep(x)}%, ${keep(y)}%) scale(${z})`;
  if (old.at(-1)?.dataset.pic === name) return;
  plate.append(img);
  if (!old.length || calm.matches) { old.forEach((node) => node.remove()); return; }
  if (from) {
    const [l, t, w, h] = from, part = picture(name), side = l > 50 ? 1 : l + w < 50 ? -1 : 0;
    part.alt = ""; part.style.clipPath = `inset(${t}% ${100 - l - w}% ${100 - t - h}% ${l}%)`;
    plate.append(part);
    part.animate([{ opacity: 0, transform: side ? `translateX(${side * 5}%)` : "translateY(2.4%)" }, { opacity: 1, offset: .6 }, { opacity: 1, transform: "none" }], { duration: 420, easing: "cubic-bezier(.22,.8,.2,1)" });
    img.animate([{ opacity: 0 }, { opacity: 0, offset: .45 }, { opacity: 1 }], { duration: 560 }).finished.then(() => { old.forEach((node) => node.remove()); part.remove(); }, () => {});
  } else img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, easing: "ease-out" }).finished.then(() => old.forEach((node) => node.remove()), () => {});
}

/* Buttons inside a window: where they are in each picture (in points of a 1440 × 810 window), and what they open. */
const HOT = {
  "science-dark": [[846, 753, 228, 36, "agent-menu"]],
  "agent-menu": [[797, 106, 273, 32, "handover"]],
  "handover": [[752, 753, 322, 36, "agent-menu"]],
  "solar": [[415, 9, 96, 30, "changes"], [578, 9, 30, 30, "evidence"], [610, 9, 30, 30, "side-check"], [696, 9, 30, 30, "code-tests"], [1312, 9, 56, 30, "code-tests"]],
  "evidence": [[1164, 9, 96, 30, "changes"], [1368, 9, 30, 30, "solar"], [1400, 9, 30, 30, "side-check"]],
  "code-tests": [[415, 9, 96, 30, "changes"], [578, 9, 30, 30, "evidence"], [610, 9, 30, 30, "side-check"], [731, 9, 74, 30, "solar"], [1400, 9, 30, 30, "evidence"]],
  "side-check": [[656, 9, 96, 30, "changes"], [860, 9, 30, 30, "solar"], [1400, 9, 30, 30, "evidence"]],
  "changes": [[860, 9, 30, 30, "solar"], [913, 9, 160, 30, "side-check"], [1400, 9, 30, 30, "evidence"]],
};
const NAMES = { "agent-menu": ["选 agent 和模型", "Choose agent and model"], "handover": ["换成 Claude Code", "Switch to Claude Code"], "changes": ["看文件改动", "See the changes"], "evidence": ["只看对话", "Only the conversation"], "side-check": ["打开侧栏", "Open the side panel"], "solar": ["预览网页", "Preview the page"], "code-tests": ["看文件和代码", "Files and code"] };

/* A window with several views, chosen below it, by itself, or with the buttons inside the window */
function stage(id, list, every) {
  const box = $(`[data-show=${id}]`), win = $(".win", box), plate = $(".plate", win), tabs = $$(".views button", box), names = list.map(([name]) => name);
  let at = -1;
  const show = (i) => {
    at = i; put(win, ...list[i]);
    tabs.forEach((tab, n) => tab.setAttribute("aria-pressed", n === i));
    const row = $(".views", box); if (row.scrollWidth > row.clientWidth) row.scrollTo({ left: tabs[i].offsetLeft - row.clientWidth * .12, behavior: calm.matches ? "auto" : "smooth" });
    $$(".hot", win).forEach((node) => node.remove());
    for (const [x, y, w, h, to] of HOT[names[i]] ?? []) {
      const hot = document.createElement("button"); hot.type = "button"; hot.className = "hot"; hot.dataset.to = to;
      hot.ariaLabel = hot.title = NAMES[to][lang === "zh" ? 0 : 1];
      Object.assign(hot.style, { left: x / 14.4 + "%", top: y / 8.1 + "%", width: w / 14.4 + "%", height: h / 8.1 + "%" });
      hot.addEventListener("click", () => pick(names.indexOf(to))); plate.append(hot);
    }
    win.classList.remove("hint-now"); void win.offsetWidth; win.classList.add("hint-now");
  };
  const player = plays(box, win, every, () => show((at + 1) % list.length));
  const pick = (i) => { player.stop(); show(i); };
  tabs.forEach((tab, i) => tab.addEventListener("click", () => pick(i)));
  box.addEventListener("nearby", () => { show(0); names.slice(1).forEach((name) => { picture(name); }); });
  nearby.observe(box);
}
stage("switch", [["science-dark"], ["agent-menu", { from: [55, 9, 20, 84], zoom: { z: 1.7, x: 64.9, y: 29 } }], ["handover", { zoom: { z: 1.22, x: 50, y: 46 } }]], 4800);
stage("talk", [["talk-on", { zoom: { z: 1.5, x: 58, y: 92 } }], ["talk-done", { zoom: { z: 1.5, x: 58, y: 92 } }], ["talk-else", { zoom: { z: 1.6, x: 50, y: 92 } }], ["talk-cut", { zoom: { z: 1.22, x: 58, y: 60 } }]], 4800);
stage("code", [["solar", { from: [45, 0, 55, 100] }], ["evidence"], ["code-tests", { from: [45, 0, 55, 100] }], ["side-check", { from: [62.5, 0, 37.5, 100] }], ["changes", { from: [62.5, 0, 37.5, 100] }]], 5200);

/* One long answer: six places in a picture 16074 pixels high */
{
  const box = $("[data-show=science]"), lens = $(".lens", box), strip = $(".strip", box), [above, below] = $$(".dim", box), caps = $$(".caps button", box);
  const TALL = 16074, WIDE = 1640, PARTS = [[0, 172], [222, 778], [786, 1652], [2462, 3310], [8312, 9075], [12262, 13325]];
  strip.innerHTML = Array.from({ length: 8 }, (_, i) => `<img data-pic="answer-${i + 1}" alt="" width="${WIDE}" height="${i < 7 ? 2010 : 2004}">`).join("");
  lens.setAttribute("role", "img");
  let at = 0, landing;
  const place = (quick) => {
    const h = lens.clientHeight, s = lens.clientWidth / WIDE, [a, b] = PARTS[at].map((y) => y * s), y = Math.min(16, Math.max(h - TALL * s, h / 2 - (a + b) / 2));
    if (quick) strip.style.transition = "none";
    strip.style.transform = `translateY(${y}px)`;
    if (quick) { void strip.offsetWidth; strip.style.transition = ""; }
    clearTimeout(landing); lens.classList.add("fly");
    landing = setTimeout(() => { above.style.transform = `translateY(${a + y - h - 4}px)`; below.style.transform = `translateY(${b + y + 4}px)`; lens.classList.remove("fly"); }, quick || calm.matches ? 0 : 900);
  };
  const show = (i, quick) => { at = i; caps.forEach((cap, n) => cap.setAttribute("aria-pressed", n === i)); place(quick);
    const row = $(".caps", box); if (row.scrollWidth > row.clientWidth) row.scrollTo({ left: caps[i].offsetLeft - row.clientWidth * .1, behavior: calm.matches ? "auto" : "smooth" }); };
  const player = plays(box, lens, 5000, () => show((at + 1) % PARTS.length));
  caps.forEach((cap, i) => cap.addEventListener("click", () => { player.stop(); show(i); }));
  const label = () => { lens.ariaLabel = lang === "zh" ? "一篇完整的回答，从能带推到 BKT 转变温度" : "One full answer, from energy bands to the BKT transition"; }; addEventListener("spoken", label); label();
  new ResizeObserver(() => place(true)).observe(lens); show(0, true); nearby.observe(box);
}

/* The keyboard */
{
  const box = $("[data-show=keys]"), win = $(".win", box), dock = $(".dock", box), ring = $(".ring", box);
  const keys = [["n", "⌘ N", "新会话", "New conversation", "home-zh", [21.7, 40.8, 56.6, 13]], ["i", "⌘ ⇧ I", "换 agent", "Switch agent", "agent-menu", [55, 9, 19.8, 83.6]], ["j", "⌘ J", "代码栏", "Code column", "solar", [45.3, .5, 54.3, 99]],
    ["r", "⌘ R", "运行", "Run", "code-full", [.4, 56.4, 99.2, 39]], [".", "⌘ .", "协作侧栏", "Side panel", "side-check", [62.7, .5, 36.9, 99]], ["k", "⌘ K", "搜索全部对话", "Search", "search", [.4, 9.6, 17.4, 55.6]],
    ["d", "⌘ ⇧ D", "看改动", "Changes", "changes", [62.7, .5, 36.9, 99]], ["b", "⌘ ⇧ B", "只看星云", "Only the nebula", "sky-5"], ["/", "⌘ /", "全部操作", "All commands", "commands", [30.4, 11.7, 39.1, 72.6]]];
  dock.innerHTML = keys.map(([, caps]) => `<button type="button"><b>${caps.split(" ").map((cap) => `<kbd>${cap}</kbd>`).join("")}</b><span></span></button>`).join("");
  const tabs = $$("button", dock); let at = -1;
  const show = (i) => {
    at = i; const [, , , , name, part] = keys[i]; put(win, name, { from: part });
    tabs.forEach((tab, n) => tab.setAttribute("aria-pressed", n === i));
    if (dock.scrollWidth > dock.clientWidth) dock.scrollTo({ left: tabs[i].offsetLeft - (dock.clientWidth - tabs[i].offsetWidth) / 2, behavior: calm.matches ? "auto" : "smooth" });
    ring.getAnimations().forEach((move) => move.cancel());
    if (part && !calm.matches) { const [l, t, w, h] = part; Object.assign(ring.style, { left: l + "%", top: t + "%", width: w + "%", height: h + "%" }); ring.animate([{ opacity: 0 }, { opacity: 0, offset: .22 }, { opacity: 1, offset: .36 }, { opacity: 1, offset: .74 }, { opacity: 0 }], { duration: 2000 }); }
  };
  const player = plays(box, win, 3200, () => show((at + 1) % keys.length)), pick = (i) => { player.stop(); show(i); };
  tabs.forEach((tab, i) => tab.addEventListener("click", () => pick(i)));
  const label = () => $$("button span", dock).forEach((node, i) => { node.textContent = keys[i][lang === "zh" ? 2 : 3]; }); addEventListener("spoken", label); label();
  // The browser keeps ⌘N and ⌘R for itself; the bare letter works for all of them.
  addEventListener("keydown", (event) => {
    if (!player.visible || event.altKey || event.ctrlKey || event.repeat) return;
    const i = keys.findIndex(([key]) => key === event.key.toLowerCase());
    if (i < 0 || (event.metaKey && "nr".includes(event.key))) return;
    event.preventDefault(); pick(i);
  });
  box.addEventListener("nearby", () => { show(0); keys.slice(1).forEach(([, , , , name]) => picture(name)); }); nearby.observe(box);
}

/* Night and day: a large circle of light rolls over the page from the right, and on to the left. Only two movements, which
   cancel each other for what is inside. */
{
  const box = $(".turn"), circle = $(".reveal", box), [dark, light] = $$(".pick button", box); let at = "right", lit = false, places;
  const put = (where, quick) => {
    at = where; box.classList.toggle("jump", Boolean(quick));
    box.style.setProperty("--at", places[where] + "px");
    if (quick) { void circle.offsetWidth; box.classList.remove("jump"); }
  };
  const measure = () => {
    const w = box.clientWidth, h = box.clientHeight, d = Math.hypot(w, h) * 1.9; places = { right: w + 2, over: (w - d) / 2, left: -d - 2 };
    for (const [name, value] of Object.entries({ w, h, d })) box.style.setProperty("--" + name, value + "px");
    put(at, true);
  };
  const set = (on) => {
    if (on === lit) return;
    lit = on; dark.setAttribute("aria-pressed", !on); light.setAttribute("aria-pressed", on);
    if (on && at === "left" && !circle.getAnimations().length) put("right", true);
    put(on ? "over" : "left");
  };
  measure(); new ResizeObserver(measure).observe(box);
  const player = plays(box, box, 3400, () => set(!lit));
  dark.addEventListener("click", () => { player.stop(); set(false); }); light.addEventListener("click", () => { player.stop(); set(true); });
}

/* The humanities: the window, the text, the map */
{
  const box = $("[data-show=reading]"), win = $(".win", box), plate = $(".plate", win), essay = $(".essay", win), tabs = $$(".views button", box); let at = 0;
  const show = (i) => {
    at = i; const small = innerWidth < 760, z = i ? (small ? 1.7 : 1.5) : 1, top = i ? 6.5 : 0, middle = 50 / z + top;
    plate.style.transform = i ? `translate(${50 - 50 * z}%, ${-top * z}%) scale(${z})` : "none";
    // The middle of the map is at 50.9 % of the text; it comes to rest in the middle of the enlarged window.
    const tall = .56944 * 3598 / 1640; essay.style.transform = i === 2 ? `translateY(${-(50.86 - (middle - 6.42) * .5625 / tall)}%)` : "none";
    tabs.forEach((tab, n) => tab.setAttribute("aria-pressed", n === i));
  };
  const player = plays(box, win, 5200, () => show((at + 1) % 3));
  tabs.forEach((tab, i) => tab.addEventListener("click", () => { player.stop(); show(i); })); show(0); nearby.observe(box);
}

/* The nebulae: each behind a new conversation, then alone. The button opens the one on show across the page. */
{
  const NEBULAE = [["原恒星", "Protostar", "LDN 1527", "NASA, ESA, CSA, and STScI, J. DePasquale (STScI)"], ["气泡星云", "Bubble Nebula", "NGC 7635", "NASA, ESA, Hubble Heritage Team"], ["创生之柱", "Pillars of Creation", "M16", "NASA, ESA/Hubble and the Hubble Heritage Team"],
    ["疏散星团", "Open Cluster", "Pismis 24", "NASA, ESA, CSA, and STScI, A. Pagan (STScI)"], ["船底座星云的宇宙悬崖", "Cosmic Cliffs, Carina Nebula", "NGC 3324", "NASA, ESA, CSA, and STScI"]];
  const box = $(".sky"), space = $(".space", box), sights = $$(".sight", space), thumbs = $$(".thumb", box), open = $(".choose .go", box), [title, credit] = $(".name", box).children; let at = 0, alone = false, wide = false;
  const label = () => {
    const [zh, en, number, by] = NEBULAE[at], own = lang === "zh";
    title.textContent = own ? zh : en; credit.textContent = `${number} · ${by} · CC BY 4.0 · ${own ? "由 Rymoux 做粒子化处理" : "rendered as particles by Rymoux"}`;
    thumbs.forEach((node, i) => { node.ariaLabel = node.title = NEBULAE[i][own ? 0 : 1]; });
  };
  const show = (i, only) => {
    at = (i + 5) % 5; alone = only;
    sights.forEach((node, n) => { node.classList.toggle("on", n === at); node.classList.toggle("bare", n === at && alone); });
    thumbs.forEach((node, n) => node.setAttribute("aria-pressed", n === at)); box.classList.toggle("alone", alone); label();
  };
  const spread = (on) => { wide = on; player.stop(); box.style.minHeight = on ? box.offsetHeight + "px" : ""; box.classList.toggle("wide", on); show(at, on); };
  const measure = () => box.style.setProperty("--cover", Math.max(box.clientWidth / space.offsetWidth, box.clientHeight / space.offsetHeight) * 1.01);
  new ResizeObserver(measure).observe(box);
  const player = plays(box, box, 2800, () => wide ? show(at + 1, true) : alone ? show(at + 1, false) : show(at, true));
  thumbs.forEach((node, i) => node.addEventListener("click", () => { player.stop(); show(i, wide); }));
  open.addEventListener("click", () => spread(!wide));
  addEventListener("keydown", (event) => {
    if (!wide || !player.visible) return;
    if (event.key === "Escape") spread(false);
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") { event.preventDefault(); player.stop(); show(at + (event.key === "ArrowRight" ? 1 : -1), true); }
  });
  addEventListener("spoken", label); label(); nearby.observe(box);
}

/* Language */
const titles = { zh: document.title, en: "Rymoux: Codex, Claude Code and Gemini in one interface" };
const words = $$("[data-en]"); words.forEach((node) => { node.dataset.zh = node.innerHTML; });
function speak(to, quiet) {
  if (to === lang && !quiet) return;
  const change = () => {
    lang = to; document.documentElement.lang = to === "zh" ? "zh-CN" : "en"; document.title = titles[to];
    words.forEach((node) => { node.innerHTML = node.dataset[to]; });
    $$("button[value]").forEach((button) => button.setAttribute("aria-pressed", button.value === to));
    $$("img[data-pic]").forEach((img) => { img.alt = alt(img.dataset.pic); });
    $$(".hot").forEach((hot) => { hot.ariaLabel = hot.title = NAMES[hot.dataset.to][to === "zh" ? 0 : 1]; });
    dispatchEvent(new Event("spoken"));
  };
  try { localStorage.setItem("rymoux-lang", to); } catch { /* the choice is simply not kept */ }
  if (!quiet && !calm.matches && document.startViewTransition) document.startViewTransition(change); else change();
}
$$("button[value]").forEach((button) => button.addEventListener("click", () => speak(button.value)));
{
  const box = $(".tongue"), win = $(".win", box), set = () => put(win, lang === "zh" ? "home-zh" : "home-en");
  box.addEventListener("nearby", () => { set(); addEventListener("spoken", set); picture(lang === "zh" ? "home-en" : "home-zh"); }); nearby.observe(box);
}
{ let kept; try { kept = localStorage.getItem("rymoux-lang"); } catch { /* none kept */ }
  const first = kept ?? ((navigator.languages ?? [navigator.language]).some((name) => /^zh/i.test(name)) ? "zh" : "en"); $$("img[data-pic]").forEach((img) => { img.alt = alt(img.dataset.pic); }); if (first === "en") speak("en", true); }
$$(".turn, .steps li").forEach((node) => nearby.observe(node));

/* The repository */
{
  // Again after a change of language, which writes the texts and the links in them anew.
  const link = () => $$("[data-repo]").forEach((node) => { node.href = REPO + node.dataset.repo; }); addEventListener("spoken", link); link();
  const copy = $(".copy"); copy.addEventListener("click", async () => {
    const say = (zh, en) => { copy.textContent = lang === "zh" ? zh : en; };
    try { await navigator.clipboard.writeText($(".shell code").textContent); say("已复制", "Copied"); } catch { getSelection().selectAllChildren($(".shell code")); say("已选中，按 ⌘C", "Selected, press ⌘C"); }
    setTimeout(() => { copy.innerHTML = copy.dataset[lang]; }, 2000);
  });
}

/* The download for this computer stands out. */
if (/\bWindows\b/.test(navigator.userAgent)) $$("[data-for]").forEach((link) => link.classList.toggle("full", link.dataset.for === "windows"));

/* The top bar leaves while reading on and returns on the way back. */
{ const bar = $("nav"); let last = scrollY; addEventListener("scroll", () => { const y = scrollY; if (Math.abs(y - last) < 8) return; bar.classList.toggle("away", y > last && y > innerHeight * .6); last = y; }, { passive: true }); }

/* What comes into view for the first time rises a little, one after another. */
if (!calm.matches) {
  const rises = $$(".show > .head, .show > .win, .views, .dock, .caps, .lens, .tongue h2, .tongue .win, .facts li, .setup > div, .note, .steps li, .faq details, .inner > h2, .end > *");
  const seen = new IntersectionObserver((list) => list.filter((x) => x.isIntersecting).forEach(({ target }, i) => { seen.unobserve(target); target.style.transitionDelay = Math.min(i, 5) * 80 + "ms"; target.classList.remove("below"); setTimeout(() => { target.classList.remove("rises"); target.style.transitionDelay = ""; }, 1500); }));
  rises.forEach((node) => { if (node.getBoundingClientRect().top < innerHeight) return; node.classList.add("rises", "below"); seen.observe(node); });
}
