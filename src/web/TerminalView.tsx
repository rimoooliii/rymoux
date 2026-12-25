// The terminal under the code (xterm.js), loaded when first opened. The shell belongs to the server and goes on without
// this view; coming back shows its recent output again.
import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITheme } from "@xterm/xterm";
import { useEffect, useRef } from "react";
import { api } from "./api.js";
import { shortcutFor } from "./shortcuts.js";
import { pageSystem } from "../system/page.js";
import "@xterm/xterm/css/xterm.css";
import { say } from "../i18n/index.js";

/** The page's own colours; the sixteen terminal colours lean on its four inks. */
function theme(): ITheme {
  const style = getComputedStyle(document.documentElement), of = (name: string) => style.getPropertyValue(name).trim();
  const [text, muted, key, term, ok, warn, danger] = ["--code-text", "--muted", "--ink-key", "--ink-term", "--ink-ok", "--ink-warn", "--danger"].map(of);
  return { background: of("--sunken"), foreground: text, cursor: of("--text"), cursorAccent: of("--sunken"), selectionBackground: of("--ink-term") + "40",
    black: of("--text"), red: danger, green: ok, yellow: warn, blue: term, magenta: key, cyan: term, white: muted,
    brightBlack: muted, brightRed: danger, brightGreen: ok, brightYellow: warn, brightBlue: term, brightMagenta: key, brightCyan: term, brightWhite: of("--faint") };
}

export function TerminalView({ session, ended, report }: { session: string; ended: () => void; report: (reason: unknown) => void }) {
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const path = "/sessions/" + session + "/terminal", gone = new AbortController();
    const view = new Terminal({ fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--mono"), fontSize: 12.5, lineHeight: 1.3, scrollback: 5000, cursorBlink: true, theme: theme() });
    const fit = new FitAddon();
    view.loadAddon(fit);
    // The window's own shortcuts (⌘J, ⌃` and the rest) stay the window's.
    view.attachCustomKeyEventHandler(event => {
      if (pageSystem.command && event.ctrlKey && /^[a-z]$/i.test(event.key)) return !pageSystem.terminalLeaves(event, view.hasSelection());
      return shortcutFor(event) === undefined && !pageSystem.terminalLeaves(event, view.hasSelection());
    });
    view.open(holder.current!);
    fit.fit();
    // Keys go one request after the other, so that they arrive in the order they were typed.
    let typed = "", sending = false;
    const send = async () => {
      if (sending) return;
      sending = true;
      try { while (typed) { const text = typed; typed = ""; await api(path + "/input", "POST", { text }); } } catch (reason) { report(reason); } finally { sending = false; }
    };
    view.onData((text) => { typed += text; void send(); });
    view.onResize(({ cols, rows }) => void api(path + "/resize", "POST", { cols, rows }).catch(report));
    // A command may have changed the files that are open: look again once it is quiet.
    let quiet: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      const response = await fetch("/api" + path, { method: "POST", signal: gone.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cols: view.cols, rows: view.rows }) });
      if (!response.ok || !response.body) throw new Error((await response.json().catch(() => ({})) as { error?: string }).error ?? say("终端没有打开"));
      const reader = response.body.getReader();
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        view.write(part.value);
        clearTimeout(quiet);
        quiet = setTimeout(() => window.dispatchEvent(new Event("rymoux:files")), 800);
      }
      ended();
    })().catch((reason) => { if (!gone.signal.aborted) { report(reason); ended(); } });
    const size = new ResizeObserver(() => { if (holder.current?.clientHeight) fit.fit(); });
    size.observe(holder.current!);
    const repaint = () => { view.options.theme = theme(); };
    const appearance = new MutationObserver(repaint), dark = matchMedia("(prefers-color-scheme: dark)");
    appearance.observe(document.documentElement, { attributeFilter: ["data-appearance"] });
    dark.addEventListener("change", repaint);
    view.focus();
    return () => { gone.abort(); clearTimeout(quiet); size.disconnect(); appearance.disconnect(); dark.removeEventListener("change", repaint); view.dispose(); };
  }, [session]);
  return <div ref={holder} className="terminal-view" />;
}
