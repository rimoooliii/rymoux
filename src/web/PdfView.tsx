// A PDF in the code column. The Mac app draws each page (PDFKit) and tells where its text is, which can then be selected;
// Pages lays them out.
import { useEffect, useMemo, useState } from "react";
import { desktopHandlers, type PdfLine } from "./desktop.js";
import { Pages, usualPage, type Size } from "./Pages.js";
import type { Spot } from "./places.js";
import { say } from "../i18n/index.js";

/** The most points a page is drawn with: an A4 page about 5000 across. */
const finest = 36e6;
type Source = { id: string; pages: Size[] };

/** `wide`: how wide it is shown at a scale of 1. */
function Page({ id, index, size: [width, height], wide, sharp, near }: { id: string; index: number; size: Size; wide: number; sharp: number; near: boolean }) {
  const [image, setImage] = useState<string>();
  const [lines, setLines] = useState<PdfLine[]>();
  const pixels = Math.round(Math.min(Math.sqrt(finest * width / height), wide * sharp * devicePixelRatio));
  useEffect(() => {
    if (!near) { setImage(undefined); return; }
    let live = true;
    void desktopHandlers()!.pdf!.postMessage({ id, page: index, width: pixels }).then((next) => { if (live) setImage(next); }, () => undefined);
    return () => { live = false; };
  }, [id, near, pixels]);
  useEffect(() => { if (near && !lines) void desktopHandlers()!.pdf!.postMessage({ id, text: index }).then(setLines, () => undefined); }, [id, near]);
  return <>
    {image && <img src={image} alt={say("第 {page} 页", { page: index + 1 })} draggable={false} />}
    {near && lines && <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true">{lines.map(([text, x, y, wide, tall, turned], line) => {
      const [long, high] = turned % 180 ? [tall, wide] : [wide, tall];
      return <text key={line} transform={`translate(${x + wide / 2} ${y + tall / 2}) rotate(${turned}) translate(${-long / 2} ${high * 0.3})`} fontSize={high * 0.86} textLength={long} lengthAdjust="spacingAndGlyphs">{text}</text>;
    })}</svg>}
  </>;
}

export function PdfView({ src, version, name, open, spot, keep }: { src: string; version: string | number; name: string; open: () => void; spot?: Spot; keep: (spot?: Spot) => void }) {
  const [source, setSource] = useState<Source>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const pdf = desktopHandlers()!.pdf!, gone = new AbortController();
    let id: string | undefined;
    void (async () => {
      const response = await fetch(src + "&v=" + version, { signal: gone.signal });
      if (!response.ok) throw new Error();
      const file = new FileReader(), read = new Promise((done, failed) => { file.onload = done; file.onerror = failed; });
      file.readAsDataURL(await response.blob());
      await read;
      const next = await pdf.postMessage({ open: (file.result as string).split(",")[1] });
      id = next.id;
      if (gone.signal.aborted) void pdf.postMessage({ close: id }); else { setError(false); setSource(next); }
    })().catch(() => { if (!gone.signal.aborted) setError(true); });
    return () => { gone.abort(); if (id) void pdf.postMessage({ close: id }); };
  }, [src, version]);
  // A page wider than the others is shown as wide as they are, rather than cut off on both sides.
  const sizes = useMemo(() => source?.pages.map(([width, height]): Size => { const least = Math.min(1, usualPage(source.pages)[0] / width); return [width * least, height * least]; }), [source]);
  if (error) return <div className="code-empty"><p>{say("这个 PDF 在这里打不开，可能有密码或已损坏。")}</p><button type="button" className="button" onClick={open}>{say("用本机程序打开")}</button></div>;
  return source && sizes ? <Pages sizes={sizes} most={3} name={name} spot={spot} keep={keep}>
    {(index, sharp, near) => <Page key={source.id + index} id={source.id} index={index} size={source.pages[index]} wide={sizes[index][0]} sharp={sharp} near={near} />}
  </Pages> : <div className="pdf-view" />;
}
