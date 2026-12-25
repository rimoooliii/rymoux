// Working without the mouse: moving the focus between the columns, along lists and menus, and through the messages.
import { useEffect, useRef, type RefObject } from "react";
import { covered } from "./shortcuts.js";

export type Column = "sidebar" | "main" | "code" | "side";
/** Where the focus goes in each column: the first of these that is there. */
const entrances: Record<Column, string[]> = {
  sidebar: [".nav-row.selected > .nav-main", ".nav-main", "button"],
  main: [".composer textarea", ".selection-bar button"],
  code: [".cm-content", ".blank-path:enabled", "[data-reading]", ".xterm-helper-textarea", ".tree-row.active", ".tree-row", ".code-tabs button"],
  side: [".composer textarea", ".cm-content", ".blank-path:enabled", "[data-reading]", "button"],
};
const roots: Record<Column, string> = { sidebar: ".sidebar", main: ".pane-slot:not([hidden]) > .main, .app > .main", code: ".code-pane", side: ".side-pane.open" };
const shown = (node: Element) => node.getClientRects().length > 0 && !node.closest("[inert]") && getComputedStyle(node).visibility !== "hidden";
const first = (root: Element, selectors: string[]) => {
  for (const selector of selectors) for (const node of root.querySelectorAll<HTMLElement>(selector)) if (shown(node) && !node.matches(":disabled")) return node;
};

export const columnRoot = (name: Column) => [...document.querySelectorAll<HTMLElement>(roots[name])].find(shown);
/** The column the focus is on its way to: a key pressed before it has arrived is meant for that one. */
let heading: Column | undefined;
export const currentColumn = () => heading ?? (["sidebar", "code", "side", "main"] as const).find((name) => columnRoot(name)?.contains(document.activeElement));

/** Marks the page while the keyboard is in use, until the next click: the place of the focus is then shown clearly.
 * (WebKit's :focus-visible leaves out a focus that was moved by a shortcut.) */
export function watchKeyboard() {
  const root = document.documentElement;
  const keys = () => { root.dataset.keys = ""; }, pointer = () => { delete root.dataset.keys; heading = undefined; };
  window.addEventListener("keydown", keys, true);
  window.addEventListener("pointerdown", pointer, true);
  return () => { window.removeEventListener("keydown", keys, true); window.removeEventListener("pointerdown", pointer, true); };
}

let waiting = 0;
/** Puts the focus into a column, as soon as it is on screen (it may have to open or load first). `list`: into its files,
 * which unfold for that. `wanted`: only there, once it has come. */
export function focusColumn(name: Column, list = false, wanted = list ? [".tree-row.active", ".tree-row"] : entrances[name]) {
  const until = performance.now() + 1500, ticket = ++waiting;
  heading = name;
  const attempt = () => {
    if (ticket !== waiting) return;
    // Whatever opened in the meantime has the focus now.
    if (covered()) { heading = undefined; return; }
    const root = columnRoot(name), node = root && first(root, wanted);
    if (list && root && !node) first(root, ['[data-key="files"][aria-pressed="false"]'])?.click();
    if (!node && performance.now() < until) { requestAnimationFrame(attempt); return; }
    heading = undefined;
    node?.focus();
  };
  requestAnimationFrame(attempt);
}
/** Presses the button that stands for a shortcut, in the column with the focus or else wherever it is on screen. */
export function press(name: string) {
  const column = currentColumn(), root = column && columnRoot(column), selector = `[data-key="${name}"]`;
  const button = (root && first(root, [selector])) ?? first(document.body, [selector]);
  button?.click();
  return Boolean(button);
}

/** Opens the menu behind such a button as soon as that is on screen and at rest, with the focus on the menu's current entry. */
export function pressMenu(name: string) {
  const until = performance.now() + 1500;
  const attempt = () => {
    const menu = document.querySelector(".menu");
    if (menu && shown(menu)) { first(menu, ['[aria-checked="true"]', "[aria-checked]"])?.focus(); return; }
    if (!menu && !document.querySelector(".side-pane")?.getAnimations().length) press(name);
    if (performance.now() < until) requestAnimationFrame(attempt);
  };
  requestAnimationFrame(attempt);
}

/** ↑ ↓ Home End along the buttons and fields of a list. True when the key was taken. */
export function walk(event: { key: string; target: EventTarget | null; preventDefault(): void; altKey: boolean; ctrlKey: boolean; metaKey: boolean }, list: Element, selector: string) {
  if (event.altKey || event.ctrlKey || event.metaKey || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return false;
  const field = event.target as HTMLInputElement;
  // A slider or a choice uses the arrows itself, and a text field Home and End.
  if (field.matches("select, textarea, input[type=range], input[type=radio]") || (field.matches("input") && ["Home", "End"].includes(event.key))) return false;
  const items = [...list.querySelectorAll<HTMLElement>(selector)].filter((node) => shown(node) && !node.matches(":disabled"));
  if (!items.length) return false;
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : event.key === "ArrowDown" ? (at + 1) % items.length : (Math.max(at, 0) - 1 + items.length) % items.length;
  event.preventDefault();
  items[next].focus();
  return true;
}
/** ← and → in a list with folders: close and open them; ← on an entry goes up to its folder. */
export function fold(event: { key: string; target: EventTarget; preventDefault(): void }, parent: (node: HTMLElement) => HTMLElement | null | undefined) {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  const node = event.target as HTMLElement, open = node.getAttribute("aria-expanded");
  if (!node.matches(".nav-main, .tree-row")) return;
  event.preventDefault();
  if (open === String(event.key === "ArrowLeft")) node.click();
  else if (event.key === "ArrowLeft") parent(node)?.focus();
}

/** The message before or after the one being read. Its buttons are then one Tab away. */
export function stepMessage(step: 1 | -1) {
  const column = columnRoot(currentColumn() === "side" ? "side" : "main"), box = column && first(column, [".scroller"]);
  if (!box) return;
  const items = [...box.querySelectorAll<HTMLElement>(".thread > .message")], top = box.getBoundingClientRect().top;
  const focused = items.indexOf(document.activeElement?.closest<HTMLElement>(".message")!);
  const at = focused >= 0 ? focused : step < 0 ? items.length : items.length - 1;
  const next = items[at + step];
  if (!next) { if (step > 0) { box.scrollTop = box.scrollHeight; first(column, [".composer textarea"])?.focus(); } return; }
  next.tabIndex = -1;
  next.focus({ preventScroll: true });
  box.scrollTop += next.getBoundingClientRect().top - top - 12;
}

/** Page Up and Page Down (fn ↑ ↓) from the composer turn the pages of its conversation. */
export function turnPage(step: 1 | -1) {
  const column = columnRoot(currentColumn() === "side" ? "side" : "main"), box = column && first(column, [".scroller"]);
  box?.scrollBy({ top: step * box.clientHeight * 0.9 });
}

/** The menu of whatever has the focus, as a right click would open it. */
export function openMenu(node: Element) {
  const box = node.getBoundingClientRect();
  node.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: box.left + Math.min(24, box.width / 2), clientY: Math.min(box.bottom, box.top + 28) }));
}

const controls = "button, input, select, textarea, a[href], summary, [tabindex='0'], [contenteditable=true]";
/** A menu or panel takes the focus while it is open and gives it back afterwards. `trap`: Tab stays inside. */
export function useFocusInside(open: boolean, box: RefObject<HTMLElement | null>, trap = false) {
  const before = useRef<Element>(null), was = useRef(false);
  // Noted while rendering: a field in the panel may take the focus as soon as it is on the page.
  if (open && !was.current) before.current = document.activeElement;
  was.current = open;
  useEffect(() => {
    const node = box.current;
    if (!open || !node) return;
    if (!node.contains(document.activeElement)) { node.tabIndex = -1; node.focus({ preventScroll: true }); }
    const key = (event: KeyboardEvent) => {
      if (!trap) { walk(event, node, "button, input, select, [role=menuitem]"); return; }
      if (event.key !== "Tab") return;
      const items = [...node.querySelectorAll<HTMLElement>(controls)].filter((item) => shown(item) && !item.matches(":disabled"));
      const edge = event.shiftKey ? items[0] : items.at(-1), at = document.activeElement;
      if (at === edge || (event.shiftKey && at === node)) { event.preventDefault(); (event.shiftKey ? items.at(-1) : items[0])?.focus(); }
    };
    node.addEventListener("keydown", key);
    return () => {
      node.removeEventListener("keydown", key);
      const at = document.activeElement;
      if (!at || at === document.body || node.contains(at)) (before.current as HTMLElement | null)?.focus?.({ preventScroll: true });
    };
  }, [open]);
}
