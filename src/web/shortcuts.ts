// Keyboard shortcuts of the page, the same keys as the Claude app where Rymoux has the same function (UX19). ⌘N, ⌘, and
// the zoom keys belong to the Mac app's menus.
import type { ProjectDisplay, SessionSummary } from "../server/types.js";

type Key = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;
export type Shortcut = "search" | "sidebar" | "side" | "sideChat" | "changes" | "next" | "previous" | "code" | "main" | "terminal"
  | "sidebarColumn" | "mainColumn" | "codeColumn" | "sideColumn" | "tabNext" | "tabPrevious" | "tabClose" | "messageUp" | "messageDown" | "input" | "files" | "run" | "source" | "attach" | "help" | "nebula" | "sideHistory";
/** With ⌥⌘: between the conversations and, as in browsers, the tabs. By place on the keyboard, since ⌥ changes the letter. */
const placed: Record<string, Shortcut> = { ArrowLeft: "tabPrevious", ArrowRight: "tabNext", ArrowUp: "previous", ArrowDown: "next" };
const plain: Record<string, Shortcut> = { j: "code", b: "sidebar", ".": "side", ";": "sideChat", l: "input", o: "files", r: "run", u: "attach", w: "tabClose", y: "sideHistory", "/": "help", arrowup: "messageUp", arrowdown: "messageDown",
  // The columns from left to right.
  "1": "sidebarColumn", "2": "mainColumn", "3": "codeColumn", "4": "sideColumn" };

/** What a key press asks for in the window as a whole. */
export function shortcutFor({ key, code, metaKey, ctrlKey, shiftKey, altKey }: Key): Shortcut | undefined {
  if (altKey) return metaKey && !ctrlKey && !shiftKey ? placed[code] : undefined;
  if (ctrlKey && !metaKey && key === "Tab") return shiftKey ? "previous" : "next";
  if (ctrlKey && !metaKey && code === "Backquote") return "terminal";
  const letter = key.toLowerCase();
  if (!shiftKey && (metaKey || ctrlKey) && letter === "k") return "search";
  if (!metaKey || ctrlKey) return;
  if (shiftKey) return code === "BracketRight" ? "next" : code === "BracketLeft" ? "previous" : letter === "d" ? "changes" : letter === "a" ? "side" : letter === "j" ? "main" : letter === "v" ? "source" : letter === "b" ? "nebula" : undefined;
  return plain[letter];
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
/** Closes that, as Esc would. */
export function uncover() {
  const dialog = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")].at(-1);
  if (dialog) dialog.close();
  else document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
}
