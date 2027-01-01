import type { Permission } from "../server/types.js";
import { Icon } from "./Icon.js";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { inLanguage, say } from "../i18n/index.js";
import { sayWith } from "./language.js";

export function PermissionCard({ request, onSelect }: { request: Permission; onSelect: (option: string) => void }) {
  // However long the command, the buttons stay where they are; what does not fit is scrolled, and said to be there.
  const body = useRef<HTMLDivElement>(null), [more, setMore] = useState(false), [long, setLong] = useState(false);
  function look() { const node = body.current!; setLong(node.scrollHeight - node.clientHeight > 4); setMore(node.scrollHeight - node.clientHeight - node.scrollTop > 4); }
  useLayoutEffect(() => {
    const observer = new ResizeObserver(look);
    for (const node of [body.current!, ...body.current!.children]) observer.observe(node);
    look();
    return () => observer.disconnect();
  }, []);
  return <section className="permission" aria-label={say("工具权限")}>
    <div className="permission-head"><Icon name="shield" size={15} /><span>{say("需要你的确认")}</span>{long && <small>{say("内容较长，往下滚动看全")}</small>}</div>
    <div ref={body} className={"permission-body" + (more ? " more" : "")} tabIndex={long ? 0 : undefined} onScroll={look}>
    <strong>{inLanguage(request.title)}</strong>
    {request.input !== undefined && <details><summary>{say("查看参数")}</summary><pre>{JSON.stringify(request.input, null, 2)}</pre></details>}
    {request.remember && <p className="permission-remember">{sayWith(request.always ? "“总是允许”仅限本项目的 {commands}" : "“允许 24 小时”仅限本项目的 {commands}", { commands: request.remember.map((command, index) => <Fragment key={command}>{index > 0 && say("、")}<code>{command}</code></Fragment>) })}</p>}
    </div>
    <div className="permission-actions">{request.options.map(({ optionId, name, kind }) =>
      <button type="button" key={optionId} className={kind === "allow_once" ? "primary" : ""} onClick={() => onSelect(optionId)}>{inLanguage(name)}</button>,
    )}</div>
  </section>;
}
