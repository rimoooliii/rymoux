/** Two fingers on the trackpad: `zoom` gets the change since the last call and the point under the pointer. WebKit tells
 * of a pinch as a gesture, other engines as a wheel with Ctrl held. With a mouse: the wheel with ⌘. */
export function onPinch(node: HTMLElement, zoom: (factor: number, x: number, y: number) => void) {
  let before = 1;
  const start = (event: Event) => { event.preventDefault(); before = 1; };
  const change = (event: Event) => {
    event.preventDefault();
    const { scale, clientX, clientY } = event as Event & { scale: number; clientX: number; clientY: number };
    zoom(scale / before, clientX, clientY);
    before = scale;
  };
  const wheel = (event: WheelEvent) => { if (event.ctrlKey || event.metaKey) { event.preventDefault(); zoom(Math.exp(-event.deltaY * 0.01), event.clientX, event.clientY); } };
  node.addEventListener("gesturestart", start);
  node.addEventListener("gesturechange", change);
  node.addEventListener("wheel", wheel, { passive: false });
  return () => { node.removeEventListener("gesturestart", start); node.removeEventListener("gesturechange", change); node.removeEventListener("wheel", wheel); };
}
