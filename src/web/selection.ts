// A KaTeX formula has two renderings (MathML and HTML). Read its TeX annotation once,
// even if the drag starts or ends on one glyph. Leave the user's visible range untouched.
function formulaAt(node: Node) {
  const element = node instanceof Element ? node : node.parentElement;
  return element?.closest(".katex-display") ?? element?.closest(".katex");
}

export function selectionText(source: Range) {
  const range = source.cloneRange();
  const first = formulaAt(range.startContainer), last = formulaAt(range.endContainer);
  if (first) range.setStartBefore(first);
  if (last) range.setEndAfter(last);
  const fragment = range.cloneContents();
  for (const math of fragment.querySelectorAll(".katex")) {
    const tex = math.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
    if (!tex) continue;
    const display = math.closest(".katex-display");
    if (display) display.replaceWith("\n$$\n" + tex + "\n$$\n");
    else math.replaceWith("$" + tex + "$");
  }
  fragment.querySelectorAll("button, svg, .message-actions, .meta, [hidden], details:not([open]) > :not(summary)").forEach(node => node.remove());
  fragment.querySelectorAll("br").forEach(node => node.replaceWith("\n"));
  fragment.querySelectorAll("th:not(:last-child), td:not(:last-child)").forEach(node => node.after("\t"));
  fragment.querySelectorAll("p, li, pre, tr, summary, h1, h2, h3, h4, h5, h6").forEach(node => node.after("\n"));
  return (fragment.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
}
