// The page's side of the interface language: the choice (kept like the other preferences) and React's part.
import { Fragment, useSyncExternalStore, type ReactNode } from "react";
import { language, onLanguage, setLanguage, setWording, template, type Language, type Text } from "../i18n/index.js";
import { pageSystem } from "../system/page.js";
import { desktopHandlers } from "./desktop.js";
import { readPreference, writePreference } from "./preferences.js";

setWording(pageSystem.words);

export type LanguageChoice = "system" | Language;
/** Chinese until another language is chosen. */
export const languageChoice = () => (readPreference("language") ?? "zh") as LanguageChoice;
export function applyLanguage() {
  const choice = languageChoice(), next = choice === "system" ? navigator.language.startsWith("zh") ? "zh" : "en" : choice;
  document.documentElement.lang = next === "zh" ? "zh-CN" : "en";
  // Files the server writes (exports, diagnostics) follow; what it says is put into the language here.
  document.cookie = `rymoux-language=${next}; path=/; SameSite=Strict; max-age=31536000`;
  // The menus and notifications of the desktop app follow.
  void desktopHandlers()?.language?.postMessage(next);
  setLanguage(next);
}
export function chooseLanguage(choice: LanguageChoice) { writePreference("language", choice); applyLanguage(); }

/** Renders the component again when the language changes. A memoised component needs it for itself. */
export const useLanguage = () => useSyncExternalStore(onLanguage, language);

type Names<Key> = Key extends `${string}{${infer Name}}${infer Rest}` ? Name | Names<Rest> : never;
/** A text with elements in its gaps. */
export function sayWith<Key extends Text>(key: Key, params: { [Name in Names<Key>]: ReactNode }): ReactNode {
  const values = params as Record<string, ReactNode>;
  return pageSystem.words(template(key, values, language())).split(/\{(\w+)\}/).map((part, index) => <Fragment key={index}>{index % 2 ? values[part] : part}</Fragment>);
}
