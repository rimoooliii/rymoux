import { useEffect, useState } from "react";
import type { Card, CardInput } from "../server/knowledge.js";
import { matchesAll, searchTerms } from "../server/match.js";
import { api } from "./api.js";
import { ImageDialog } from "./Figure.js";
import { Icon } from "./Icon.js";
import { RenderMarkdown } from "./Message.js";
import { inLanguage, say } from "../i18n/index.js";

function CardPicture({ id, title }: { id: string; title: string }) {
  const [expanded, setExpanded] = useState(false);
  const src = "/api/knowledge/" + id + "/image";
  return <>
    <button type="button" className="card-zoom" aria-label={say("放大图片：{name}", { name: title })} onClick={() => setExpanded(true)}>
      <img className="card-picture" alt={title} src={src} />
    </button>
    {expanded && <ImageDialog src={src} label={title} close={() => setExpanded(false)} />}
  </>;
}

export function KnowledgePanel({ card, close, locate }: {
  card?: string; close: () => void; locate: (session: string, message: string) => void;
}) {
  const [cards, setCards] = useState<Card[]>([]);
  const [selected, setSelected] = useState(card ?? "");
  const [draft, setDraft] = useState<CardInput>();
  const [tags, setTags] = useState("");
  const [topic, setTopic] = useState("");
  const [tag, setTag] = useState("");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [skipped, setSkipped] = useState<string[]>([]);
  const terms = searchTerms(query);
  const matches = cards.filter(c => (!topic || topic === c.topic) && (!tag || c.tags.includes(tag)) &&
    (!query.trim() || matchesAll(terms, [c.title, c.topic, c.tags.join(" "), c.source, c.text].join("\n"))));
  const active = matches.find(c => c.id === selected) ?? matches[0];
  const related = cards.filter(c => active?.links.includes(c.id) || c.links.includes(active?.id ?? ""));
  const options = (items: string[]) => [...new Set(items)].sort().map(s => <option key={s}>{s}</option>);
  const report = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  async function load() {
    const result = await api<{cards: Card[]; skipped: string[]}>("/knowledge");
    setCards(result.cards); setSkipped(result.skipped);
  }
  useEffect(() => { void load().catch(report).finally(() => setBusy(false)); }, []);
  function show(id: string) {
    setTag(""); setTopic(""); setQuery(""); setSelected(id); setDraft(undefined);
  }
  async function save() {
    if (!draft || busy) return;
    setBusy(true); setError("");
    try {
      const { id } = await api<{id: string}>("/knowledge", "POST",
        { ...draft, tags: tags.split(/[\s,#，]+/).filter(Boolean) });
      show(id);
      await load();
    } catch (e) { report(e); } finally { setBusy(false); }
  }
  function cancel() {
    if (busy) return;
    if (draft) { setDraft(undefined); setError(""); } else close();
  }
  return <div className="modal" onKeyDown={e => { if (e.key === "Escape" && !(e.target as Element).closest("dialog")) { e.stopPropagation(); cancel(); } }}>
    <section className="settings-panel memory-panel session-memory" role="dialog" aria-modal="true" aria-label={say("收藏")}>
      <header><h2>{draft ? say("编辑卡片") : say("收藏")}</h2>
        <button className="icon-button" disabled={busy} aria-label={say("关闭收藏")} onClick={cancel}><Icon name="close" /></button>
      </header>
      {draft ? <>
        <div className="memory-grid">
          <label>{say("主题")}<input value={draft.topic} onChange={e => setDraft({ ...draft, topic: e.target.value })} /></label>
          <label>{say("卡片标题")}<input autoFocus value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
        </div>
        {draft.kind === "图片" && draft.id && <CardPicture id={draft.id} title={draft.title} />}
        <label>Markdown<textarea value={draft.text} onChange={e => setDraft({ ...draft, text: e.target.value, verified: false })} /></label>
        <label>{say("标签 · 空格分隔")}<input value={tags} onChange={e => setTags(e.target.value)} /></label>
        <label className="checkbox"><input type="checkbox" checked={draft.verified} onChange={e => setDraft({ ...draft, verified: e.target.checked })} />{say("我已核对内容")}</label>
        {cards.some(c => c.id !== draft.id) && <details className="advanced-settings">
          <summary>{say("关联卡片 · {count}", { count: draft.links.length })}</summary>
          <div className="role-list card-links">{cards.filter(c => c.id !== draft.id).map(c => <label className="checkbox" key={c.id}>
            <input type="checkbox" checked={draft.links.includes(c.id)} onChange={e => setDraft({ ...draft,
              links: e.target.checked ? [...draft.links, c.id] : draft.links.filter(id => id !== c.id) })} />{c.topic ? c.topic + " · " : ""}{c.title}</label>)}</div>
        </details>}
        <div className="actions"><button disabled={busy} onClick={cancel}>{say("取消")}</button>
          <button className="primary" disabled={busy} onClick={save}>{say("保存卡片")}</button></div>
      </> : <>
        <label>{say("搜索收藏")}<input type="search" autoFocus value={query} placeholder={say("标题、正文、来源或标签")} onChange={e => setQuery(e.target.value)} /></label>
        <div className="memory-grid">
          <div>
            <label>{say("主题")}<select value={topic} onChange={e => setTopic(e.target.value)}><option value="">{say("全部主题")}</option>{options(cards.map(c => c.topic).filter(Boolean))}</select></label>
            <label>{say("标签")}<select value={tag} onChange={e => setTag(e.target.value)}><option value="">{say("全部标签")}</option>{options(cards.flatMap(c => c.tags))}</select></label>
            <ul className="role-list">{matches.map(c => <li key={c.id}><button aria-pressed={active?.id === c.id} onClick={() => setSelected(c.id)}>
              <span>{c.title}</span>{c.verified && <Icon name="shield" />}</button></li>)}</ul>
          </div>
          {active ? <div key={active.id}>
            <h3>{active.title}</h3>
            <small>{[active.topic || say("未分主题"), active.verified ? say("已核对") : say("未核对"), active.tags.map(t => "#" + t).join(" ")].filter(Boolean).join(" · ")}</small>
            <div className="memory-body markdown">
              {active.kind === "图片" && <CardPicture id={active.id} title={active.title} />}
              <RenderMarkdown text={active.text} codeControls={false} />
            </div>
            <small>{say("出处 · {source}", { source: active.source })}</small>
            {related.length > 0 && <div className="memory-row"><small>{say("关联与反向链接")}</small>
              {related.map(c => <button className="nav-row" key={c.id} onClick={() => show(c.id)}><Icon name="quote" />{c.title}</button>)}</div>}
            <div className="actions">
              <button onClick={() => { setTags(active.tags.join(" ")); setDraft(active); }}>{say("编辑")}</button>
              <button className="primary" onClick={() => { close(); locate(active.sessionId, active.messageId); }}>{say("回到原对话")}</button>
            </div>
          </div> : <p>{busy ? say("载入中…") : cards.length ? say("没有匹配的卡片") : say("选中回答、点击公式或右键图片，选择「收藏」。")}</p>}
        </div>
        <div className="actions"><button onClick={() => void api("/knowledge/open","POST",{}).catch(report)}>{say("打开收藏文件夹")}</button></div>
      </>}
      {skipped.length > 0 && <small>{say("无法读取 · {value}", { value: skipped.join(say("、")) })}</small>}
      {error && <p role="alert" className="notice error">{inLanguage(error)}</p>}
    </section>
  </div>;
}
