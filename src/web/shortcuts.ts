// Keyboard shortcuts of the page, the same keys as the Claude app where Rymoux has the same function (UX19). ⌘N, ⌘, and
// the zoom keys belong to the desktop app. On Windows ⌘ is Ctrl (src/system/page.ts).
import { pageSystem, type PageSystem } from "../system/page.js";
import type { ProjectDisplay, SessionSummary } from "../server/types.js";

type Key = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;
export type Shortcut = "search" | "sidebar" | "side" | "sideChat" | "changes" | "next" | "previous" | "code" | "main" | "terminal";

/** What a key press asks for in the window as a whole. */
export function shortcutFor({ key, code, metaKey, ctrlKey, shiftKey, altKey }: Key, system: PageSystem = pageSystem): Shortcut | undefined {
  if (altKey) return;
  const { main, control } = system.modifiers({ key, metaKey, ctrlKey, shiftKey, altKey });
  if (control && key === "Tab") return shiftKey ? "previous" : "next";
  if (control && code === "Backquote") return "terminal";
  const letter = key.toLowerCase();
  if (!shiftKey && (metaKey || ctrlKey) && letter === "k") return "search";
  if (!main) return;
  if (shiftKey) return code === "BracketRight" ? "next" : code === "BracketLeft" ? "previous" : letter === "d" ? "changes" : letter === "a" ? "side" : letter === "j" ? "main" : undefined;
  return letter === "j" ? "code" : letter === "b" ? "sidebar" : key === "." && !system.command ? "side" : key === ";" ? "sideChat" : undefined;
}

/** The session before or after the selected one, in the sidebar's order: pinned, by project, then the rest. */
export function neighbour(step: 1 | -1, selected: string | undefined, sessions: SessionSummary[], projects: (ProjectDisplay & { path: string })[]) {
  const shown = sessions.filter(({ empty }) => !empty);
  const rest = shown.filter(({ pinned }) => !pinned);
  const order = [...shown.filter(({ pinned }) => pinned), ...projects.flatMap(({ path }) => rest.filter(({ projectPath }) => projectPath === path)),
    ...rest.filter(({ projectPath }) => !projects.some(({ path }) => path === projectPath))].map(({ id }) => id);
  if (!order.length) return;
  const at = order.indexOf(selected ?? "");
  return at < 0 ? order[step > 0 ? 0 : order.length - 1] : order[(at + step + order.length) % order.length];
}

/** Something is open over the conversations (a panel, a dialog, a menu, the figure viewer): Esc and the like are its own. */
export const covered = () => Boolean(document.querySelector(".modal, .dialog-backdrop, .menu, dialog[open]"));
