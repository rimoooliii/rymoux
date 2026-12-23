import { useEffect, useState } from "react";
import { RenderMarkdown } from "../Message.js";
import corpus from "../../../fixtures/math-cases.md?raw";

const cases = corpus.trim().split("\n<!-- CASE -->\n");
export function RenderReplay() {
  const [streams, setStreams] = useState(cases.map(() => ""));
  const [running, setRunning] = useState(false);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      setStreams((previous) => previous.map((text, index) => cases[index].slice(0, text.length + 1 + Math.floor(Math.random() * 20))));
    }, 30);
    return () => clearInterval(timer);
  }, [running]);
  useEffect(() => {
    if (running && streams.every((text, index) => text === cases[index])) setRunning(false);
  }, [streams, running]);
  return <main className="replay">
    <h1>公式与 Markdown 回放</h1>
    <button onClick={() => { setStreams(cases.map(() => "")); setRunning(true); }}>回放语料</button>
    <div className="replay-grid">
      <section><h2>流式回放</h2>{streams.map((text, index) => <article className="message" key={index}><RenderMarkdown text={text} streaming={running} /></article>)}</section>
      <section><h2>静态渲染</h2>{cases.map((text, index) => <article className="message" key={index}><RenderMarkdown text={text} /></article>)}</section>
    </div>
  </main>;
}
