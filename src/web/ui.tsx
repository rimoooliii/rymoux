// Small UI kit: dropdown menus, context menus and dialogs. Menus close on outside click, Esc, or after a choice.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./Icon.js";
import { useFocusInside } from "./keyboard.js";
import { say } from "../i18n/index.js";

export function useDismiss(open: boolean, close: () => void, inside: () => (HTMLElement | null)[]) {
  useEffect(() => {
    if (!open) return;
    const down = (event: PointerEvent) => {
      if (!inside().some((node) => node?.contains(event.target as Node))) close();
    };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); close(); } };
    const blur = () => close();
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("blur", blur);
    window.addEventListener("resize", blur);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", blur);
      window.removeEventListener("resize", blur);
    };
  }, [open]);
}

/** A button that opens a floating panel anchored to it. */
export function Dropdown({ label, title, trigger, className = "", panelClass = "", placement = "down-start", disabled, keyName, children }: {
  label: string; title?: string; /** The shortcut it stands for (see `press`). */ keyName?: string; trigger: ReactNode; className?: string; panelClass?: string;
  placement?: "down-start" | "down-end" | "up-start" | "up-end"; disabled?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number }>();
  const close = () => setOpen(false);
  useDismiss(open, close, () => [button.current, panel.current]);
  useFocusInside(Boolean(open && position), panel);
  useLayoutEffect(() => {
    if (!open) setPosition(undefined);
    if (!open || !button.current || !panel.current) return;
    const anchor = button.current.getBoundingClientRect();
    const width = panel.current.offsetWidth;
    const margin = 8;
    let left = placement.endsWith("end") ? anchor.right - width : anchor.left;
    left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));
    if (placement.startsWith("up")) setPosition({ left, bottom: window.innerHeight - anchor.top + 6, maxHeight: anchor.top - margin - 6 });
    else setPosition({ left, top: anchor.bottom + 6, maxHeight: window.innerHeight - anchor.bottom - margin - 6 });
  }, [open]);
  return <>
    <button ref={button} type="button" data-key={keyName} className={className + (open ? " open" : "")} aria-label={label} title={title} aria-haspopup="menu" aria-expanded={open}
      disabled={disabled} onClick={() => setOpen(!open)}>{trigger}</button>
    {open && createPortal(<div ref={panel} role="menu" className={"menu " + panelClass} style={position ? { ...position, visibility: "visible" } : { visibility: "hidden", left: 0, top: 0 }}
      onClick={(event) => { if ((event.target as HTMLElement).closest("[data-close]")) close(); }}>
      {children(close)}
    </div>, document.body)}
  </>;
}

export function MenuItem({ icon, label, description, checked, expanded, danger, disabled, onSelect, trailing, keep }: {
  icon?: IconName; label: ReactNode; description?: ReactNode; checked?: boolean; /** Of an entry that unfolds more of them. */ expanded?: boolean; danger?: boolean; disabled?: boolean;
  onSelect?: () => void; trailing?: ReactNode; keep?: boolean;
}) {
  return <button type="button" role={checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={checked} aria-expanded={expanded} disabled={disabled}
    className={"menu-item" + (danger ? " danger" : "") + (description ? " described" : "")} data-close={keep ? undefined : ""} onClick={onSelect}>
    {icon && <Icon name={icon} />}
    <span className="menu-text"><span>{label}</span>{description && <small>{description}</small>}</span>
    {trailing}
    {checked && <span className="menu-check"><Icon name="check" /></span>}
  </button>;
}
export const MenuSeparator = () => <div className="menu-separator" role="separator" />;
export const MenuLabel = ({ children }: { children: ReactNode }) => <div className="menu-label">{children}</div>;

/** A menu shown at the pointer (right click). */
export function ContextMenu({ x, y, close, children }: { x: number; y: number; close: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: x, top: y });
  useDismiss(true, close, () => [panel.current]);
  useFocusInside(true, panel);
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) return;
    const put = () => setPlace({ left: Math.max(8, Math.min(x, window.innerWidth - node.offsetWidth - 8)), top: Math.max(8, Math.min(y, window.innerHeight - node.offsetHeight - 8)) });
    put();
    // Entries that arrive later must not run out of the window.
    const observer = new ResizeObserver(put);
    observer.observe(node);
    return () => observer.disconnect();
  }, [x, y]);
  useEffect(() => {
    const scroll = (event: WheelEvent) => { if (!panel.current?.contains(event.target as Node)) close(); };
    window.addEventListener("wheel", scroll, { passive: true });
    return () => window.removeEventListener("wheel", scroll);
  }, []);
  return createPortal(<div ref={panel} role="menu" className="menu context" style={place}
    onClick={(event) => { if ((event.target as HTMLElement).closest("[data-close]")) close(); }}
    onContextMenu={(event) => event.preventDefault()}>{children}</div>, document.body);
}

// ---------- dialogs ----------
type Request = { id: number; title: string; message?: ReactNode; confirm: string; danger?: boolean; input?: { label?: string; value: string; placeholder?: string };
  resolve: (value: string | boolean | null) => void };
let requests: Request[] = [];
let nextId = 0;
const listeners = new Set<() => void>();
const publish = () => { for (const listener of listeners) listener(); };
function push(request: Omit<Request, "id" | "resolve">) {
  return new Promise<string | boolean | null>((resolve) => {
    requests = [...requests, { ...request, id: ++nextId, resolve }];
    publish();
  });
}
export const askConfirm = (options: { title: string; message?: ReactNode; confirm?: string; danger?: boolean }) =>
  push({ confirm: say("确定"), ...options }).then((value) => value === true);
export const askText = (options: { title: string; label?: string; value?: string; placeholder?: string; confirm?: string }) =>
  push({ title: options.title, confirm: options.confirm ?? say("保存"), input: { label: options.label, value: options.value ?? "", placeholder: options.placeholder } })
    .then((value) => typeof value === "string" ? value : null);

function Dialog({ request }: { request: Request }) {
  const [value, setValue] = useState(request.input?.value ?? "");
  const input = useRef<HTMLInputElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLFormElement>(null);
  useFocusInside(true, box, true);
  const finish = (result: string | boolean | null) => {
    requests = requests.filter(({ id }) => id !== request.id);
    publish();
    request.resolve(result);
  };
  useEffect(() => {
    if (input.current) { input.current.focus(); input.current.select(); } else confirmButton.current?.focus();
  }, []);
  const submit = () => {
    if (!request.input) return finish(true);
    if (value.trim()) finish(value.trim());
  };
  return <div className="dialog-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) finish(request.input ? null : false); }}>
    <form ref={box} role="dialog" aria-modal="true" aria-label={request.title} className="dialog" onSubmit={(event) => { event.preventDefault(); submit(); }}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); finish(request.input ? null : false); } }}>
      <h2>{request.title}</h2>
      {request.message && <div className="dialog-message">{request.message}</div>}
      {request.input && <label className="dialog-field">{request.input.label && <span>{request.input.label}</span>}
        <input ref={input} value={value} placeholder={request.input.placeholder} onChange={(event) => setValue(event.target.value)} /></label>}
      <div className="dialog-actions">
        <button type="button" className="button" onClick={() => finish(request.input ? null : false)}>{say("取消")}</button>
        <button ref={confirmButton} type="submit" className={"button " + (request.danger ? "danger" : "primary")}
          disabled={Boolean(request.input && !value.trim())}>{request.confirm}</button>
      </div>
    </form>
  </div>;
}

export function DialogHost() {
  const current = useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => requests);
  return current.length ? createPortal(<Dialog key={current[0].id} request={current[0]} />, document.body) : null;
}
