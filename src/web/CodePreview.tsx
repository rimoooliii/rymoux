// Files the code column shows as what they are rather than as text: tables, PDFs and web pages.
import { csvParseRows, tsvParseRows } from "d3-dsv";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, fileUrl } from "./api.js";
import { say } from "../i18n/index.js";
import { fileName, type OpenFile } from "./codeLink.js";
import { desktopHandlers } from "./desktop.js";
import { ImageDialog, useFitted } from "./Figure.js";
import { Icon } from "./Icon.js";
import { RenderMarkdown } from "./Message.js";
import { Pages, type Size } from "./Pages.js";
import { PdfView } from "./PdfView.js";
import { filePlace, keepFilePlace } from "./places.js";

export const isTable = (path: string) => /\.(?:csv|tsv)$/i.test(path);
export const isPage = (path: string) => /\.html?$/i.test(path);
export const isMarkdown = (path: string) => /\.(?:md|markdown)$/i.test(path);
const numeric = (text: string) => text.trim() !== "" && Number.isFinite(Number(text));

/** For a preview that scrolls: opens where it was left. */
function useScrollPlace(session: string, path: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (ref.current) ref.current.scrollTop = filePlace(session, path).preview ?? 0; }, []);
  return { ref, onScroll: () => keepFilePlace(session, path, { preview: ref.current!.scrollTop }) };
}

export function TablePreview({ session, path, text }: { session: string; path: string; text: string }) {
  const place = useScrollPlace(session, path);
  const [shown, setShown] = useState(500);
  const rows = useMemo(() => (/\.tsv$/i.test(path) ? tsvParseRows : csvParseRows)(text.replace(/^\ufeff/, "")), [path, text]);
  // A first row without numbers names the columns.
  const named = rows.length > 1 && rows[0].every((cell) => !numeric(cell));
  const body = named ? rows.slice(1) : rows;
  const columns = useMemo(() => Math.max(0, ...rows.slice(0, 2000).map(({ length }) => length)), [rows]);
  if (!body.length) return <p className="code-empty">{say("表格是空的。")}</p>;
  return <div {...place} className="table-preview" tabIndex={0} data-reading><table>
    {named && <thead><tr><th />{Array.from({ length: columns }, (_, i) => <th key={i} className={numeric(body[0][i] ?? "") ? "number" : undefined}>{rows[0][i]}</th>)}</tr></thead>}
    <tbody>{body.slice(0, shown).map((row, index) => <tr key={index}><th>{index + 1}</th>{Array.from({ length: columns }, (_, i) => <td key={i} className={numeric(row[i] ?? "") ? "number" : undefined}>{row[i]}</td>)}</tr>)}</tbody>
  </table>{shown < body.length && <button type="button" className="table-more" onClick={() => setShown(shown + 2000)}>{say("还有 {count} 行", { count: body.length - shown })}</button>}</div>;
}

/** A Markdown file as it reads: the same rendering as the replies, with links and images from the file's own folder. */
export function MarkdownPreview({ session, cwd, path, text, open }: { session: string; cwd?: string; path: string; text: string; open: OpenFile }) {
  // The settings some tools keep at the top of a file are not Markdown: shown as what they are.
  const shown = text.replace(/^\ufeff?---\r?\n([\s\S]*?)\r?\n---(?=\r?\n|$)/, "```yaml\n$1\n```\n");
  return <div {...useScrollPlace(session, path)} className="markdown-preview" tabIndex={0} data-reading><article className="markdown">
    <RenderMarkdown text={shown} sessionId={session} cwd={cwd} folder={path.startsWith("/") ? "" : path.slice(0, path.lastIndexOf("/") + 1)} open={open} codeControls={false} />
  </article></div>;
}

/** A picture, to be moved and enlarged like the pages of a PDF. When the file changes, the view stays where it is. */
export function ImagePreview({ session, path, version, open }: { session: string; path: string; version: string | number; open: () => void }) {
  const src = useFitted(fileUrl(session, path) + "&v=" + version, path), drawing = /\.svg$/i.test(path);
  const [shown, setShown] = useState<{ src: string; sizes: Size[] }>();
  const [error, setError] = useState(false);
  const [large, setLarge] = useState(false);
  useEffect(() => {
    const image = new Image();
    let live = true;
    // An SVG file that names no size has none.
    image.onload = () => { if (live) { setError(false); setShown({ src, sizes: [[image.naturalWidth || 300, image.naturalHeight || 150]] }); } };
    image.onerror = () => { if (live) setError(true); };
    image.src = src;
    return () => { live = false; };
  }, [src]);
  if (error) return <div className="code-empty"><p>{say("这张图片在这里打不开，可能已损坏。")}</p><button type="button" className="button" onClick={open}>{say("用本机程序打开")}</button></div>;
  if (!shown) return <div className="pdf-view" />;
  return <>
    <Pages sizes={shown.sizes} most={drawing ? 3 : 1} name={path} spot={filePlace(session, path).spot} keep={(spot) => keepFilePlace(session, path, { spot })} className={drawing ? "picture drawing" : "picture"}
      tools={<button type="button" aria-label={say("铺满窗口看")} title={say("铺满窗口看")} onClick={() => setLarge(true)}><Icon name="larger" size={13} /></button>}>
      {() => <img src={shown.src} alt={fileName(path)} draggable={false} />}
    </Pages>
    {large && <ImageDialog src={shown.src} label={path} open={open} close={() => setLarge(false)} />}
  </>;
}

/** The Mac app draws the pages (PDFKit) for a viewer of our own; an ordinary browser shows PDFs by itself. */
export const PdfPreview = ({ session, path, version, open }: { session: string; path: string; version: string | number; open: () => void }) => desktopHandlers()?.pdf
  ? <PdfView src={fileUrl(session, path)} version={version} name={path} open={open} spot={filePlace(session, path).spot} keep={(spot) => keepFilePlace(session, path, { spot })} />
  : <iframe key={version} className="code-frame" title={path} src={fileUrl(session, path) + "&inline=1&v=" + version} />;

/** A page of the working folder, in a sandbox of its own (see /preview on the server). */
export function PagePreview({ session, path, version }: { session: string; path: string; version: string }) {
  const [base, setBase] = useState<string>();
  useEffect(() => { let live = true; void api<{ base: string }>("/sessions/" + session + "/preview").then((next) => { if (live) setBase(next.base); }); return () => { live = false; }; }, [session]);
  return base ? <iframe key={version} className="code-frame page" title={path} sandbox="allow-scripts allow-forms allow-modals allow-popups" src={base + path.split("/").map(encodeURIComponent).join("/")} /> : null;
}
