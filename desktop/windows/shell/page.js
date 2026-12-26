// What the Windows app adds to Rymoux's page before it loads: the bridge the page already uses on the Mac
// (src/web/desktop.ts), the window's buttons, and the keys that belong to the Mac's menus.
(() => {
  if (window !== window.top) return;
  const invoke = (command, args) => window.__TAURI_INTERNALS__.invoke(command, args);
  const handler = (postMessage) => ({ postMessage });
  // Keep the page still through the save and the reply. The window buttons live outside #root.
  let closing;
  window.__rymouxCancelQuit = () => closing?.abort();
  window.__rymouxQuit = async request => {
    closing?.abort();
    const check = closing = new AbortController();
    const root = document.getElementById("root");
    if (root) {
      root.inert = true;
      check.signal.addEventListener("abort", () => { root.inert = false; }, { once: true });
    }
    try {
      const wait = [];
      window.dispatchEvent(new CustomEvent("rymoux:before-quit", { detail: { wait, signal: check.signal } }));
      const button = await Promise.all(wait).then(() => "saved", () => "unsaved");
      if (!check.signal.aborted) await invoke("window_button", { button, request });
    } finally { check.abort(); }
  };
  // Files dropped on the window: the page gets their contents; WebView2 hands their paths to the app, which sends them back.
  let dropped = Promise.resolve([]), arrived = () => {};
  window.__rymouxDropped = (paths) => arrived(paths);
  window.addEventListener("drop", (event) => {
    if (!event.dataTransfer?.files.length || !window.chrome?.webview?.postMessageWithAdditionalObjects) return;
    dropped = new Promise((resolve) => { arrived = resolve; });
    window.chrome.webview.postMessageWithAdditionalObjects("rymoux:dropped", event.dataTransfer.files);
  }, true);
  window.webkit = { messageHandlers: {
    chooseWorkspace: handler((current) => invoke("choose_workspace", { current })),
    droppedFiles: handler(() => dropped),
    language: handler((language) => invoke("language", { language })),
  } };

  const say = (event) => window.dispatchEvent(new Event("rymoux:" + event));
  document.addEventListener("keydown", (event) => {
    if (event.isComposing || event.target.closest?.(".terminal-view") && event.ctrlKey && /^[a-z]$/i.test(event.key)) return;
    if (event.key === "F11") { event.preventDefault(); void invoke("window_button", { button: "fullscreen" }); return; }
    if (!event.ctrlKey || event.metaKey || event.altKey) return;
    const does = { n: () => say("new-conversation"), ",": () => say("settings"), "/": () => say("commands"),
      "=": () => invoke("zoom", { step: 1 }), "+": () => invoke("zoom", { step: 1 }), "-": () => invoke("zoom", { step: -1 }), 0: () => invoke("zoom", { step: 0 }) }[event.key.toLowerCase()];
    if (!does || (event.shiftKey && event.key !== "+")) return;
    event.preventDefault();
    event.stopPropagation();
    void does();
  }, true);

  // The header moves the window, as a title bar does.
  document.addEventListener("mousedown", (event) => {
    if (!event.isTrusted || event.button !== 0 || !event.target.closest(".sidebar-top, .pane-header, body > #status")) return;
    if (event.target.closest("button, a, input, select, textarea, [role=tab], [role=button], [contenteditable]")) return;
    event.preventDefault();
    void invoke(event.detail === 2 ? "window_button" : "drag_header", event.detail === 2 ? { button: "maximize" } : undefined);
  }, true);

  function buttons() {
    document.documentElement.dataset.desktop = "windows";
    const style = document.createElement("style");
    style.textContent = `
      .window-buttons { position: fixed; inset: 0 0 auto auto; margin: 0; padding: 0; border: 0; display: flex; height: var(--header, 32px); z-index: 2147483647; background: none; overflow: visible; }
      .window-buttons button { width: 42px; height: 100%; padding: 0; border: 0; border-radius: 0; display: grid; place-items: center; background: transparent; color: var(--text, #6b6a66); outline-offset: -2px; }
      .window-buttons button:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
      .window-buttons button:last-child:hover { background: #c42b1c; color: #fff; }
      .window-buttons svg { width: 10px; height: 10px; fill: none; stroke: currentColor; }`;
    document.head.append(style);
    const bar = document.createElement("div");
    bar.className = "window-buttons";
    // Above dialogs as well, which the browser draws over everything else.
    bar.popover = "manual";
    const shapes = { minimize: "M0 5.5h10", maximize: "M.5.5h9v9h-9z", restore: "M2.5 2.5v-2h7v7h-2M.5 2.5h7v7h-7z", close: "M0 0l10 10M10 0L0 10" };
    const names = { minimize: ["最小化", "Minimise"], maximize: ["最大化", "Maximise"], restore: ["还原", "Restore"], close: ["关闭", "Close"] };
    let maximized = false;
    const draw = () => bar.replaceChildren(...["minimize", maximized ? "restore" : "maximize", "close"].map((shape) => {
      const button = document.createElement("button"), name = names[shape][document.documentElement.lang.startsWith("zh") ? 0 : 1];
      button.type = "button"; button.tabIndex = -1; button.title = name; button.setAttribute("aria-label", name);
      button.innerHTML = `<svg viewBox="0 0 10 10" aria-hidden="true"><path d="${shapes[shape]}"/></svg>`;
      button.addEventListener("click", () => void invoke("window_button", { button: shape === "restore" ? "maximize" : shape }));
      return button;
    }));
    window.__rymouxMaximized = (now) => { maximized = now; draw(); };
    draw();
    document.body.append(bar);
    bar.showPopover();
    new MutationObserver((changes) => {
      if (changes.some(({ target }) => target.nodeName === "DIALOG")) { bar.hidePopover(); bar.showPopover(); }
      if (changes.some(({ target }) => target === document.documentElement)) draw();
    }).observe(document.documentElement, { subtree: true, attributeFilter: ["open", "lang"] });
    void invoke("window_button", { button: "state" });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", buttons); else buttons();
})();
