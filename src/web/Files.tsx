// Files an agent delivered: one quiet row per file (its kind as a small badge, its name, its folder), opened in the code
// column on a click when that can show it, else with the system's app; a right click offers the rest. Used under a reply
// and in the workspace panel.
import { useState } from "react";
import { opaqueFile } from "../server/codeFiles.js";
import type { OpenFile } from "./codeLink.js";
import { FileMenu, type MenuAt } from "./FileMenu.js";
import { Icon } from "./Icon.js";
import { say } from "../i18n/index.js";

export const isImage = (path: string) => /\.(?:png|jpe?g|gif|webp|tiff|heic|svg)$/i.test(path);
/** Scratch output (render checks, intermediate builds) is not a delivery. */
export const isScratch = (path: string) => path.split("/").slice(0, -1).some((part) => /^(?:tmp|temp|\.tmp|cache|\.cache|__pycache__)$/i.test(part));
const extension = (path: string) => (/\.([a-z0-9]{1,5})$/i.exec(path)?.[1] ?? "").toUpperCase() || say("文件");

export function FileRows({ files, session, cwd, open, limit }: { files: string[]; session?: string; cwd?: string; open: OpenFile; limit?: number }) {
  const [menu, setMenu] = useState<MenuAt>();
  const [all, setAll] = useState(false);
  const shown = limit && !all && files.length > limit + 1 ? files.slice(0, limit) : files;
  const full = (path: string) => path.startsWith("/") ? path : (cwd ? cwd.replace(/\/+$/, "") + "/" : "") + path;
  return <>
    <ul className="file-rows">{shown.map((path) => {
      const slash = path.lastIndexOf("/");
      return <li key={path}>
        <button type="button" className="file-row" title={full(path) + (opaqueFile.test(path) ? say("\n点击用默认软件打开，右键选择其他方式") : say("\n点击在代码栏打开，右键选择其他方式"))}
          onClick={(event) => open(path, { reveal: event.altKey })} onContextMenu={(event) => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY, path }); }}>
          <span className="file-badge">{extension(path)}</span>
          <span className="file-name">{path.slice(slash + 1)}</span>
          {slash > 0 && <span className="file-dir">{path.startsWith("/") ? path.slice(0, slash).replace(/^\/Users\/[^/]+/, "~") : path.slice(0, slash)}</span>}
        </button>
        <button type="button" className="icon-button file-reveal" title={say("在访达中显示")} aria-label={say("在访达中显示 {path}", { path })} onClick={() => open(path, { reveal: true })}><Icon name="folder" size={14} /></button>
      </li>;
    })}</ul>
    {shown.length < files.length && <button type="button" className="file-more" onClick={() => setAll(true)}>{say("其余 {count} 个文件", { count: files.length - shown.length })}</button>}
    {menu && <FileMenu at={menu} session={session} cwd={cwd} open={open} column={!opaqueFile.test(menu.path)} close={() => setMenu(undefined)} />}
  </>;
}

/** Under a reply: only what this reply delivered (no figures, no scratch output). */
export function Deliverables({ files, session, cwd, open }: { files: string[]; session?: string; cwd?: string; open: OpenFile }) {
  const delivered = files.filter((path) => !isImage(path) && !isScratch(path));
  if (!delivered.length) return null;
  return <section className="deliverables" aria-label={say("交付的文件")}>
    <div className="deliverables-head"><span>{say("交付的文件 · {count}", { count: delivered.length })}</span>
      <button type="button" title={cwd ?? say("这个会话的工作目录")} onClick={() => open(undefined)}><Icon name="folderOpen" size={13} />{say("工作目录")}</button></div>
    <FileRows files={delivered} session={session} cwd={cwd} open={open} limit={3} />
  </section>;
}
