// Files the code column shows as what they are rather than as text: tables, PDFs and web pages.
import { csvParseRows, tsvParseRows } from "d3-dsv";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { api, fileUrl } from "./api.js";
import { pageSystem } from "../system/page.js";
import { say } from "../i18n/index.js";

export const isTable = (path: string) => /\.(?:csv|tsv)$/i.test(path);
export const isPage = (path: string) => /\.html?$/i.test(path);
const numeric = (text: string) => text.trim() !== "" && Number.isFinite(Number(text));

export function TablePreview({ path, text }: { path: string; text: string }) {
  const [shown, setShown] = useState(500);
  const rows = useMemo(() => (/\.tsv$/i.test(path) ? tsvParseRows : csvParseRows)(text.replace(/^\ufeff/, "")), [path, text]);
  // A first row without numbers names the columns.
  const named = rows.length > 1 && rows[0].every((cell) => !numeric(cell));
  const body = named ? rows.slice(1) : rows;
  const columns = useMemo(() => Math.max(0, ...rows.slice(0, 2000).map(({ length }) => length)), [rows]);
  if (!body.length) return <p className="code-empty">{say("表格是空的。")}</p>;
  return <div className="table-preview"><table>
    {named && <thead><tr><th />{Array.from({ length: columns }, (_, i) => <th key={i} className={numeric(body[0][i] ?? "") ? "number" : undefined}>{rows[0][i]}</th>)}</tr></thead>}
    <tbody>{body.slice(0, shown).map((row, index) => <tr key={index}><th>{index + 1}</th>{Array.from({ length: columns }, (_, i) => <td key={i} className={numeric(row[i] ?? "") ? "number" : undefined}>{row[i]}</td>)}</tr>)}</tbody>
  </table>{shown < body.length && <button type="button" className="table-more" onClick={() => setShown(shown + 2000)}>{say("还有 {count} 行", { count: body.length - shown })}</button>}</div>;
}

const Reader = lazy(() => import("./PdfReader.js"));

export const PdfPreview = ({ session, path, version }: { session: string; path: string; version: string | number }) =>
  pageSystem.pdfReader ? <Suspense fallback={<p className="code-empty">{say("正在读取…")}</p>}>
    <Reader key={path + ":" + version} src={fileUrl(session, path) + "&v=" + version} />
  </Suspense> : <iframe key={version} className="code-frame" title={path} src={fileUrl(session, path) + "&inline=1&v=" + version} />;

/** A page of the working folder, in a sandbox of its own (see /preview on the server). */
export function PagePreview({ session, path, version }: { session: string; path: string; version: string }) {
  const [base, setBase] = useState<string>();
  useEffect(() => { let live = true; void api<{ base: string }>("/sessions/" + session + "/preview").then((next) => { if (live) setBase(next.base); }); return () => { live = false; }; }, [session]);
  return base ? <iframe key={version} className="code-frame page" title={path} sandbox="allow-scripts allow-forms allow-modals allow-popups" src={base + path.split("/").map(encodeURIComponent).join("/")} /> : null;
}
