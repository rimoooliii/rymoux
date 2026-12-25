import { useState, useRef } from "react";
import type { Role } from "../server/types.js";
import { api } from "./api.js";
import { useFocusInside } from "./keyboard.js";
import { Icon } from "./Icon.js";
import { builtIn, fromBuiltIn, say } from "../i18n/index.js";

const roleColors = ["#3978d6", "#278466", "#a45ac6", "#ae650e", "#bd4f61", "#267c9a", "#6956c8"];

export function RoleEditor({ roles, projectRoles, refresh, close, report }: {
  roles: Role[]; projectRoles: Role[]; refresh: () => Promise<void>; close: () => void; report: (error: unknown) => void;
}) {
  const [draft, setDraft] = useState<Role>({ id: "", name: "", instructions: "" });
  const load = (id: string) => setDraft(roles.find((role) => role.id === id) ?? { id: "", name: "", instructions: "" });
  const box = useRef<HTMLElement>(null);
  useFocusInside(true, box, true);
  return <section ref={box} className="settings-panel" aria-label={say("角色管理")}>
    <header><h2>{say("角色")}</h2><button type="button" className="icon-button" aria-label={say("关闭")} onClick={close}><Icon name="close" /></button></header>
    <h3>{say("全局角色")}</h3>
    <ul className="role-list">
      {roles.map((role, index) => <li key={role.id}>
        <button type="button" aria-pressed={draft.id === role.id} onClick={() => load(role.id)}>
          <span className="role-icon" style={{ color: roleColors[index % roleColors.length] }}><Icon name="persona" inline /></span>
          {builtIn(role.name)}
          {draft.id === role.id && <Icon name="check" inline />}
        </button>
      </li>)}
      <li><button type="button" aria-pressed={!draft.id} onClick={() => load("")}>
        <span className="role-icon"><Icon name="plus" inline /></span>{say("新角色")}</button></li>
    </ul>
    {projectRoles.length > 0 && <>
      <h3>{say("项目角色")}</h3>
      <ul className="role-list">
        {projectRoles.map((role, index) => <li key={role.id} className="project-role">
          <span className="role-icon" style={{ color: roleColors[(roles.length + index) % roleColors.length] }}><Icon name="persona" inline /></span>
          {role.name}
        </li>)}
      </ul>
    </>}
    <form onSubmit={(event) => {
      event.preventDefault();
      const path = draft.id ? "/roles/" + draft.id : "/roles";
      void api<Role>(path, draft.id ? "PUT" : "POST", draft).then(async (role) => {
        setDraft(role);
        await refresh();
      }).catch(report);
    }}>
      <label>{say("名称")}<input required value={builtIn(draft.name)} onChange={(event) => setDraft({ ...draft, name: fromBuiltIn(event.target.value) })} /></label>
      <label>{say("指令")}<textarea value={draft.instructions} onChange={(event) => setDraft({ ...draft, instructions: event.target.value })} /></label>
      <div className="actions">
        {draft.id && <button type="button" onClick={() => setDraft({ ...draft, id: "", name: say("{name} 副本", { name: builtIn(draft.name) }) })}>{say("复制角色")}</button>}
        {draft.id && draft.id !== "general" && <button type="button" onClick={() => {
          if (window.confirm(say("删除角色「{name}」？历史消息会保留。", { name: builtIn(draft.name) }))) {
            void api("/roles/" + draft.id, "DELETE").then(async () => { load(""); await refresh(); }).catch(report);
          }
        }}>{say("删除角色")}</button>}
        <button className="primary" type="submit">{say("保存角色")}</button>
      </div>
    </form>
  </section>;
}
