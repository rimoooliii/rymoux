// The right-click menu of a file, the same in the conversations, the workspace panel and the code column.
import { useEffect, useState, type ReactNode } from "react";
import { api } from "./api.js";
import type { OpenFile } from "./codeLink.js";
import { ContextMenu, MenuItem, MenuLabel, MenuSeparator } from "./ui.js";
import { say } from "../i18n/index.js";

export interface MenuAt { x: number; y: number; path: string }
export function FileMenu({ at, session, cwd, open, column, close, children }: {
  at: MenuAt; session?: string; cwd?: string; open: OpenFile;
  /** Offers the code column (not from inside it, nor for what it cannot show). */
  column?: boolean; close: () => void; children?: ReactNode;
}) {
  // The programs on this Mac that say they can open it, its usual one first.
  const [apps, setApps] = useState<{ name: string; path: string }[]>([]);
  useEffect(() => {
    if (!session) return;
    let live = true;
    void api<typeof apps>(`/sessions/${session}/apps?path=${encodeURIComponent(at.path)}`).then((list) => { if (live) setApps(list); }, () => undefined);
    return () => { live = false; };
  }, [session, at.path]);
  const full = at.path.startsWith("/") || !cwd ? at.path : cwd.replace(/\/+$/, "") + "/" + at.path;
  return <ContextMenu x={at.x} y={at.y} close={close}>
    <MenuLabel>{full}</MenuLabel>
    {column && <MenuItem icon="code" label={say("在代码栏打开")} onSelect={() => open(at.path)} />}
    <MenuItem icon="folder" label={say("在访达中显示")} onSelect={() => open(at.path, { reveal: true })} />
    <MenuItem icon="copy" label={say("复制路径")} onSelect={() => void navigator.clipboard?.writeText(full)} />
    <MenuSeparator />
    <MenuLabel>{say("用其他软件打开")}</MenuLabel>
    {apps.length ? apps.map((app, index) => <MenuItem key={app.path} icon="folderOpen" label={app.name + (index ? "" : say("（默认）"))} onSelect={() => open(at.path, { app: app.path })} />)
      : <MenuItem icon="folderOpen" label={say("默认软件")} onSelect={() => open(at.path, { system: true })} />}
    {children}
  </ContextMenu>;
}
