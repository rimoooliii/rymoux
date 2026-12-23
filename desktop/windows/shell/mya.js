// Mya's window on Windows: what the Mac app does with AppKit events (desktop/macos/Companion.swift). The drawing and her
// reactions are the shared companion/ files; mageInput is theirs.
(() => {
  const invoke = (command, args) => window.__TAURI_INTERNALS__.invoke(command, args);
  const at = (event) => [event.clientX / innerWidth, event.clientY / innerHeight];
  let start, moved = false, last;
  addEventListener("pointermove", (event) => {
    if (!start) return window.mageInput?.("move", ...at(event));
    const x = event.screenX - start.x, y = event.screenY - start.y;
    if (!moved && Math.hypot(x, y) <= 3) return;
    moved = true;
    void invoke("mya_move", { x, y });
    if (event.timeStamp > last.time) window.mageInput?.("drag", (event.screenX - last.x) / (event.timeStamp - last.time) * 1000, 0);
    last = { x: event.screenX, time: event.timeStamp };
  });
  addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    start = { x: event.screenX, y: event.screenY }; last = { x: event.screenX, time: event.timeStamp }; moved = false;
    document.documentElement.setPointerCapture(event.pointerId);
    void invoke("mya_moved");
  });
  addEventListener("pointerup", (event) => {
    if (event.button !== 0 || !start) return;
    start = undefined;
    if (moved) void invoke("mya_moved"); else window.mageInput?.("tap", ...at(event));
  });
  // A notch of the wheel is 100 pixels; a pinch arrives as small steps with Ctrl.
  addEventListener("wheel", (event) => { event.preventDefault(); void invoke("mya_scale", { factor: Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0008)) }); }, { passive: false });
  addEventListener("contextmenu", (event) => { event.preventDefault(); void invoke("mya_menu"); });
})();
