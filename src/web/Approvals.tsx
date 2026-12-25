// Settings: what the user allowed on a permission card, always or for a day, by project, and taking it back.
import { useEffect, useState } from "react";
import { agentLabel } from "../server/agents/index.js";
import type { Approval } from "../server/types.js";
import { api, type RuntimeInfo } from "./api.js";
import { say } from "../i18n/index.js";

export function Approvals({ runtimes, report }: { runtimes: RuntimeInfo[]; report: (reason: unknown) => void }) {
  const [approvals, setApprovals] = useState<Approval[]>([]);
  useEffect(() => { void api<{ approvals: Approval[] }>("/settings").then(({ approvals }) => setApprovals(approvals)).catch(report); }, []);
  async function revoke(entry: Approval) {
    const next = approvals.filter((item) => item !== entry);
    try { await api("/settings", "PATCH", { approvals: next }); setApprovals(next); } catch (error) { report(error); }
  }
  return <details className="advanced-settings"><summary>{say("免确认的命令和工具 · {count}", { count: approvals.length })}</summary>
    {approvals.length ? <ul className="approvals">{approvals.map((entry) => <li key={JSON.stringify(entry)}>
      <span><strong>{"command" in entry ? <code>{entry.command}</code> : `${entry.server} · ${entry.tool}`}</strong><small title={entry.project}>{[entry.always ? say("总是") : say("24 小时内"), !("command" in entry) && agentLabel(runtimes, entry.runtimeId), entry.project].filter(Boolean).join(" · ")}</small></span>
      <button type="button" onClick={() => void revoke(entry)}>{say("撤销")}</button>
    </li>)}</ul>
      : <p className="tier-note">{say("在权限卡片上选过“总是允许”或“允许 24 小时”的命令和工具会列在这里，可以随时撤销。只是查看项目文件的命令不用确认；删除、安装、联网、推送和项目以外的操作，每次都问。")}</p>}
  </details>;
}
