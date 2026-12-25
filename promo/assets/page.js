// What the promotion page and the guide share: the language, the pictures (see shots.js), the ground colour that
// follows the reader.
const root = document.documentElement;
/** Where the pictures are, wherever the page itself is. */
const taken = new URL("../shots/", document.currentScript.src).href;
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A text in both languages; the stylesheet shows one. */
function both([zh, en], tag = "span") {
  return [["zh", zh, "zh-CN"], ["en", en, "en"]].map(([name, text, lang]) => {
    const node = document.createElement(tag);
    node.className = name; node.lang = lang; node.textContent = text;
    return node;
  });
}
/** Puts the picture in, or what it will show while it has not been taken. The English page takes the picture of the
 * English interface where there is one. */
function fill(box, id) {
  const { ground, shows } = shots[id], english = root.lang === "en";
  box.classList.toggle("dark", ground === "dark");
  const image = new Image();
  const names = english ? [id + "-en", id] : [id];
  image.alt = shows[english ? 1 : 0];
  image.onload = () => box.replaceChildren(image);
  image.onerror = () => {
    if (names.length) { image.src = `${taken}${names.shift()}.png`; return; }
    const empty = document.createElement("div"), mark = document.createElement("small"), name = document.createElement("code");
    empty.className = "empty " + ground; name.textContent = id;
    mark.append(...both(["待拍摄", "To be photographed"]));
    // Each place shows another part of the nebula.
    const turn = Object.keys(shots).indexOf(id);
    empty.style.backgroundPosition = `${(turn * 37) % 100}% ${(turn * 61) % 100}%`; empty.style.backgroundSize = `${130 + (turn * 47) % 120}%`;
    empty.append(mark, ...both(shows), name);
    box.replaceChildren(empty);
  };
  image.src = `${taken}${names.shift()}.png`;
}
function pictures() {
  for (const figure of document.querySelectorAll("figure[data-shot]")) {
    const ids = figure.dataset.shot.split(" "), frame = figure.querySelector(".frame") ?? figure.insertBefore(document.createElement("div"), figure.firstChild);
    frame.className = "frame" + (figure.dataset.as ? " " + figure.dataset.as : "");
    if (ids.length === 1) fill(frame, ids[0]);
    else frame.replaceChildren(...ids.map((id) => { const half = document.createElement("div"); half.className = "half"; fill(half, id); return half; }));
    if (!figure.querySelector("figcaption")) {
      const caption = document.createElement("figcaption"), told = ["turning", "deck"].includes(figure.dataset.as) ? ids : ids.slice(-1);
      told.forEach((id, at) => { const words = document.createElement("span"); if (at) words.className = "then"; words.dataset.at = at; words.append(...both(shots[id].caption)); caption.append(words); });
      figure.append(caption);
    }
  }
}

function speak(lang) {
  root.lang = lang;
  document.title = root.dataset[lang === "en" ? "titleEn" : "titleZh"];
  pictures();
}
function turn(lang) {
  localStorage.setItem("rymoux-promo", lang);
  if (document.startViewTransition && !calm) document.startViewTransition(() => speak(lang)); else speak(lang);
}
speak(localStorage.getItem("rymoux-promo") ?? (navigator.language.startsWith("zh") ? "zh-CN" : "en"));
document.querySelector("[data-turn]").addEventListener("click", () => turn(root.lang === "en" ? "zh-CN" : "en"));

// The ground is that of the section in the middle of the window. home.js puts the scenes of the promotion page in its place.
const grounds = [...document.querySelectorAll("[data-on]")];
let follow = () => {};
let waiting = 0;
addEventListener("scroll", () => { waiting ||= requestAnimationFrame(() => { waiting = 0; follow(); }); }, { passive: true });
addEventListener("resize", () => follow());
