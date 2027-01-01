// Specs (规范): reusable instructions, picked in the composer for this message, this conversation or the whole project,
// shown folded on a message sent with them, and kept in a small library that agents save into when asked.
import { Fragment, useEffect, useRef, useState, type DragEvent } from "react";
import { inOrder, lightPolish } from "../server/polishes.js";
import type { Spec } from "../server/specs.js";
import { api } from "./api.js";
import { useFocusInside } from "./keyboard.js";
import { Icon } from "./Icon.js";
import { RenderMarkdown } from "./Message.js";
import { choosePolish, usePolish, useSpecs } from "./specStore.js";
import { askConfirm, Dropdown, MenuLabel, MenuSeparator, MenuItem } from "./ui.js";
import { builtIn, fromBuiltIn, inLanguage, type Label, locale, say } from "../i18n/index.js";

export type SpecScope = "none" | "message" | "session" | "project";
const scopeNames: Record<SpecScope, Label> = { none: "不使用", message: "这条消息", session: "本会话", project: "本项目" };

/** The composer's menu: one line per spec with where it is used; a click unfolds the choice. Project use needs a folder.
 * `polish`: what is said here can be dictated, so how that is worded is chosen here too. */
export function SpecMenu({ specs: library, scopeOf, choose, project, polish, disabled }: {
  specs: Spec[]; scopeOf: (id: string) => SpecScope; choose: (id: string, scope: SpecScope) => void; project: boolean; polish: boolean; disabled: boolean;
}) {
  const specs = library.filter(({ kind }) => !kind), polishes = polish ? inOrder(library) : [];
  const used = specs.filter(({ id }) => scopeOf(id) !== "none");
  return <Dropdown label={say("规范")} title={used.length ? say("在用的规范：{value}", { value: used.map((spec) => say("{name}（{scope}）", { name: spec.name, scope: say(scopeNames[scopeOf(spec.id)]) })).join(say("、")) }) : say("规范：这条消息、本会话或本项目使用")}
    className={"pill spec-pill" + (used.length ? " on" : "")} panelClass="spec-menu" placement="up-start" disabled={disabled}
    trigger={<><Icon name="spec" size={15} /><span>{used.length ? say("规范 · {count}", { count: used.length }) : say("规范")}</span><Icon name="chevron" size={13} /></>}>
    {() => <SpecChoices specs={specs} polishes={polishes} scopeOf={scopeOf} choose={choose} project={project} />}
  </Dropdown>;
}
function SpecChoices({ specs, polishes, scopeOf, choose, project }: Omit<Parameters<typeof SpecMenu>[0], "disabled" | "polish"> & { polishes: Spec[] }) {
  const chosen = usePolish()?.id ?? "";
  const [open, setOpen] = useState(specs.length === 1 ? specs[0].id : "");
  // Those in use first, as they were when the menu opened: a choice does not move its row.
  const [order] = useState(() => [...specs].sort((a, b) => Number(scopeOf(b.id) !== "none") - Number(scopeOf(a.id) !== "none") || b.updatedAt.localeCompare(a.updatedAt)));
  const scopes: SpecScope[] = ["none", "message", "session", ...project ? ["project" as const] : []];
  return <>
    <MenuLabel>{say("规范")}</MenuLabel>
    {!specs.length && <p className="menu-hint">{say("还没有规范。让 Agent 整理一份存进来，或在规范库里新建、拖入 .md 文件。")}</p>}
    {order.map((spec) => {
      const scope = scopeOf(spec.id), unfolded = open === spec.id;
      return <div key={spec.id} className={"spec-row" + (unfolded ? " open" : "") + (scope !== "none" ? " on" : "")}>
        <button type="button" className="spec-row-head" aria-expanded={unfolded} onClick={() => setOpen(unfolded ? "" : spec.id)}>
          <span className="spec-row-name">{spec.name}</span>
          {scope !== "none" && <span className="spec-scope">{say(scopeNames[scope])}</span>}
          <Icon name="chevron" size={13} />
        </button>
        {unfolded && <div className="spec-row-body">
          <p>{excerpt(spec.text)}</p>
          <div className="segmented" role="radiogroup" aria-label={say("「{name}」的使用范围", { name: spec.name })}>
            {scopes.map((id) => <button key={id} type="button" role="radio" aria-checked={scope === id} onClick={() => choose(spec.id, id)}>{say(scopeNames[id])}</button>)}
          </div>
        </div>}
      </div>;
    })}
    {polishes.length > 0 && <>
      <MenuSeparator />
      <MenuLabel>{say("语音润色")}</MenuLabel>
      {polishes.map(({ id, name, text }) => <MenuItem key={id} keep checked={chosen === id} label={builtIn(name)} description={excerpt(builtIn(text))} onSelect={() => choosePolish(id)} />)}
    </>}
    <MenuSeparator />
    <MenuItem icon="spec" label={say("管理规范…")} onSelect={() => window.dispatchEvent(new Event("rymoux:spec-library"))} />
  </>;
}

/** On a sent message: the specs it was sent with, folded to their names; unfolded, their text. */
export function SpecNote({ ids, at }: { ids: string[]; at: string }) {
  const specs = useSpecs();
  const known = ids.map((id) => specs.find((spec) => spec.id === id));
  const names = known.map((spec) => spec?.name ?? say("已删除的规范")).join(say("、"));
  return <details className="spec-note">
    <summary title={say("这条消息按这些规范处理")}><Icon name="spec" size={13} /><span>{names}</span><Icon name="chevron" size={12} /></summary>
    <div className="spec-note-body">{known.map((spec, index) => spec && <section key={index}>
      {known.length > 1 && <h4>{spec.name}</h4>}
      {spec.updatedAt > at && <small>{say("规范在这条消息之后改过，下面是现在的内容。")}</small>}
      <div className="markdown"><RenderMarkdown text={spec.text} codeControls={false} /></div>
    </section>)}
      {known.every((spec) => !spec) && <small>{say("规范已从规范库删除。")}</small>}</div>
  </details>;
}

/** A Markdown file as a spec: named by its front matter, else its title, else its file name. */
export function specFromFile(file: string, source: string) {
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  const named = front && /^(?:name|title):[ \t]*["']?(.+?)["']?[ \t]*$/m.exec(front[1])?.[1];
  const body = named ? text.slice(front[0].length).trim() : text;
  return { name: (named || /^#[ \t]+(.+?)[ \t]*#*(?:\n|$)/.exec(body)?.[1] || file.replace(/\.[^.]+$/, "")).slice(0, 60).trim(), text: body };
}
const isText = (name: string) => /\.(?:md|markdown|mdx|txt)$/i.test(name);
const day = (iso: string) => {
  if (!iso) return say("自带");
  const date = new Date(iso), today = new Date();
  return date.toDateString() === today.toDateString() ? say("今天 {value}", { value: date.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" }) })
    : date.toLocaleDateString(locale(), { ...(date.getFullYear() !== today.getFullYear() && { year: "numeric" }), month: "long", day: "numeric" });
};
const facts = (spec: Spec) => [say("{count} 字", { count: builtIn(spec.text).length.toLocaleString(locale()) }), day(spec.updatedAt), spec.by === "agent" && say("由 Agent 保存")].filter(Boolean).join(" · ");
/** What a spec says first, without its title and Markdown signs. */
const excerpt = (text: string) => text.split("\n").filter((line) => line.trim() && !/^\s*(?:#|---|```)/.test(line)).slice(0, 3)
  .map((line) => line.replace(/^\s*(?:[-+*]|\d+[.)])\s+/, "").replace(/[*_`>]/g, "").trim()).join(" ").slice(0, 90);
const message = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

interface Draft { id?: string; kind?: "polish"; name: string; text: string }
const groups: [Spec["kind"], Label][] = [[undefined, "给 Agent 的规范"], ["polish", "语音润色"]];
/** The library: every spec on the left, the chosen one on the right to read or edit. Markdown files dropped anywhere on
 *  it are taken in. Opened from the sidebar or the composer's menu. */
export function SpecLibrary({ close }: { close: () => void }) {
  const specs = [...useSpecs()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const [selected, setSelected] = useState<string>();
  const [draft, setDraft] = useState<Draft>();
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const current = specs.find(({ id }) => id === selected) ?? specs.find(({ kind }) => !kind);
  const kind = draft ? draft.kind : current?.kind;
  const edited = draft?.id ? specs.find(({ id }) => id === draft.id) : undefined;
  const dirty = Boolean(draft && (draft.name !== builtIn(edited?.name ?? "") || draft.text !== builtIn(edited?.text ?? "")));
  const words = query.trim().toLowerCase();
  const shown = words ? specs.filter(({ name, text }) => (name + "\n" + text).toLowerCase().includes(words)) : specs;

  const save = (spec: Draft) => api<Spec>(spec.id ? "/specs/" + spec.id : "/specs", spec.id ? "PUT" : "POST", { kind: spec.kind, name: fromBuiltIn(spec.name), text: fromBuiltIn(spec.text) });
  async function run(work: () => Promise<void>) {
    setBusy(true); setError(""); setNotice("");
    try { await work(); } catch (reason) { setError(message(reason)); }
    finally { setBusy(false); window.dispatchEvent(new Event("rymoux:specs")); }
  }
  /** Leaving an edit asks first when something would be lost. */
  async function leave(next: () => void) {
    if (dirty && !await askConfirm({ title: say("放弃未保存的编辑？"), message: draft?.name || say("新规范"), confirm: say("放弃编辑"), danger: true })) return;
    setDraft(undefined); setError(""); setNotice(""); next();
  }
  const store = () => draft && void run(async () => {
    const spec = await save(draft);
    setSelected(spec.id); setDraft(undefined); setNotice(say("已保存"));
  });
  const remove = async (spec: Spec) => {
    if (!await askConfirm({ title: say("删除规范「{name}」？", { name: builtIn(spec.name) }), message: spec.kind ? say("正在用它的话，语音输入改回轻度整理。") : say("用到它的项目和会话之后不再带上它。"), confirm: say("删除"), danger: true })) return;
    await run(async () => { await api("/specs/" + spec.id, "DELETE"); setSelected(undefined); });
  };
  const restore = (spec: Spec) => run(async () => { await save({ id: spec.id, name: spec.name, text: spec.previous!.text }); setNotice(say("已恢复上一版；再点一次可以换回来")); });
  const take = (files: File[]) => leave(() => void run(async () => {
    const problems = files.filter(({ name }) => !isText(name)).map(({ name }) => say("{name}：只能导入 .md、.markdown、.txt", { name }));
    const known = new Map(specs.filter(({ kind }) => !kind).map((spec) => [spec.name, spec.id]));
    let count = 0;
    for (const file of files.filter(({ name }) => isText(name))) {
      const spec = specFromFile(file.name, await file.text());
      const id = known.get(spec.name);
      if (id && !await askConfirm({ title: say("已有规范「{name}」，用这个文件更新它？", { name: spec.name }), message: say("{name} · 现在的内容会留作上一版，可以恢复。", { name: file.name }), confirm: say("更新") })) continue;
      try { const saved = await save({ id, ...spec }); known.set(saved.name, saved.id); setSelected(saved.id); count++; }
      catch (reason) { problems.push(file.name + "：" + message(reason)); }
    }
    if (count) setNotice(say("已导入 {count} 条", { count }));
    if (problems.length) setError(problems.join("；"));
  }));
  const holdsFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

  // On the window: saving or deleting takes the focused button away, and the key would not reach this panel.
  const escape = useRef(() => {});
  escape.current = () => void leave(close);
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === "Escape" && !document.querySelector(".dialog-backdrop")) escape.current(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const box = useRef<HTMLElement>(null);
  useFocusInside(true, box, true);
  return <div className="modal" onMouseDown={(event) => { if (event.target === event.currentTarget) void leave(close); }}
    onDragOver={(event) => { if (holdsFiles(event)) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; setDragging(true); } }}
    onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
    onDrop={(event) => { event.preventDefault(); setDragging(false); if (event.dataTransfer.files.length) void take(Array.from(event.dataTransfer.files)); }}>
    <section ref={box} className="spec-library" role="dialog" aria-modal="true" aria-label={say("规范库")}>
      <aside className="spec-list">
        <header><h2>{say("规范库")}</h2><span className="spec-count">{specs.length}</span>
          <button type="button" className="icon-button" title={say("导入 .md 文件")} aria-label={say("导入 .md 文件")} onClick={() => picker.current?.click()}><Icon name="upload" /></button>
          <button type="button" className="icon-button" title={say("新建规范")} aria-label={say("新建规范")} onClick={() => void leave(() => setDraft({ name: "", text: "" }))}><Icon name="plus" /></button></header>
        <input ref={picker} type="file" hidden multiple accept=".md,.markdown,.mdx,.txt" aria-label={say("选择规范文件")}
          onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; if (files.length) void take(files); }} />
        {specs.length > 5 && <label className="spec-search"><Icon name="search" size={14} /><input type="search" aria-label={say("搜索规范")} placeholder={say("搜索名称和内容")} value={query} onChange={(event) => setQuery(event.target.value)} /></label>}
        <ul>
          {draft && !draft.id && <li><button type="button" aria-current="true"><strong>{draft.name || say("新规范")}</strong><small>{say("还没有保存")}</small></button></li>}
          {groups.map(([kind, title]) => shown.some((spec) => spec.kind === kind) && <Fragment key={title}>
          <li className="spec-group">{say(title)}</li>
          {(kind ? inOrder(shown) : shown.filter((spec) => !spec.kind)).map((spec) => <li key={spec.id}><button type="button" aria-current={draft ? draft.id === spec.id : current?.id === spec.id}
            onClick={() => { if (draft?.id !== spec.id) void leave(() => setSelected(spec.id)); }}>
            <strong>{builtIn(spec.name)}</strong><span>{excerpt(builtIn(spec.text))}</span><small>{facts(spec)}</small></button></li>)}</Fragment>)}
          {Boolean(words) && !shown.length && <li className="spec-none">{say("没有匹配的规范")}</li>}
        </ul>
        <p className="spec-hint">{say("拖入 .md 文件即可导入")}</p>
      </aside>
      <div className="spec-detail">
        <button type="button" className="icon-button spec-close" aria-label={say("关闭规范库")} onClick={() => void leave(close)}><Icon name="close" /></button>
        {draft ? <>
          <header><input className="spec-name" aria-label={say("规范名称")} value={draft.name} maxLength={60} placeholder={say("规范名称")} autoFocus={!draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            <small>{say("{count} 字 · 支持 Markdown", { count: draft.text.trim().length.toLocaleString(locale()) })}</small>
            {!draft.id && <div className="segmented" role="radiogroup" aria-label={say("用途")}>
              {groups.map(([kind, title]) => <button key={title} type="button" role="radio" aria-checked={draft.kind === kind} onClick={() => setDraft({ ...draft, kind })}>{say(title)}</button>)}
            </div>}</header>
          <textarea aria-label={say("规范内容")} value={draft.text} spellCheck={false} placeholder={kind ? say("写下说完话以后怎么改写，例如：\n\n- 口语换成专业名词\n- 每条需求单独一行") : say("写下要反复遵守的要求，例如：\n\n- 先讲现象，再给术语\n- 一句话只说一件事")} onChange={(event) => setDraft({ ...draft, text: event.target.value })} />
        </> : current ? <>
          <header><h3>{builtIn(current.name)}</h3><small>{facts(current)}</small></header>
          <div className="spec-body markdown"><RenderMarkdown text={builtIn(current.text).replace(/^#[ \t]+(.+?)[ \t]*\n/, (line, title: string) => title === current.name ? "" : line)} /></div>
        </> : <button type="button" className="spec-empty" onClick={() => picker.current?.click()}>
          <Icon name="spec" size={28} /><strong>{say("还没有规范")}</strong>
          <span>{say("把 .md 文件拖到这里，或点击选择文件。")}<br />{say("也可以在会话里让 Agent“整理成规范，存进规范库”。")}</span></button>}
        {(draft || current) && <footer>
          <span role={error ? "alert" : "status"} className={error ? "error" : ""}>{inLanguage(error) || notice || (!draft && current?.id === lightPolish.id ? say("默认的润色，可以修改，不能删除") : kind ? say("在 Codex 会话输入框旁的“规范”里勾选，说完话就按它改写") : draft ? "" : say("在输入框旁的“规范”里选择用于这条消息、本会话或本项目"))}</span>
          {draft ? <>
            <button type="button" disabled={busy} onClick={() => void leave(() => {})}>{say("取消")}</button>
            <button type="button" className="primary" disabled={busy || !draft.name.trim() || !draft.text.trim() || !dirty} onClick={store}>{draft.id ? say("保存") : say("存入规范库")}</button>
          </> : current && <>
            {current.id !== lightPolish.id && <button type="button" className="quiet" disabled={busy} onClick={() => void remove(current)}>{say("删除")}</button>}
            {current.previous && <button type="button" disabled={busy} title={say("{day} 的版本", { day: day(current.previous.updatedAt) })} onClick={() => void restore(current)}>{say("恢复上一版")}</button>}
            <button type="button" className="primary" disabled={busy} onClick={() => { setNotice(""); setError(""); setDraft({ id: current.id, kind: current.kind, name: builtIn(current.name), text: builtIn(current.text) }); }}>{say("编辑")}</button>
          </>}
        </footer>}
      </div>
      {dragging && <div className="spec-drop"><Icon name="upload" size={26} /><strong>{say("松开导入为规范")}</strong><span>{say("支持一次拖入多个 .md 文件")}</span></div>}
    </section>
  </div>;
}
