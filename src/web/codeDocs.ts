// The files open in the code column, per conversation. They live outside the pane, so that switching conversations or
// closing the column loses neither the undo history nor what is still being saved. Typing is saved shortly after it
// stops; the server refuses to save over a file that changed elsewhere, and then the user chooses.
import { history, historyKeymap, defaultKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { presentableDiff, unifiedMergeView } from "@codemirror/merge";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Annotation, Compartment, EditorState, RangeSetBuilder, StateEffect, StateField, type Text, type TransactionSpec } from "@codemirror/state";
import { Decoration, type DecorationSet, drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import type { CodeFile } from "../server/code.js";
import { api } from "./api.js";
import { beforeQuit } from "./desktop.js";
import { changingFolder, codeColumn, fileName, resetCodeFolders } from "./codeLink.js";
import { clearRun, runOf } from "./codeRuns.js";
import { pageSystem } from "../system/page.js";
import { askConfirm } from "./ui.js";
import { language, onLanguage, say } from "../i18n/index.js";

export interface Doc {
  session: string; path: string; cwd?: string;
  kind: "loading" | "missing" | CodeFile["kind"];
  /** Why the file is not shown, or was not saved. */
  message?: string;
  state?: EditorState; view?: EditorView; hash: string; saved: string;
  status: "saved" | "dirty" | "saving" | "conflict" | "error";
  theirs?: Extract<CodeFile, { kind: "text" }>;
  scroll?: number; timer?: ReturnType<typeof setTimeout>; saving?: Promise<void>;
  lock: Compartment; clash: Compartment; language: Compartment;
}

const docs = new Map<string, Doc>();
const listeners = new Set<() => void>();
let version = 0;
const publish = () => { version++; for (const listener of listeners) listener(); };
export const subscribeDocs = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const docsVersion = () => version;
const key = (session: string, path: string) => session + "\0" + path;
export const docOf = (session: string, path: string) => docs.get(key(session, path));
const ofSession = (session: string) => [...docs.values()].filter((doc) => doc.session === session);
const locked = new Set<string>();
const readOnly = (session: string) => locked.has(session) || changingFolder(session);

/** Three things stand out: comments, the values one may change, and where something is defined. */
const colours = HighlightStyle.define([
  { tag: [t.comment, t.docComment, t.docString], color: "var(--code-note)" },
  { tag: [t.number, t.string, t.character, t.regexp, t.bool, t.null, t.special(t.string)], color: "var(--ink-term)" },
  { tag: [t.function(t.definition(t.variableName)), t.function(t.definition(t.propertyName)), t.definition(t.className), t.definition(t.typeName), t.heading], color: "var(--ink-key)", fontWeight: "500" },
]);
// The editor speaks English by itself; in Chinese each of its phrases is replaced.
const chinese = { Find: "查找", Replace: "替换为", next: "下一个", previous: "上一个", all: "全选", "match case": "区分大小写",
  regexp: "正则", "by word": "整词", replace: "替换", "replace all": "全部替换", close: "关闭", "Go to line": "跳到行", go: "跳转",
  "current match": "当前匹配", "on line": "在第", "replaced match on line $": "已替换第 $ 行的匹配", "replaced $ matches": "已替换 $ 处" };
const phrases = new Compartment(), spoken = () => EditorState.phrases.of(language() === "zh" ? chinese : {});
onLanguage(() => { for (const doc of docs.values()) dispatch(doc, { effects: phrases.reconfigure(spoken()) }); });

/** Faint vertical lines under each indentation step; a blank line continues those around it. */
const guides = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = this.build(view); }
  update(update: ViewUpdate) { if (update.docChanged || update.viewportChanged) this.decorations = this.build(update.view); }
  build(view: EditorView) {
    const builder = new RangeSetBuilder<Decoration>();
    const unit = view.state.facet(indentUnit), width = unit === "\t" ? view.state.tabSize : unit.length;
    const depth = (text: string) => { let columns = 0; for (const c of text) { if (c === " ") columns++; else if (c === "\t") columns += view.state.tabSize; else return columns; } return -1; };
    for (const { from, to } of view.visibleRanges) {
      const last = view.state.doc.lineAt(to).number;
      let above = 0;
      for (let number = view.state.doc.lineAt(from).number; number <= last; number++) {
        const line = view.state.doc.line(number);
        let columns = depth(line.text);
        if (columns < 0) {
          let next = number + 1;
          while (next <= view.state.doc.lines && next < number + 40 && depth(view.state.doc.line(next).text) < 0) next++;
          columns = Math.min(above, next <= view.state.doc.lines ? Math.max(0, depth(view.state.doc.line(next).text)) : 0);
        } else above = columns;
        const steps = Math.ceil(columns / width);
        if (steps) builder.add(line.from, line.from, Decoration.line({ attributes: { class: "cm-guides", style: `--steps:${steps};--step:${width}ch` } }));
      }
    }
    return builder.finish();
  }
}, { decorations: (plugin) => plugin.decorations });

/** The lines an agent (or another program) just changed, marked until the user types. */
const setTouched = StateEffect.define<{ from: number; to: number }[]>();
const fromDisk = Annotation.define<boolean>();
const touched = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, transaction) {
    for (const effect of transaction.effects) if (effect.is(setTouched)) {
      const lines = new Set(effect.value.flatMap(({ from, to }) => {
        const first = transaction.state.doc.lineAt(from).number, last = transaction.state.doc.lineAt(Math.max(from, to - 1)).number;
        return Array.from({ length: last - first + 1 }, (_, i) => first + i);
      }));
      return Decoration.set([...lines].sort((a, b) => a - b).map((line) => Decoration.line({ class: "cm-touched" }).range(transaction.state.doc.line(line).from)));
    }
    return transaction.docChanged && !transaction.annotation(fromDisk) ? Decoration.none : marks.map(transaction.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

function indentOf(text: string) {
  const lines = text.split("\n", 400).map((line) => /^(\t+|  +)\S/.exec(line)?.[1]).filter((lead) => lead !== undefined);
  if (lines[0]?.startsWith("\t")) return "\t";
  const least = Math.min(...lines.map(({ length }) => length));
  return " ".repeat(least >= 2 && least <= 8 ? least : 4);
}

function editorState(doc: Doc, text: string) {
  const state = EditorState.create({ doc: text, extensions: [
    // A file with Windows line ends keeps them; in any other file a stray \r stays an ordinary character.
    EditorState.lineSeparator.of(text.includes("\r\n") && !/[^\r]\n/.test(text) && !text.startsWith("\n") ? "\r\n" : "\n"),
    lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(), highlightSpecialChars(), history(), drawSelection(), indentOnInput(), bracketMatching(),
    highlightSelectionMatches(), search({ top: true }), phrases.of(spoken()), EditorState.tabSize.of(4), indentUnit.of(indentOf(text)),
    syntaxHighlighting(colours), guides, touched, keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
    doc.lock.of(EditorState.readOnly.of(readOnly(doc.session))), doc.clash.of([]), doc.language.of([]),
    EditorView.contentAttributes.of({ "aria-label": doc.path, spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
    EditorView.updateListener.of((update) => { doc.state = update.state; if (update.docChanged && !update.transactions.some((item) => item.annotation(fromDisk))) typed(doc); }),
  ] });
  void LanguageDescription.matchFilename(languages, fileName(doc.path))?.load().then((support) => dispatch(doc, { effects: doc.language.reconfigure(support) }));
  return state;
}
function dispatch(doc: Doc, spec: TransactionSpec) {
  if (doc.view) doc.view.dispatch(spec);
  else if (doc.state) doc.state = doc.state.update(spec).state;
}
const textOf = (doc: Doc) => doc.state!.sliceDoc();

// ---- reading
const read = (doc: Doc) => api<CodeFile & { cwd?: string }>(`/sessions/${doc.session}/code?path=${encodeURIComponent(doc.path)}`);
export function openDoc(session: string, path: string) {
  const known = docs.get(key(session, path));
  if (known && known.kind !== "missing") return known;
  const doc: Doc = { session, path, kind: "loading", hash: "", saved: "", status: "saved", lock: new Compartment(), clash: new Compartment(), language: new Compartment() };
  docs.set(key(session, path), doc);
  void read(doc).then((file) => {
    doc.cwd = file.cwd;
    doc.kind = file.kind;
    if (file.kind === "text") { doc.hash = file.hash; doc.saved = file.text; doc.state = editorState(doc, file.text); }
  }).catch((error: Error) => { doc.kind = "missing"; doc.message = error.message; }).finally(publish);
  return doc;
}
export async function closeDoc(session: string, path: string) {
  const doc = docs.get(key(session, path));
  if (!doc) return true;
  await save(doc);
  if (pageSystem.command) {
    if (doc.status !== "saved" && (doc.status !== "error" ||
      !await askConfirm({ title: say("放弃未保存的编辑？"), message: path, confirm: say("放弃编辑"), danger: true }))) return false;
  } else if (doc.status === "conflict" || doc.status === "error") return false;
  docs.delete(key(session, path));
  return true;
}

/** Reads the open files again after an agent worked. A change is applied in place (so ⌘Z can take it back) and marked.
 * Returns the first file that changed and where. */
export async function refreshDocs(session: string) {
  let first: { path: string; line: number } | undefined;
  for (const doc of ofSession(session)) {
    if (doc.kind === "loading" || doc.status === "conflict") continue;
    const hash = doc.hash;
    const file = await read(doc).catch((error: Error) => error);
    // Unsaved typing: saving it finds the difference and asks.
    if (doc.status !== "saved") continue;
    if (pageSystem.command) {
      if (changingFolder(session) || docOf(session, doc.path) !== doc || hash !== doc.hash) continue;
      // A refresh from another window must never put B's text in A's undo stack.
      if (!(file instanceof Error) && doc.cwd !== undefined && file.cwd !== doc.cwd) {
        if (ofSession(session).every(item => item.status === "saved")) resetCodeFolders([session]);
        return;
      }
    }
    if (file instanceof Error) { doc.kind = "missing"; doc.message = file.message; doc.state = undefined; continue; }
    doc.cwd = file.cwd;
    if (doc.kind !== "text" || file.kind !== "text" || !doc.state) {
      doc.kind = file.kind; doc.message = undefined;
      if (file.kind === "text") { doc.hash = file.hash; doc.saved = file.text; doc.state = editorState(doc, file.text); }
      continue;
    }
    if (file.hash === doc.hash) continue;
    const line = replaceText(doc, file.text);
    doc.hash = file.hash; doc.saved = file.text;
    first ??= { path: doc.path, line };
  }
  publish();
  return first;
}
/** Puts `text` in place of the document's, touching only what differs. Returns the first changed line. */
function replaceText(doc: Doc, text: string) {
  const separator = doc.state!.lineBreak;
  const next = separator === "\n" ? text : text.split(separator).join("\n");
  const changes = presentableDiff(doc.state!.doc.toString(), next);
  dispatch(doc, { annotations: fromDisk.of(true), changes: changes.map(({ fromA, toA, fromB, toB }) => ({ from: fromA, to: toA, insert: doc.state!.toText(next.slice(fromB, toB).split("\n").join(separator)) })),
    effects: setTouched.of(changes.map(({ fromB, toB }) => ({ from: fromB, to: toB }))) });
  return changes.length ? doc.state!.doc.lineAt(Math.min(changes[0].fromB, doc.state!.doc.length)).number : 1;
}

// ---- saving
function typed(doc: Doc) {
  if (doc.status === "conflict") return;
  doc.status = "dirty";
  clearTimeout(doc.timer);
  doc.timer = setTimeout(() => void save(doc), 600);
  publish();
}
async function save(doc: Doc): Promise<void> {
  clearTimeout(doc.timer);
  if (doc.saving) {
    await doc.saving;
    if (!pageSystem.command || doc.status === "dirty") return save(doc);
    return;
  }
  if (!doc.state || doc.status === "saved" || doc.status === "conflict") return;
  const text = textOf(doc);
  if (text === doc.saved) { doc.status = "saved"; publish(); return; }
  doc.status = "saving"; publish();
  doc.saving = (async () => {
    try {
      const response = await fetch(`/api/sessions/${doc.session}/code`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: doc.path, text, hash: doc.hash, ...(pageSystem.command && { cwd: doc.cwd }) }) });
      const body = await response.json() as { hash: string; error?: string; file?: CodeFile };
      if (response.status === 409 && body.file?.kind === "text") {
        doc.theirs = body.file; doc.status = "conflict";
        dispatch(doc, { effects: doc.clash.reconfigure(unifiedMergeView({ original: body.file.text, mergeControls: false })) });
        return;
      }
      if (!response.ok) throw new Error(body.error ?? say("保存失败"));
      doc.hash = body.hash; doc.saved = text; doc.message = undefined;
      doc.status = textOf(doc) === text ? "saved" : "dirty";
      if (doc.status === "dirty") doc.timer = setTimeout(() => void save(doc), 600);
    } catch (error) { doc.status = "error"; doc.message = error instanceof Error ? error.message : String(error); }
  })();
  await doc.saving;
  doc.saving = undefined;
  publish();
}
/** The text as it is now, saved or not. */
export const textNow = (doc: Doc) => doc.state?.sliceDoc() ?? "";
export const retrySave = (doc: Doc) => void save(doc);
/** The file changed elsewhere while there was unsaved typing. Taking the other version keeps the typing one ⌘Z away. */
export function resolveClash(doc: Doc, mine: boolean) {
  const theirs = doc.theirs!;
  dispatch(doc, { effects: doc.clash.reconfigure([]) });
  doc.hash = theirs.hash; doc.saved = theirs.text; doc.theirs = undefined;
  if (mine) { doc.status = "dirty"; void save(doc); }
  else { replaceText(doc, theirs.text); doc.status = "saved"; }
  publish();
}
codeColumn.view = (session, files, active) => {
  const view = active ? docOf(session, active)?.view : undefined, run = runOf(session);
  const lines = view && (() => {
    const { doc, selection } = view.state, box = view.scrollDOM, line = (height: number) => doc.lineAt(view.lineBlockAtHeight(height).from).number;
    const { main } = selection;
    return { from: line(box.scrollTop), to: line(box.scrollTop + box.clientHeight), ...(!main.empty && { selection: { from: doc.lineAt(main.from).number, to: doc.lineAt(main.to).number } }) };
  })();
  return { files, active, ...lines, ...(run && { run: { command: run.command, state: run.state, exit: run.exit, out: run.out.slice(-1500) } }) };
};
async function flushDocs(files: Doc[]) {
  await Promise.all(files.filter(doc => doc.status !== "error").map(save));
  const pending = files.find(doc => doc.status !== "saved");
  if (pending) throw new Error(say("请先处理代码栏中未保存的文件：{path}", { path: pending.path }));
}
const saveAll = async () => { await Promise.all([...docs.values()].map(save)); };
codeColumn.flush = async (session, cwd) => {
  if (!pageSystem.command) return saveAll();
  if (session && changingFolder(session)) throw new Error(say("工作目录正在更换，请稍后再试"));
  // A side conversation uses its parent's editor. Other conversations in the same project share its files.
  const all = [...docs.values()];
  await flushDocs(!session && cwd === undefined ? all : all.filter(doc => doc.session === session || (cwd && doc.cwd === cwd)));
};
if (pageSystem.command) {
  window.addEventListener("beforeunload", event => {
    if ([...docs.values()].some(doc => doc.status !== "saved")) event.preventDefault();
  });
  beforeQuit(async signal => {
    try { await codeColumn.flush(); }
    catch (error) {
      const pending = [...docs.values()].find(doc => doc.status !== "saved");
      if (pending && !signal.aborted) window.dispatchEvent(new CustomEvent("rymoux:unsaved", {
        detail: { session: pending.session, path: pending.path, message: error instanceof Error ? error.message : String(error) },
      }));
      throw error;
    }
  });
}
window.addEventListener("pagehide", () => void saveAll());

function updateLock(session: string) {
  for (const doc of ofSession(session)) dispatch(doc, { effects: doc.lock.reconfigure(EditorState.readOnly.of(readOnly(session))) });
}
codeColumn.beforeChange = async ids => {
  for (const id of ids) updateLock(id);
  await flushDocs(ids.flatMap(ofSession));
};
codeColumn.afterChange = (ids, changed) => {
  for (const id of ids) {
    if (!changed) { updateLock(id); continue; }
    for (const doc of ofSession(id)) {
      clearTimeout(doc.timer);
      docs.delete(key(id, doc.path));
    }
    locked.delete(id);
    clearRun(id);
  }
  publish();
};

/** While an agent changes files the column can only be read. */
export function lockDocs(session: string, on: boolean) {
  if (locked.has(session) === on) return;
  if (on) locked.add(session); else locked.delete(session);
  updateLock(session);
}
export function showLine(view: EditorView, line: number) {
  const at = (view.state.doc as Text).line(Math.max(1, Math.min(line, view.state.doc.lines)));
  view.dispatch({ selection: { anchor: at.from }, effects: EditorView.scrollIntoView(at.from, { y: "center" }) });
}
