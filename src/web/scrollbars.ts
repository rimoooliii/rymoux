/** With a mouse connected macOS shows scroll bars all the time, wide ones that take room. Marks the page while that is so
 * (styles.css then draws slim ones), and notices when a mouse comes or goes: the room inside the probe changes. */
export function watchScrollbars() {
  const probe = document.createElement("div"), inside = document.createElement("div");
  probe.className = "scroll-probe";
  probe.append(inside);
  document.body.append(probe);
  new ResizeObserver(() => {
    if (probe.offsetWidth > probe.clientWidth) document.documentElement.dataset.scrollbars = "always";
    else delete document.documentElement.dataset.scrollbars;
  }).observe(inside);
}
