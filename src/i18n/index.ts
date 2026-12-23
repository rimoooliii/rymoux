// The interface in Chinese and English. The Chinese text is the key: what the Chinese interface shows is what the code
// says, and src/i18n/english.ts holds the English for each. A text without English does not compile, and
// scripts/check-text.ts (part of npm run check) finds Chinese that bypasses this file.
import { english } from "./english.js";
import { fromServer } from "./fromServer.js";

const known = new Map<string, string>();
/** The system's own words for things on the desktop, and its keys (src/system/page.ts); set by the page. */
let wording = (text: string) => text;
export const setWording = (words: (text: string) => string) => { wording = words; known.clear(); };

export type Language = "zh" | "en";
export type Text = keyof typeof english;
type Names<Key> = Key extends `${string}{${infer Name}}${infer Rest}` ? Name | Names<Rest> : never;
/** A text without gaps, for tables of labels. */
export type Label = { [Key in Text]: [Names<Key>] extends [never] ? Key : never }[Text];
type Params<Key, Value> = [Names<Key>] extends [never] ? [] : [params: { [Name in Names<Key>]: Value }];
type English = string | readonly [one: string, other: string];

let current: Language = "zh";
const listeners = new Set<() => void>();
export const language = () => current;
export function setLanguage(next: Language) {
  if (next === current) return;
  current = next;
  for (const listener of [...listeners]) listener();
}
export function onLanguage(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }

/** "@@" and what follows tells apart texts that are the same in Chinese only. */
const chinese = (key: string) => key.replace(/@@.*$/s, "");
const slot = /\{(\w+)\}/g;
/** The template of a text in a language; an English pair is one / many, by {count}, else by the first number. */
export function template(key: string, params: Record<string, unknown>, to: Language, words: Record<string, English> = english) {
  if (to === "zh") return chinese(key);
  const found = words[key];
  if (typeof found === "string") return found;
  const count = params.count ?? [...key.matchAll(slot)].map(([, name]) => params[name]).find((value) => /^\d+$/.test(String(value)));
  return Number(count) === 1 ? found[0] : found[1];
}
export const fill = (text: string, params: Record<string, unknown>) => text.replace(slot, (_, name) => String(params[name]));

export function say<Key extends Text>(key: Key, ...rest: Params<Key, string | number>): string {
  const params = (rest[0] ?? {}) as Record<string, unknown>;
  return fill(wording(template(key, params, current)), params);
}
/** The same in a given language, for what the server writes into files. */
export function sayIn<Key extends Text>(to: Language, key: Key, ...rest: Params<Key, string | number>): string {
  const params = (rest[0] ?? {}) as Record<string, unknown>;
  return fill(template(key, params, to), params);
}

// What the server says stays Chinese on its way here (agents read much of it too) and is put into English where it is
// shown, also when it was written long ago. Texts with gaps are recognised by their pattern; what fills a gap may be
// such a text again.
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
let patterns: { match: RegExp; key: string; names: string[] }[] | undefined;
export function inLanguage(text: string, to?: Language): string;
export function inLanguage(text: string | undefined, to?: Language): string | undefined;
export function inLanguage(text: string | undefined, to = current) {
  if (!text || !/[\u3400-\u9fff]/.test(text)) return text;
  if (to === "zh") return wording(text);
  const before = known.get(text);
  if (before !== undefined) return before;
  patterns ??= Object.keys(fromServer).filter((key) => key.includes("{")).sort((a, b) => b.replace(slot, "").length - a.replace(slot, "").length)
    .map((key) => ({ key, names: [...key.matchAll(slot)].map(([, name]) => name), match: new RegExp("^" + key.split(/\{\w+\}/).map(escape).join("([\\s\\S]*?)") + "$") }));
  let result = text;
  if (Object.hasOwn(fromServer, text)) result = template(text, {}, "en", fromServer);
  else for (const { key, names, match } of patterns) {
    const found = match.exec(text);
    if (!found) continue;
    const params = Object.fromEntries(names.map((name, index) => [name, inner(found[index + 1])]));
    result = fill(template(key, params, "en", fromServer), params);
    break;
  }
  // A tool's own output may follow on the next lines; a line may be made of several such texts.
  if (result === text && text.includes("\n")) result = inLanguage(text.slice(0, text.indexOf("\n")), "en") + text.slice(text.indexOf("\n"));
  if (result === text && text.includes(" · ")) result = text.split(" · ").map((part) => inLanguage(part, "en")).join(" · ");
  if (known.size > 2000) known.clear();
  result = wording(result);
  known.set(text, result);
  return result;
}
/** What fills a gap: a text of its own, or a list of names. */
function inner(text: string): string {
  const whole = inLanguage(text, "en");
  return whole === text && text.includes("、") ? text.split("、").map((part) => inLanguage(part, "en")).join(", ") : whole;
}
/** A text kept as data (a card's kind, a check's result): put into the language if it is one of the interface's. */
export const sayKnown = (text: string) => Object.hasOwn(english, text) ? say(text as "取消") : text;
/** For dates and numbers. */
export const locale = () => current === "zh" ? "zh-CN" : "en-US";
/** A conversation's name is the user's own; only the one it has before it is named belongs to the interface. */
export const titled = (title: string) => title === "新会话" ? say("新会话") : title;
/** The role and tiers Rymoux comes with, by name and purpose, until they are renamed. They are kept in Chinese. */
const builtIns = ["通用", "主力", "经济", "难度高、需要判断力、改错代价大的调研或改动", "大量阅读和检索、机械改动、跑测试"] as const;
export const builtIn = (text: string) => builtIns.find((own) => own === text) ? say(text as (typeof builtIns)[number]) : text;
export const fromBuiltIn = (text: string) => builtIns.find((own) => say(own) === text) ?? text;
