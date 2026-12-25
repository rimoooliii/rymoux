import { commandFor } from "./commands.js";
import { sky } from "./sky.js";
// The page's side of the system layer: keys, and the names of things on the desktop. Both systems implement the whole
// interface. Texts are written once, in the Mac's words; Windows puts its own words in.
type Key = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;
export interface PageSystem {
  command: typeof commandFor | null;
  gallery: typeof sky | null;
  composerFraction: number;
  folderName(path: string): string | undefined;
  nebulaScale(dpr: number): number;
  skyShortcut(event: Key): boolean;
  markdownPreview: boolean;
  pdfReader: boolean;
  fitCompactSvg: boolean;
  /** `main`: the key of most shortcuts alone (⌘ on the Mac); `control`: Ctrl alone. */
  modifiers(event: Key): { main: boolean; control: boolean };
  /** A text of the interface in this system's words, its shortcuts in this system's keys. */
  words(text: string): string;
  /** Whether a key in the terminal is the page's (copying, pasting) and not the shell's. */
  terminalLeaves(event: Key, selected: boolean): boolean;
}

export const macPage: PageSystem = {
  command: null, gallery: null, composerFraction: .4,
  folderName: path => path.split("/").filter(Boolean).pop(),
  nebulaScale: dpr => Math.min(dpr, 1.5),
  skyShortcut: () => false,
  markdownPreview: false, pdfReader: false, fitCompactSvg: false,
  modifiers: ({ metaKey, ctrlKey }) => ({ main: metaKey && !ctrlKey, control: ctrlKey && !metaKey }),
  words: (text) => text,
  terminalLeaves: () => false,
};

const keys: Record<string, string> = { "⌘": "Ctrl", "⌃": "Ctrl", "⇧": "Shift", "⌥": "Alt", "↩": "Enter" };
const terms: [RegExp, string][] = [
  [/macOS 钥匙串/g, "Windows 凭据管理器"], [/钥匙串/g, "凭据管理器"], [/访达/g, "资源管理器"], [/废纸篓/g, "回收站"], [/Mac 版/g, "Windows 版"], [/这台 Mac/g, "这台电脑"],
  [/macOS keychain/g, "Windows Credential Manager"], [/\b[Kk]eychain\b/g, "Credential Manager"], [/\bFinder\b/g, "File Explorer"], [/\bTrash\b/g, "Recycle Bin"], [/\bRymoux for Mac\b/g, "Rymoux for Windows"], [/\bthis Mac\b/g, "this computer"],
];
export const windowsPage: PageSystem = {
  command: commandFor, gallery: sky, composerFraction: .75,
  folderName: path => path.split(/[\\/]/).filter(Boolean).pop(),
  nebulaScale: dpr => dpr,
  skyShortcut: ({ key, ctrlKey, altKey, shiftKey, metaKey }) => key.toLowerCase() === "b" && ctrlKey && !altKey && shiftKey && !metaKey,
  markdownPreview: true, pdfReader: true, fitCompactSvg: true,
  modifiers: ({ metaKey, ctrlKey }) => ({ main: ctrlKey && !metaKey, control: ctrlKey && !metaKey }),
  words(text) {
    // "⌘⇧G" → "Ctrl+Shift+G"; Enter alone stands for itself.
    const spelled = text.replaceAll("⌘.", "⌘⇧A").replace(/([⌘⌃⇧⌥]+)(.)|↩/gu, (_, held: string | undefined, key: string) => held ? [...held, key].map((part) => keys[part] ?? part).join("+") : "Enter");
    return terms.reduce((said, [mac, own]) => said.replace(mac, own), spelled);
  },
  // Ctrl+C copies what is selected, and interrupts when nothing is; Ctrl+V pastes.
  terminalLeaves: ({ key, ctrlKey, altKey, metaKey }, selected) => ctrlKey && !altKey && !metaKey && (key.toLowerCase() === "v" || (key.toLowerCase() === "c" && selected)),
};

export const pageSystem: PageSystem = /\bWindows\b/.test(globalThis.navigator?.userAgent ?? "") ? windowsPage : macPage;
