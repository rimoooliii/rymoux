import { memo, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { Message } from "../server/types.js";
import { plainLayers } from "./layers.js";
import { inkMarkdown } from "./ink.js";
import { Icon } from "./Icon.js";
import { say } from "../i18n/index.js";
import { useLanguage } from "./language.js";

// Survives eviction from the four mounted panes. No message text goes into this map.
// An absent entry means this conversation is following the latest reply.
const positions = new Map<string, { id: string; offset: number }>();

function excerpt(message: Message) {
  return inkMarkdown(plainLayers(message.content), "plain").trim().slice(0, 240) ||
    message.attachments?.map(file => file.name).join(say("、")) || say("附件");
}

export const ReadingRail = memo(function ReadingRail({ begin, sessionId, messages, flow, pinned, picking }: {
  begin: number; sessionId: string; messages: Message[]; flow: RefObject<HTMLDivElement | null>; pinned?: string[]; picking: boolean;
}) {
  useLanguage();
  // Background task reports are not the user's turns: the rail skips them.
  const turns = useMemo(() => messages.flatMap((message, index) => message.role === "user" && message.origin !== "delegation" ? [index] : []), [messages]);
  const [active, setActive] = useState(0);
  const [preview, setPreview] = useState<{ index: number; y: number }>();
  const list = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const box = flow.current!;
    const thread = box.querySelector<HTMLElement>(".thread")!;
    const items = thread.children;
    let bottom = 0;
    const restore = () => {
      const saved = positions.get(sessionId);
      const index = saved && messages.findIndex(message => message.id === saved.id);
      if (saved && index !== undefined && index >= 0) {
        box.scrollTop += items[index].getBoundingClientRect().top - box.getBoundingClientRect().top - saved.offset;
      } else {
        positions.delete(sessionId);
        box.scrollTop = box.scrollHeight;
        bottom = box.scrollTop;
      }
    };
    function remember() {
      if (!box.clientHeight) return;
      // WebKit may deliver the scroll event from restore after fonts have increased the height.
      if ((!positions.has(sessionId) && box.scrollTop >= bottom) || box.scrollHeight - box.clientHeight - box.scrollTop <= 2) {
        bottom = box.scrollTop;
        positions.delete(sessionId);
        setActive(turns.length - 1);
        return;
      }
      const top = box.getBoundingClientRect().top;
      // Search the message boxes without measuring every off-screen formula in a long thread.
      let lo = 0, hi = messages.length;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (items[mid].getBoundingClientRect().top <= top + 14) lo = mid;
        else hi = mid;
      }
      positions.set(sessionId, { id: messages[lo].id, offset: items[lo].getBoundingClientRect().top - top });
      setActive(turns.findLastIndex(index => index <= lo));
    }
    restore();
    remember();
    // After the width changes, put the reading position back once the resizing pauses, not on every frame of it:
    // each restore measures the thread and forces a layout of the whole conversation.
    let width = box.clientWidth;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      if (!box.clientWidth) return;
      if (!positions.has(sessionId)) restore();
      else if (width !== box.clientWidth) { clearTimeout(settle); settle = setTimeout(restore, 120); }
      width = box.clientWidth;
    });
    observer.observe(box);
    observer.observe(thread);
    box.addEventListener("scroll", remember);
    return () => { box.removeEventListener("scroll", remember); observer.disconnect(); clearTimeout(settle); };
  }, [sessionId, messages, turns, flow, begin]);

  useLayoutEffect(() => {
    const rail = list.current, mark = rail?.children[active] as HTMLElement | undefined;
    if (!rail || !mark) return;
    const reveal = () => {
      if (rail.matches(":hover")) return;
      if (mark.offsetTop < rail.scrollTop || mark.offsetTop + mark.offsetHeight > rail.scrollTop + rail.clientHeight) {
        rail.scrollTop = mark.offsetTop - rail.clientHeight / 2;
      }
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(rail);
    return () => observer.disconnect();
  }, [active, picking, turns]);

  if (picking || turns.length < 2) return null;
  function show(index: number, button: HTMLElement) {
    const rect = button.getBoundingClientRect();
    setPreview({ index, y: rect.top + rect.height / 2 - list.current!.parentElement!.getBoundingClientRect().top });
  }
  function jump(index: number) {
    const box = flow.current!;
    const message = box.querySelector(".thread")!.children[index];
    box.scrollTop += message.getBoundingClientRect().top - box.getBoundingClientRect().top - 12;
    setPreview(undefined);
  }
  const question = preview && messages[preview.index], reply = preview && messages[preview.index + 1];
  return <nav className="reading-rail" aria-label={say("对话定位")}>
    <div ref={list} className="turn-marks" style={{ height: turns.length * 10 }} onMouseLeave={() => setPreview(undefined)} onScroll={() => setPreview(undefined)}>
      {turns.map((index, n) => <button key={messages[index].id} type="button" aria-current={active === n ? "location" : undefined}
        aria-label={say("跳到第 {value} 轮 {value2}", { value: n + 1, value2: messages[index].content.slice(0, 36) })}
        onMouseEnter={event => show(index, event.currentTarget)}
        onFocus={event => { if (event.currentTarget.matches(":focus-visible")) show(index, event.currentTarget); }}
        onBlur={() => setPreview(undefined)} onKeyDown={event => { if (event.key === "Escape") setPreview(undefined); }}
        onClick={() => jump(index)} />)}
    </div>
    {preview && question && <div className="turn-preview" role="tooltip" style={{ top: `clamp(58px, ${preview.y}px, 100% - 58px)` }}>
      <strong>{excerpt(question)}</strong>
      {pinned?.some(id => id === question.id || id === reply?.id) && <Icon name="pin" size={14} />}
      {reply?.role === "assistant" && <span>{excerpt(reply)}</span>}
    </div>}
  </nav>;
});
