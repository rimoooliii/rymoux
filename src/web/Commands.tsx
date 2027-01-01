// ⌘/: everything the window can do, by name. Type a few letters or walk with the arrows, Enter does it; the mouse works
// too. Each line shows its shortcut, so that the ones used often are learned along the way.
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./Icon.js";
import { useFocusInside } from "./keyboard.js";
import type { Shortcut } from "./shortcuts.js";
import { type Label, say } from "../i18n/index.js";
import { english } from "../i18n/english.js";

export type Command = Exclude<Shortcut, "help"> | "new" | "settings" | "find" | "model" | "collection" | "specs" | "roles" | "blankTab" | "dictate";
const groups: [Label, [id: Command, does: Label, keys: string][]][] = [
  ["去哪里", [["sidebarColumn", "会话列表", "⌘1"], ["mainColumn", "主会话的输入框", "⌘2"], ["codeColumn", "代码栏", "⌘3"], ["sideColumn", "协作侧栏", "⌘4"], ["previous", "上一个会话", "⌥⌘↑"], ["next", "下一个会话", "⌥⌘↓"],
    ["search", "搜索全部对话", "⌘K"], ["collection", "收藏", ""], ["specs", "规范", ""], ["roles", "角色", ""], ["settings", "设置", "⌘,"]]],
  ["会话", [["new", "新会话", "⌘N"], ["input", "回到输入框；有权限请求时先到那里", "⌘L"], ["attach", "添加附件", "⌘U"], ["dictate", "语音输入，在 Codex 会话里：单按右边的 ⌥", "⌥"], ["model", "模型与推理强度", "⌘⇧I"], ["find", "在对话中查找", "⌘F"],
    ["messageUp", "上一条消息", "⌘↑"], ["messageDown", "下一条消息", "⌘↓"], ["nebula", "只看星云", "⌘⇧B"]]],
  ["收起和展开", [["sidebar", "会话列表", "⌘B"], ["code", "代码栏", "⌘J"], ["main", "代码栏旁边的主会话", "⌘⇧J"], ["side", "协作侧栏", "⌘."], ["sideChat", "新的侧栏对话", "⌘;"], ["sideHistory", "侧栏的历史会话", "⌘Y"], ["changes", "文件改动", "⌘⇧D"], ["terminal", "终端", "⌃`"]]],
  ["代码栏", [["files", "展开或收起文件列表", "⌘O"], ["blankTab", "新标签：新建或打开文件", ""], ["run", "运行或停止", "⌘R"], ["source", "渲染后与源文件", "⌘⇧V"], ["tabPrevious", "上一个标签", "⌥⌘←"], ["tabNext", "下一个标签", "⌥⌘→"], ["tabClose", "关闭当前标签（代码栏、侧栏）或面板", "⌘W"]]],
];
/** Found by its Chinese and its English name, whatever the interface speaks: no need to switch the input method. */
const names = (title: Label, does: Label) => [title, does, english[title], english[does]].join(" ").toLowerCase();
/** Keys that belong to a place rather than to the window. */
const others: [Label, string][] = [["列表和菜单里：移动", "↑ ↓"], ["折叠、展开", "← →"], ["右键菜单", "⌃↩"], ["停止回复、关闭、返回", "Esc"], ["翻页", "fn↑ fn↓"], ["PDF 和图片：放大、缩小、适合窗口", "+ − 0"], ["界面放大、缩小、还原", "⌘+ ⌘− ⌘0"]];
const Keys = ({ keys }: { keys: string }) => <span className="command-keys">{keys.split(" ").map((chord) => <span key={chord}>{(chord.match(/fn|Esc|[⌘⌥⌃⇧]|./gu) ?? []).map((key) => <kbd key={key}>{key}</kbd>)}</span>)}</span>;

export function Commands({ can, run, close }: { can: (command: Command) => boolean; run: (command: Command) => void; close: () => void }) {
  const box = useRef<HTMLElement>(null), list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const composed = useRef(-Infinity);
  useFocusInside(true, box, true);
  const words = query.trim().toLowerCase();
  const found = useMemo(() => groups.map(([title, rows]) => [title, rows.filter(([, does]) => names(title, does).includes(words))] as const).filter(([, rows]) => rows.length), [words]);
  const open = found.flatMap(([, rows]) => rows).filter(([id]) => can(id));
  const chosen = open[Math.min(at, open.length - 1)]?.[0];
  useEffect(() => { list.current?.querySelector(".chosen")?.scrollIntoView({ block: "nearest" }); }, [chosen]);
  // The panel gives the focus back first: the command then works on the place it was called from.
  const act = (command: Command) => { close(); requestAnimationFrame(() => run(command)); };
  return <div className="modal commands-modal" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section ref={box} className="commands" role="dialog" aria-modal="true" aria-label={say("操作和快捷键")} onKeyDown={(event) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape" || (event.key === "/" && event.metaKey)) { event.preventDefault(); event.stopPropagation(); close(); }
      else if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); if (open.length) setAt((Math.min(at, open.length - 1) + (event.key === "ArrowDown" ? 1 : -1) + open.length) % open.length); }
      // WebKit can report the end of an input method's word just before the Enter that confirmed it.
      else if (event.key === "Enter" && event.target instanceof HTMLInputElement && event.timeStamp - composed.current > 50) { event.preventDefault(); if (chosen) act(chosen); }
    }}>
      <label className="commands-search"><Icon name="search" size={16} />
        <input autoFocus type="text" aria-label={say("想做什么")} placeholder={say("想做什么？输入几个字，回车执行")} value={query} onChange={(event) => { setQuery(event.target.value); setAt(0); }}
          onCompositionEnd={(event) => { composed.current = event.timeStamp; }} /></label>
      <div ref={list} className="commands-list">
        {found.map(([title, rows]) => <section key={title}><h3>{say(title)}</h3>
          {rows.map(([id, does, keys]) => <button type="button" key={id} tabIndex={-1} disabled={!can(id)} className={id === chosen ? "chosen" : undefined} onMouseMove={() => { if (id !== chosen && can(id)) setAt(open.findIndex(([other]) => other === id)); }} onClick={() => act(id)}>
            <span>{say(does)}</span>{keys && <Keys keys={keys} />}</button>)}</section>)}
        {!found.length && <p className="commands-none">{say("没有这样的操作")}</p>}
        {!words && <section className="commands-others"><h3>{say("其他按键")}</h3>{others.map(([does, keys]) => <div key={does}><span>{say(does)}</span><Keys keys={keys} /></div>)}</section>}
      </div>
      <footer>{([["⌃", "control"], ["⌥", "option"], ["⌘", "command"], ["⇧", "shift"]] as const).map(([key, name]) => <span key={key}><kbd>{key}</kbd>{name}</span>)}<small>{say("前三个在键盘左下角，从左到右")}</small></footer>
    </section>
  </div>;
}
