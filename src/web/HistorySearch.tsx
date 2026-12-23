// The sidebar while something is typed in the search field: collected cards, then messages grouped by conversation.
import katex from "katex";
import { useEffect, useState } from "react";
import type { CardHit, Piece, SearchGroup, SearchHit, SearchResult } from "../server/search.js";
import { api } from "./api.js";
import { Icon } from "./Icon.js";
import { inLanguage, say } from "../i18n/index.js";

/** A short formula is typeset; a long one, or one KaTeX cannot read alone, is only named. Its source is never shown. */
function Formula({ tex }: { tex: string }) {
  let html: string | undefined;
  if (tex.length <= 60 && !/\\begin|\\\\/.test(tex)) {
    try { html = katex.renderToString(tex, { output: "html", strict: "ignore", trust: false, throwOnError: true }); } catch { /* named below */ }
  }
  return html ? <span role="img" aria-label={say("公式")} dangerouslySetInnerHTML={{ __html: html }} /> : <>{say("〔公式〕")}</>;
}
export const Pieces = ({ pieces }: { pieces: Piece[] }) => <>{pieces.map(({ text, tex, hit }, index) => {
  const shown = tex !== undefined ? <Formula tex={tex} /> : text;
  return hit ? <mark key={index}>{shown}</mark> : <span key={index}>{shown}</span>;
})}</>;

const few = 3;
function Group({ group, query, jump }: { group: SearchGroup; query: string; jump: (id: string, messageId?: string, query?: string) => void }) {
  const [all, setAll] = useState<SearchHit[]>();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  async function expand() {
    setOpen(!open);
    if (open || all) return;
    try { setAll((await api<SearchResult>("/search?q=" + encodeURIComponent(query) + "&session=" + group.sessionId)).groups[0]?.hits ?? []); }
    catch (reason) { setOpen(false); setError(reason instanceof Error ? reason.message : String(reason)); }
  }
  return <section className="result-group">
    <button type="button" className="nav-row result-head" onClick={() => jump(group.sessionId)}>
      {group.parentId && <span className="nav-icon" title={say("侧栏会话")}><Icon name="side" size={14} /></span>}
      <span className="nav-label"><Pieces pieces={group.title} /></span>
      <small>{group.total || say("标题")}</small>
    </button>
    {(open && all || group.hits).map((hit) => <button type="button" key={hit.messageId} className="nav-row result-row" onClick={() => jump(group.sessionId, hit.messageId, query)}>
      <small><b>{hit.role === "user" ? say("我") : say("助手")} · {hit.seq}</b><Pieces pieces={hit.excerpt} /></small>
    </button>)}
    {group.total > few && <button type="button" className="nav-row result-more" aria-expanded={open} onClick={() => void expand()}>
      <Icon name={open ? "chevronUp" : "chevron"} size={13} />{open ? say("收起") : say("另外 {value} 条", { value: group.total - few })}</button>}
    {error && <small role="alert">{inLanguage(error)}</small>}
  </section>;
}

export function HistorySearch({ query, jump, openCard, sessions, sideHistory }: {
  sessions: readonly unknown[]; sideHistory: object; openCard: (id: string) => void;
  query: string; jump: (id: string, messageId?: string, query?: string) => void;
}) {
  const [groups, setGroups] = useState<SearchGroup[]>([]);
  const [cards, setCards] = useState<CardHit[]>([]);
  const [allCards, setAllCards] = useState(false);
  const [offset, setOffset] = useState(0);
  const [found, setFound] = useState<{ sessions: number; messages: number }>();
  const [error, setError] = useState("");
  useEffect(() => { setOffset(0); setGroups([]); setCards([]); setFound(undefined); setError(""); }, [sessions, sideHistory]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void api<SearchResult>("/search?q=" + encodeURIComponent(query) + "&offset=" + offset, "GET", undefined, controller.signal).then((result) => {
        if (controller.signal.aborted) return;
        setGroups((previous) => offset ? [...previous, ...result.groups] : result.groups);
        if (!offset) setCards(result.cards);
        setFound(result);
      }).catch((e) => { if (!controller.signal.aborted) setError(e.message); });
    }, 120);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [query, offset, sessions, sideHistory]);
  return <nav className="session-list" aria-label={say("搜索结果")}>
    {cards.length > 0 && <>
      <div className="nav-heading">{say("收藏 · {count} 张卡片", { count: cards.length })}</div>
      {(allCards ? cards : cards.slice(0, few)).map((card) => <button type="button" key={card.id} className="nav-row result-row result-card" onClick={() => openCard(card.id)}>
        <span className="nav-label"><Icon name="book" size={13} /><Pieces pieces={card.title} /></span>
        <small><b>{say("卡片 · {value}", { value: card.verified ? say("已核对") : say("未核对") })}</b><Pieces pieces={card.excerpt} /></small>
      </button>)}
      {cards.length > few && <button type="button" className="nav-row result-more" aria-expanded={allCards} onClick={() => setAllCards(!allCards)}>
        <Icon name={allCards ? "chevronUp" : "chevron"} size={13} />{allCards ? say("收起") : say("另外 {count} 张", { count: cards.length - few })}</button>}
    </>}
    <div className="nav-heading">{error || (!found ? say("正在搜索…") : found.sessions ? say("{sessions} 个会话 · {messages} 条消息", { sessions: found.sessions, messages: found.messages }) : cards.length ? say("没有匹配的消息") : say("没有匹配的内容"))}</div>
    {groups.map((group) => <Group key={group.sessionId} group={group} query={query} jump={jump} />)}
    {groups.length < (found?.sessions ?? 0) && <button type="button" className="nav-row result-more" disabled={offset === groups.length} onClick={() => setOffset(groups.length)}>{say("显示更多会话")}</button>}
  </nav>;
}
