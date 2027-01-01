import type { Permission } from "../server/types.js";
import { Icon } from "./Icon.js";
import { inLanguage, say } from "../i18n/index.js";

export function PermissionCard({ request, onSelect }: { request: Permission; onSelect: (option: string) => void }) {
  return <section className="permission" aria-label={say("工具权限")}>
    <div className="permission-head"><Icon name="shield" size={15} /><span>{say("需要你的确认")}</span></div>
    <div className="permission-request" tabIndex={0}>
      <strong>{inLanguage(request.title)}</strong>
      {request.projectGrant && request.title !== request.projectGrant.action && <div className="grant-summary">
        <code>{request.projectGrant.action}</code>
      </div>}
      {request.input !== undefined && <details><summary>{say("查看参数")}</summary><pre>{JSON.stringify(request.input, null, 2)}</pre></details>}
    </div>
    {request.projectGrant && <div className="grant-summary">
      <span>{request.projectGrant.day ? say("记住后，此项目的所有 Agent 可在 24 小时内重复使用") : say("记住后，此项目的所有 Agent 可重复使用，直到撤销")}</span>
      <small>{request.projectGrant.directory}</small>
    </div>}
    <div className="permission-actions">{request.options.map(({ optionId, name, kind }) =>
      <button type="button" key={optionId} className={(request.projectGrant ? kind === "allow_once" : kind.startsWith("allow")) ? "primary" : ""} onClick={() => onSelect(optionId)}>{inLanguage(name)}</button>,
    )}</div>
  </section>;
}
