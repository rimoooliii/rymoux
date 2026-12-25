import { useState, useRef } from "react";
import { createPortal } from "react-dom";
import type { Message, SessionMeta } from "../server/types.js";
import { RenderMarkdown } from "./Message.js";
import { plainLayers } from "./layers.js";
import { useFocusInside } from "./keyboard.js";
import { Icon } from "./Icon.js";
import { locale, say, titled } from "../i18n/index.js";

export function SessionMemory({ meta, messages, macros, pin, busy, close }: {
  macros: Readonly<Record<string, string>>; meta: SessionMeta; messages: Message[]; pin: (id: string) => void; busy: boolean; close: () => void;
}) {
  const pinned = new Set(meta.pinnedMessageIds);
  const groups = [
    { label: say("固定要点"), items: messages.filter(m => pinned.has(m.id)) },
    { label: say("对话历史"), items: messages },
    { label: say("附件"), items: messages.filter(m => m.attachments?.length) },
    { label: say("交接记录"), items: messages.filter(m => m.sentContext) },
  ];
  const [index, setIndex] = useState(pinned.size ? 0 : 1);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const body = (m: Message) => index === 3 ? m.sentContext! : index === 2
    ? m.attachments!.map(f => f.name + " · " + f.path).join("\n") : m.content;
  const items = groups[index].items.filter(m => body(m).toLowerCase().includes(query.trim().toLowerCase()));
  const current = items.find(m => m.id === selected) ?? items.at(-1);
  const label = (m: Message) => "#" + m.seq + " · " + (m.origin === "delegation" ? say("后台任务") : m.role === "user" ? say("用户") : m.model || m.runtimeId || say("助手"));
  const box = useRef<HTMLElement>(null);
  useFocusInside(true, box, true);
  return createPortal(<div className="modal" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}
    onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}>
    <section ref={box} className="settings-panel memory-panel session-memory" role="dialog" aria-modal="true" aria-label={say("会话记忆")}>
      <header><h2>{say("会话记忆 · {title}", { title: titled(meta.title) })}</h2><button className="icon-button" aria-label={say("关闭会话记忆")} onClick={close}><Icon name="close" /></button></header>
      <small>{say("仅显示 Rymoux 保存的记录。固定要点会随交接带上，历史消息按需发送。模型内部缓存不可见。")}</small>
      <div className="segmented" role="radiogroup" aria-label={say("记忆分类")}>{groups.map(({ label, items }, i) =>
        <button type="button" role="radio" aria-checked={index === i} key={label}
          onClick={() => { setIndex(i); setQuery(""); setSelected(""); }}>{label} {items.length}</button>)}</div>
      <label><input autoFocus type="search" aria-label={say("搜索会话记忆")} placeholder={say("搜索{label}", { label: groups[index].label })} value={query} onChange={e => setQuery(e.target.value)} /></label>
      {current ? <div className="memory-grid">
        <ul className="role-list">{items.slice().reverse().map(m =>
          <li key={m.id}><button aria-pressed={current.id === m.id} onClick={() => setSelected(m.id)}>
            <span><small>{pinned.has(m.id) && say("已固定 · ")}{label(m)}</small><br />{(index === 3 ? m.content : body(m)).slice(0, 38) || say("附件消息")}</span>
          </button></li>)}</ul>
        <div>
          <small>{label(current)} · {new Date(current.createdAt).toLocaleString(locale())}</small>
          {index < 2 ? <div key={current.id} className="markdown memory-body">
            <RenderMarkdown macros={macros} codeControls={false} text={plainLayers(current.content) || say("本条消息没有正文")} />
          </div> : <pre key={index + current.id}>{body(current)}</pre>}
          {index !== 3 && <div className="actions"><button disabled={busy} onClick={() => pin(current.id)}>
            {pinned.has(current.id) ? say("取消固定") : say("固定为要点")}</button></div>}
        </div>
      </div> : <p className="nav-empty">{query ? say("没有匹配的记录") : index === 0 ? say("在对话历史中选择消息，可将它固定为要点。") : say("暂无{label}", { label: groups[index].label })}</p>}
    </section>
  </div>, document.body);
}
