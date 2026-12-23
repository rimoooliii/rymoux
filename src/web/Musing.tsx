// What the page shows while a reply is on its way: Rymoux's own swirl, turning, and a word for thinking that changes
// every few seconds (in place of three blinking dots).
import { useEffect, useState } from "react";
import swirl from "./swirl.png";
import { language, say } from "../i18n/index.js";

const chinese = ["斟酌", "推敲", "琢磨", "沉吟", "思量", "揣摩", "掂量", "酝酿", "参详", "求索", "梳理", "爬梳", "钩沉", "演算", "推演",
  "格物", "凝思", "盘算", "拆解", "溯源", "勾勒", "打磨", "抽丝剥茧", "运筹", "穷究", "寻绎", "体察", "商量", "咀嚼", "反刍"];
const english = ["Pondering", "Musing", "Contemplating", "Deliberating", "Weighing", "Discerning", "Distilling", "Refining", "Composing", "Deriving", "Reckoning", "Tracing", "Unravelling",
  "Untangling", "Sifting", "Sketching", "Charting", "Ruminating", "Illuminating", "Attuning", "Gathering threads", "Turning it over", "Reading closely", "Following the thread", "Finding the words", "Drawing it together"];

export function Musing({ seconds, label }: { seconds?: number; label?: string }) {
  const [index, setIndex] = useState(() => Math.floor(Math.random() * chinese.length));
  useEffect(() => {
    const timer = setInterval(() => setIndex((value) => (value + 1 + Math.floor(Math.random() * 3)) % chinese.length), 2600);
    return () => clearInterval(timer);
  }, []);
  return <span className="musing" role="status" aria-label={label ?? say("正在回复")}>
    <span className="musing-mark" aria-hidden="true" style={{ maskImage: `url(${swirl})`, WebkitMaskImage: `url(${swirl})` }} />
    <span key={index} className="musing-word">{label ?? (language() === "zh" ? chinese[index] + "中…" : english[index % english.length] + "…")}</span>
    {seconds !== undefined && <span className="musing-time">{say("{seconds} 秒", { seconds })}</span>}
  </span>;
}
