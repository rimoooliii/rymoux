// MEM1: conventions the user asked to keep. A reply may end with :remember[…]; only when the user presses "记下" does
// Rymoux add it as a line under "## 约定" in the project's AGENTS.md, and "撤销" takes that line out again. Nothing
// is ever written on the model's say alone.
import { FileError } from "./files.js";
import { read, save } from "./memory.js";

const heading = /^##\s*约定\s*$/;
export function conventionLine(text: unknown) {
  const value = typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
  if (!value || value.length > 500) throw new FileError("约定应是一句话，不超过 500 字");
  return "- " + value;
}
/** The rows of the "## 约定" section: from its heading to the next heading of the same or a higher level. */
function section(lines: string[]) {
  const start = lines.findIndex((line) => heading.test(line));
  if (start < 0) return undefined;
  let end = start + 1;
  while (end < lines.length && !/^#{1,2}\s/.test(lines[end])) end++;
  return { start, end };
}
export async function remember(root: string, text: unknown) {
  const line = conventionLine(text);
  const file = await read(root, "AGENTS.md");
  const lines = (file?.text ?? "").replaceAll("\r\n", "\n").split("\n");
  const at = section(lines);
  if (at && lines.slice(at.start, at.end).includes(line)) return { added: false };
  if (at) {
    let end = at.end;
    while (end > at.start + 1 && !lines[end - 1].trim()) end--;
    lines.splice(end, 0, ...(end === at.start + 1 ? [""] : []), line);
  } else {
    while (lines.length && !lines.at(-1)!.trim()) lines.pop();
    lines.push(...(lines.length ? [""] : []), "## 约定", "", line);
  }
  await save(root, "AGENTS.md", lines.join("\n").replace(/\n*$/, "\n"), file?.hash ?? null);
  return { added: true };
}
export async function forget(root: string, text: unknown) {
  const line = conventionLine(text);
  const file = await read(root, "AGENTS.md");
  if (!file) return { removed: false };
  const lines = file.text.replaceAll("\r\n", "\n").split("\n");
  const at = section(lines);
  const index = at ? lines.slice(at.start, at.end).indexOf(line) : -1;
  if (!at || index < 0) return { removed: false };
  lines.splice(at.start + index, 1);
  await save(root, "AGENTS.md", lines.join("\n"), file.hash);
  return { removed: true };
}
export async function remembered(root: string, text: unknown) {
  const file = await read(root, "AGENTS.md").catch(() => undefined);
  const lines = (file?.text ?? "").replaceAll("\r\n", "\n").split("\n");
  const at = section(lines);
  return Boolean(at && lines.slice(at.start, at.end).includes(conventionLine(text)));
}
