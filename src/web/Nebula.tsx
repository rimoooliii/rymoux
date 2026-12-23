// The nebula behind a new conversation. It covers the main column only, takes no clicks, rests while the window is not
// in front, and gives the graphics memory back as soon as it leaves the screen.
import { useEffect, useRef } from "react";
import { readPreference, writePreference } from "./preferences.js";
import { nebulae, type Nebula } from "./nebulae/list.js";
import { Scene, type Material, type View } from "./nebulae/scene.js";
import { pageSystem } from "../system/page.js";
import { language, say } from "../i18n/index.js";

const pictures = import.meta.glob<string>("./nebulae/*.jpg", { eager: true, import: "default", query: "?url" });
const skies = import.meta.glob<Pick<Material, "stars" | "width" | "height">>("./nebulae/*.json", { import: "default" });

/** Another one than last time. */
export function nextNebula(): Nebula {
  const last = readPreference("nebula"), others = nebulae.filter(({ id }) => id !== last);
  const next = others[Math.floor(Math.random() * others.length)];
  writePreference("nebula", next.id);
  return next;
}

async function load({ id }: Nebula, signal: AbortSignal): Promise<Material> {
  const picture = async (name: string) => createImageBitmap(await (await fetch(pictures[`./nebulae/${name}.jpg`], { signal })).blob());
  const [sky, image, depth, sprites] = await Promise.all([skies[`./nebulae/${id}.json`](), picture(id), picture(id + "-depth"), picture(id + "-stars")]);
  return { ...sky, image, depth, sprites };
}

export function NebulaView({ nebula, leaving, gone }: { nebula: Nebula; leaving?: boolean; gone: () => void }) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const node = canvas.current!, box = holder.current!, left = new AbortController(), { signal } = left;
    const still = matchMedia("(prefers-reduced-motion: reduce)"), night = matchMedia("(prefers-color-scheme: dark)");
    const budget = pageSystem.nebula;
    let scene: Scene | undefined, view: View | undefined, frame = 0, before = 0, time = 40;
    const paint = () => { if (scene && view) scene.draw(view, time); };
    // Size and colours are read when they change, not while drawing.
    const look = () => {
      const { width, height } = box.getBoundingClientRect(), chosen = document.documentElement.dataset.appearance;
      if (!width || !height) return;
      const paper = getComputedStyle(box).backgroundColor.match(/[\d.]+/g)!.slice(0, 3).map((value) => Number(value) / 255) as [number, number, number];
      view = { width, height, scale: Math.min(devicePixelRatio, 1.5, Math.sqrt(budget.pixels / (width * height))), dark: chosen === "dark" || (chosen !== "light" && night.matches), paper };
      if (!frame) paint();
    };
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - before < budget.interval) return;
      time += Math.min(0.1, (now - before) / 1000);
      before = now;
      paint();
      if (time >= 40 + budget.seconds) settle();
    };
    // Runs only while the window is in front; otherwise the last picture stays.
    const settle = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      const moving = scene && time < 40 + budget.seconds && !still.matches && !document.hidden && document.hasFocus();
      node.dataset.state = !scene ? "loading" : moving ? "moving" : "still";
      if (moving) { before = performance.now(); frame = requestAnimationFrame(tick); }
    };
    const size = new ResizeObserver(look), appearance = new MutationObserver(look);
    void load(nebula, signal).then((material) => {
      if (signal.aborted) return [material.image, material.depth, material.sprites].forEach((bitmap) => bitmap.close());
      scene = new Scene(node, material, nebula);
      look(); settle();
      size.observe(box);
      appearance.observe(document.documentElement, { attributeFilter: ["data-appearance"] });
      night.addEventListener("change", look, { signal });
      still.addEventListener("change", settle, { signal });
      document.addEventListener("visibilitychange", settle, { signal });
      for (const name of ["focus", "blur"]) window.addEventListener(name, settle, { signal });
    }).catch(() => { if (!signal.aborted) gone(); });
    return () => { left.abort(); cancelAnimationFrame(frame); size.disconnect(); appearance.disconnect(); scene?.release(); };
  }, [nebula]);
  // The first message is on its way: fade out, then let go of everything.
  useEffect(() => {
    if (leaving) void holder.current!.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 1100, easing: "ease", fill: "forwards" }).finished.then(gone);
  }, [leaving]);
  return <div ref={holder} className="nebula">
    <canvas ref={canvas} aria-hidden="true" data-state="loading" />
    <p className="nebula-credit">{nebula.name[language()]} {nebula.number} · {nebula.constellation[language()]} · <a href={nebula.source} target="_blank" rel="noreferrer">{nebula.credit}</a>
      {nebula.sky && <>{" "}{say("· 背景恒星")}{" "}<a href={nebula.sky.source} target="_blank" rel="noreferrer">{nebula.sky.credit}</a></>}{" "}{say("· {licence} · 由 Rymoux 做粒子化处理", { licence: nebula.licence })}</p>
  </div>;
}
