import { useEffect, useRef, useState } from "react";
import { type Command, commands } from "../system/commands.js";
import { say, template } from "../i18n/index.js";
import { Icon } from "./Icon.js";

export function Commands({ close, run }: { close: () => void; run: (action: Command) => void }) {
  const [query, setQuery] = useState(""), [index, select] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const options = commands.filter(([id, keys, label]) => id !== "palette" &&
    query.toLowerCase().trim().split(/\s+/).every(part => (label + " " + template(label, {}, "en") + " " + keys).toLowerCase().includes(part)));
  useEffect(() => { list.current?.children[index]?.scrollIntoView({block: "nearest"}); }, [index,query]);
  return <div className="modal command-shade" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
    <section className="commands" role="dialog" aria-label={say("操作面板")} aria-modal="true">
      <label><Icon name="search" size={17} />
        <input autoFocus placeholder={say("搜索操作或快捷键")} value={query} role="combobox" aria-expanded="true" aria-controls="actions"
          aria-activedescendant={options.length ? "option-" + index : undefined}
          onChange={e => { setQuery(e.target.value); select(0); }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            e.stopPropagation();
            if (e.key === "Escape") close();
            if (e.key === "Enter" && options[index] && !e.repeat) run(options[index][0]);
            if (["ArrowDown","ArrowUp","Tab"].includes(e.key)) {
              e.preventDefault();
              if (options.length) select((index + (e.key === "ArrowUp" || e.shiftKey ? -1 : 1) + options.length) % options.length);
            }
          }} /><kbd>Esc</kbd></label>
      <div ref={list} role="listbox" id="actions">
        {options.map(([id, keys, label], i) => <button type="button" role="option" id={"option-"+i} key={id} aria-selected={index === i}
          tabIndex={-1} onMouseDown={e => e.preventDefault()} onClick={() => run(id)}>
          {say(label)}<kbd>{keys}</kbd>
        </button>)}
        {!options.length && <p>{say("没有匹配的操作")}</p>}
      </div>
    </section>
  </div>;
}

/** Only take arrows in lists, never in editable fields. */
export function navigateList(event: KeyboardEvent) {
  const target = event.target as HTMLElement;
  const menu = document.querySelector<HTMLElement>(".menu");
  const root = menu ?? target.closest<HTMLElement>(".sidebar,.code-tree,.side-tabs");
  if (!root || event.isComposing || event.ctrlKey || event.altKey || event.shiftKey) return;
  if (event.key === "Escape" && menu) {
    const opener = document.querySelector<HTMLElement>('button[aria-haspopup="menu"][aria-expanded="true"]');
    opener?.focus();
    return;
  }
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  if (target.matches("input:not([type=search]),textarea,[contenteditable=true]")) return;
  const buttons = [...root.querySelectorAll<HTMLElement>("button:not(:disabled),[role=tab]")].filter(node => node.getClientRects().length && !node.closest("[hidden],[inert]") && getComputedStyle(node).opacity !== "0");
  if (!buttons.length) return;
  event.preventDefault(); event.stopPropagation();
  const d = event.key === "ArrowDown" ? 1 : -1, i = buttons.indexOf(target);
  buttons[i === -1 ? d === 1 ? 0 : buttons.length-1 : (i + d + buttons.length) % buttons.length].focus();
}
