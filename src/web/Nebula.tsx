// The nebula behind a new conversation. It covers the main column only, takes no clicks, rests while the window is not
// in front, and gives the graphics memory back as soon as it leaves the screen.
import { useEffect, useRef } from "react";
import { readPreference, writePreference } from "./preferences.js";
import { nebulae, type Nebula } from "./nebulae/list.js";
import { Scene, type Material, type View } from "./nebulae/scene.js";
import { language, say } from "../i18n/index.js";

const pictures = import.meta.glob<string>("./nebulae/*.{avif,jpg}", { eager: true, import: "default", query: "?url" });
const skies = import.meta.glob<Pick<Material, "stars" | "width" | "height">>("./nebulae/*.json", { import: "default" });

/** Another one: first all that were never shown, in any order; then one of the quarter that was not seen for longest, so
 * that a nebula comes back only after most of the others. Kept across restarts, the latest last. */
export function nextNebula(): Nebula {
  const seen = (readPreference("nebula") ?? "").split(" ").filter((id) => nebulae.some((item) => item.id === id));
  const fresh = nebulae.filter(({ id }) => !seen.includes(id)).map(({ id }) => id);
  const from = fresh.length ? fresh : seen.slice(0, Math.ceil(nebulae.length / 4));
  const next = from[Math.floor(Math.random() * from.length)];
  writePreference("nebula", [...seen.filter((id) => id !== next), next].join(" "));
  return nebulae.find(({ id }) => id === next)!;
}

async function load({ id }: Nebula, signal: AbortSignal): Promise<Material> {
  const picture = async (name: string) => createImageBitmap(await (await fetch(pictures[`./nebulae/${name}`], { signal })).blob());
  const [sky, image, depth, sprites] = await Promise.all([skies[`./nebulae/${id}.json`](), picture(id + ".avif"), picture(id + "-depth.jpg"), picture(id + "-stars.avif")]);
  return { ...sky, image, depth, sprites };
}

export function NebulaView({ nebula, leaving, gone, alone = false }: { nebula: Nebula; leaving?: boolean; gone: () => void; /** Nothing stands before it. */ alone?: boolean }) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const calm = useRef(alone ? 0 : 1), redraw = useRef(() => {});
  useEffect(() => {
    const node = canvas.current!, box = holder.current!, left = new AbortController(), { signal } = left;
    const still = matchMedia("(prefers-reduced-motion: reduce)"), night = matchMedia("(prefers-color-scheme: dark)");
    let scene: Scene | undefined, view: View | undefined, frame = 0, before = 0, time = 40, quiet = calm.current;
    const paint = () => { if (scene && view) scene.draw(view, time); };
    // Size and colours are read when they change, not while drawing.
    const look = () => {
      const { width, height } = box.getBoundingClientRect(), chosen = document.documentElement.dataset.appearance;
      if (!width || !height) return;
      const paper = getComputedStyle(box).backgroundColor.match(/[\d.]+/g)!.slice(0, 3).map((value) => Number(value) / 255) as [number, number, number];
      view = { width, height, scale: Math.min(devicePixelRatio, 2), dark: chosen === "dark" || (chosen !== "light" && night.matches), paper, quiet };
      if (!frame) paint();
    };
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - before < 32) return;
      const passed = Math.min(0.1, (now - before) / 1000);
      time += passed;
      // The calm in the middle lifts, and settles again, along with the interface.
      if (view && quiet !== calm.current) view.quiet = quiet = Math.abs(calm.current - quiet) < 0.01 ? calm.current : quiet + (calm.current - quiet) * Math.min(1, passed * 5);
      before = now;
      paint();
    };
    redraw.current = () => { if (view && !frame) { view.quiet = quiet = calm.current; paint(); } };
    // Runs only while the window is in front; otherwise the last picture stays.
    const settle = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      const moving = scene && !still.matches && !document.hidden && document.hasFocus();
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
  useEffect(() => { calm.current = alone ? 0 : 1; redraw.current(); }, [alone]);
  // The first message is on its way: fade out, then let go of everything.
  useEffect(() => {
    if (leaving) void holder.current!.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 1100, easing: "ease", fill: "forwards" }).finished.then(gone);
  }, [leaving]);
  return <div ref={holder} className="nebula">
    <canvas ref={canvas} aria-hidden="true" data-state="loading" />
    <p className="nebula-credit">{[nebula.name[language()], nebula.number].filter(Boolean).join(" ")} · {nebula.constellation[language()]} · <a href={nebula.source} target="_blank" rel="noreferrer">{nebula.credit}</a>
      {nebula.sky && <>{" "}{say("· 背景恒星")}{" "}<a href={nebula.sky.source} target="_blank" rel="noreferrer">{nebula.sky.credit}</a></>}{" "}{say("· {licence} · 由 Rymoux 做粒子化处理", { licence: nebula.licence })}</p>
  </div>;
}
