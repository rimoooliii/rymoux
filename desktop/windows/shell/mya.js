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
  // One native resize per frame at most. Preserve every fractional wheel delta, even during IPC.
  let pending = 0, busy = false, frame = 0, timer, done = false;
  function schedule() {
    if (!busy && !frame) frame = requestAnimationFrame(flush);
  }
  async function flush() {
    frame = 0;
    busy = true;
    const delta = pending, finish = done;
    pending = 0; done = false;
    try { await invoke("mya_scale", { factor: Math.exp(delta), finish }); }
    finally {
      busy = false;
      if (pending || done) schedule();
    }
  }
  addEventListener("wheel", (event) => {
    event.preventDefault();
    pending -= event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1) * (event.ctrlKey ? 0.01 : 0.0008);
    done = false;
    schedule();
    clearTimeout(timer);
    timer = setTimeout(() => { done = true; schedule(); }, 160);
  }, { passive: false });
  addEventListener("contextmenu", (event) => { event.preventDefault(); void invoke("mya_menu"); });
})();
