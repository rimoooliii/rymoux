import { pageSystem } from "../system/page.js";
// Settings: delegation tiers (add, edit, reorder, default), the global limits, and remembered MCP approvals.
import { useEffect, useState } from "react";
import type { DelegationSettings, McpApproval, Tier } from "../server/types.js";
import { abilities, webUnsupported } from "../server/tiers.js";
import { Icon } from "./Icon.js";
import { api, type RuntimeInfo } from "./api.js";
import { builtIn, fromBuiltIn, type Label, say, sayKnown } from "../i18n/index.js";

// dsh spells a model as ["provider","model"]: show the model part when the runtime's names are not known yet.
const readableModel = (model: string) => { try { const parts: unknown = JSON.parse(model); return Array.isArray(parts) && typeof parts.at(-1) === "string" ? parts.at(-1) as string : model; } catch { return model; } };
type Stats = Record<string, { count: number; completionRate: number; checkPassRate: number | null; checked: number; unverified: number; averageSeconds: number }>;
/** Completion, check pass rate (of the checked ones) and how many done items nothing verified. */
const statLine = (stat: Stats[string]) => [say("最近 {count} 项", { count: stat.count }), say("完成 {value}%", { value: Math.round(stat.completionRate * 100) }),
  stat.checkPassRate === null ? say("没有检查") : say("检查通过 {value}%（{checked} 项）", { value: Math.round(stat.checkPassRate * 100), checked: stat.checked }),
  say("未验证 {unverified} 项", { unverified: stat.unverified }), say("平均 {averageSeconds} 秒", { averageSeconds: stat.averageSeconds })].join(" · ");
const globals: { key: keyof DelegationSettings; label: Label; min: number; max: number; unit?: Label }[] = [
  { key: "maxTasks", label: "每次最多下派", min: 1, max: 50, unit: "项@@单位" },
  { key: "concurrency", label: "同时运行", min: 1, max: 20, unit: "个@@单位" },
  { key: "timeLimitMinutes", label: "worker 时间上限", min: 1, max: 600, unit: "分钟@@单位" },
  { key: "toolLimit", label: "工具调用轮数上限", min: 1, max: 10000, unit: "次@@单位" },
];

export function DelegationSection({ runtimes, report }: { runtimes: RuntimeInfo[]; report: (error: unknown) => void }) {
  const [delegation, setDelegation] = useState<DelegationSettings>();
  const [approvals, setApprovals] = useState<McpApproval[]>([]);
  const [stats, setStats] = useState<Stats>({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    void api<{ delegation: DelegationSettings; mcpApprovals?: McpApproval[] }>("/settings").then(({ delegation, mcpApprovals }) => {
      setDelegation(delegation); setApprovals(mcpApprovals ?? []);
    }).catch(report);
    void api<Stats>("/delegations/stats").then(setStats).catch(() => {});
  }, []);
  if (!delegation) return null;
  const unsandboxed = (id: string) => Boolean(runtimes.find((runtime) => runtime.id === id)?.unsandboxed);
  const usable = runtimes.filter(({ id }) => id !== "deepseek");
  const change = (next: DelegationSettings) => { setDelegation(next); setDirty(true); };
  const update = (id: string, patch: Partial<Tier>) => change({ ...delegation, tiers: delegation.tiers.map((tier) => tier.id === id ? { ...tier, ...patch } : tier) });
  const move = (index: number, by: number) => {
    const tiers = [...delegation.tiers];
    const [tier] = tiers.splice(index, 1);
    tiers.splice(index + by, 0, tier);
    change({ ...delegation, tiers });
  };
  async function save() {
    setSaving(true);
    try { await api("/settings", "PATCH", { delegation }); setDirty(false); } catch (error) { report(error); } finally { setSaving(false); }
  }
  async function revoke(entry: McpApproval) {
    const next = approvals.filter((item) => item !== entry);
    try {
      const result = await api<{ mcpApprovals?: McpApproval[] }>("/settings", "PATCH", pageSystem.command ? { revoke: entry } : { mcpApprovals: next });
      setApprovals(result.mcpApprovals ?? next);
    } catch (error) { report(error); }
  }
  return <>
    {pageSystem.command && <small className="tier-note">{say("支持历史工具的下派 Agent 可查询本地会话，包括其他项目的历史。")}</small>}
    {delegation.tiers.map((tier, index) => {
      const runtime = runtimes.find(({ id }) => id === tier.runtimeId);
      const models = runtime?.options.find(({ category }) => category === "model" || category === "model_config")?.options ?? [];
      const efforts = runtime?.options.find(({ category }) => category === "thought_level")?.options ?? [];
      const offline = webUnsupported[tier.runtimeId];
      const stat = stats[tier.name];
      // Each tier folds to one line: its name, runtime and model; the default tier and a new one start open.
      return <details key={tier.id} className="tier-settings" open={tier.id === delegation.defaultTier || !tier.purpose}>
        <summary className="tier-summary"><strong>{builtIn(tier.name) || say("（未命名）")}</strong><span>{[runtime?.label ?? tier.runtimeId, tier.model && (models.find(({ value }) => value === tier.model)?.name ?? readableModel(tier.model))].filter(Boolean).join(" · ")}{runtime?.installed === false ? say(" · 未安装") : ""}{delegation.defaultTier === tier.id ? say(" · 默认") : ""}</span><Icon name="chevron" size={13} /></summary>
        <div className="tier-head">
          <label className="tier-default"><input type="radio" name="default-tier" checked={delegation.defaultTier === tier.id}
            onChange={() => change({ ...delegation, defaultTier: tier.id })} />{say("默认")}</label>
          <span className="tier-stats">{stat ? statLine(stat) : say("还没有记录")}</span>
          <button type="button" className="icon-button" title={say("上移")} aria-label={say("上移")} disabled={index === 0} onClick={() => move(index, -1)}><Icon name="chevronUp" size={15} /></button>
          <button type="button" className="icon-button" title={say("下移")} aria-label={say("下移")} disabled={index === delegation.tiers.length - 1} onClick={() => move(index, 1)}><Icon name="chevron" size={15} /></button>
          <button type="button" className="icon-button" title={say("删除这一档")} aria-label={say("删除这一档")} disabled={delegation.tiers.length === 1}
            onClick={() => change({ ...delegation, tiers: delegation.tiers.filter(({ id }) => id !== tier.id), defaultTier: delegation.defaultTier === tier.id ? delegation.tiers.find(({ id }) => id !== tier.id)!.id : delegation.defaultTier })}><Icon name="trash" size={15} /></button>
        </div>
        <div className="tier-grid">
          <label>{say("名称")}<input value={builtIn(tier.name)} onChange={(event) => update(tier.id, { name: fromBuiltIn(event.target.value) })} /></label>
          <label>{say("运行时")}<select value={tier.runtimeId} onChange={(event) => update(tier.id, { runtimeId: event.target.value, model: undefined, effort: undefined, ...(webUnsupported[event.target.value] && { web: false }), ...(unsandboxed(event.target.value) && { writes: false }) })}>
            {usable.map(({ id, label, installed }) => <option key={id} value={id}>{label}{installed === false ? say("（未安装）") : ""}</option>)}
          </select></label>
          <label>{say("模型")}<select value={tier.model ?? ""} onChange={(event) => update(tier.id, { model: event.target.value || undefined })}>
            <option value="">{say("运行时默认")}</option>
            {models.map(({ value, name }) => <option key={value} value={value}>{name}</option>)}
            {tier.model && !models.some(({ value }) => value === tier.model) && <option value={tier.model}>{tier.model}</option>}
          </select></label>
          <label>{say("推理强度")}<select value={tier.effort ?? ""} onChange={(event) => update(tier.id, { effort: event.target.value || undefined })}>
            <option value="">{say("默认")}</option>
            {efforts.map(({ value, name }) => <option key={value} value={value}>{name}</option>)}
          </select></label>
          <label className="tier-wide">{say("给主 agent 看的用途")}<input value={builtIn(tier.purpose)} placeholder={say("一句话：什么任务适合交给这一档")} onChange={(event) => update(tier.id, { purpose: fromBuiltIn(event.target.value) })} /></label>
          <label>{say("同时运行上限")}<input type="number" min="1" placeholder={say("不限")} value={tier.concurrency ?? ""} onChange={(event) => update(tier.id, { concurrency: event.target.value ? Math.max(1, Number(event.target.value)) : undefined })} /></label>
        </div>
        <label className="checkbox"><input type="checkbox" checked={tier.web && !offline} disabled={Boolean(offline)} onChange={(event) => update(tier.id, { web: event.target.checked })} />
          <span>{say("能联网")}<small>{offline ?? say("可以搜索和打开网页；网页内容只作资料")}</small></span></label>
        <label className="checkbox"><input type="checkbox" checked={tier.writes} onChange={(event) => update(tier.id, { writes: event.target.checked })} />
          <span>{say("能改文件")}<small>{say("只改任务 writes 列出的文件，期间加锁；改别的文件会被拒绝；不超过主会话的权限")}</small></span></label>
        {unsandboxed(tier.runtimeId) && <small className="tier-note">{say("{label} 在这个系统上没有沙盒：worker 的命令和改动直接作用在你的文件上，只有 Rymoux 的命令审查和范围检查拦着。所以这一档默认只读，要让它改文件，请自己勾选。", { label: runtime?.label ?? tier.runtimeId })}</small>}
        <small className="tier-note">{say("主 agent 看到的：{value}：{value2}；{abilities}", { value: builtIn(tier.name) || say("（未命名）"), value2: builtIn(tier.purpose) || say("（未写用途）"), abilities: sayKnown(abilities({ web: tier.web && !offline, writes: tier.writes })) })}</small>
      </details>;
    })}
    <div className="actions">
      <button type="button" onClick={() => change({ ...delegation, tiers: [...delegation.tiers, { id: "tier-" + Date.now().toString(36), name: say("新档次"), purpose: "", runtimeId: usable[0]?.id ?? "claude", web: true, writes: !usable[0]?.unsandboxed }] })}>{say("添加档次")}</button>
    </div>
    <details className="advanced-settings"><summary>{say("上限与自动续")}</summary>
    <div className="tier-grid">
      {globals.map(({ key, label, min, max, unit }) => <label key={key}>{unit ? say("{label}（{unit}）", { label: say(label), unit: say(unit) }) : say(label)}
        <input type="number" min={min} max={max} value={delegation[key] as number} onChange={(event) => change({ ...delegation, [key]: Number(event.target.value) })} /></label>)}
    </div>
    <label className="checkbox"><input type="checkbox" role="switch" checked={delegation.autoContinue} onChange={(event) => change({ ...delegation, autoContinue: event.target.checked })} />
      <span>{say("结果自动续给主 agent")}<small>{say("回合结束后才完成的下派，结果会作为新消息交给主会话；20 秒内完成的合并成一条")}</small></span></label>
    <label>{say("连续自动续的最大轮数（你没有发新消息时）")}<input type="number" min="0" max="50" value={delegation.autoContinueRounds}
      onChange={(event) => change({ ...delegation, autoContinueRounds: Number(event.target.value) })} /></label>
    </details>
    <small className="tier-note">{say("增删档次或改名只影响新会话；改某一档的运行时或模型，之后的下派立即生效。")}</small>
    <div className="actions"><button type="button" className="primary" disabled={!dirty || saving} onClick={() => void save()}>{say("保存下派设置")}</button></div>
    <details className="advanced-settings"><summary>{pageSystem.command ? say("项目授权 · {count}", { count: approvals.length }) : say("记住的 MCP 工具 · {count}", { count: approvals.length })}</summary>
    {approvals.length ? <ul className="approvals">{approvals.map((entry) =>
      <li key={[entry.project, entry.runtimeId, entry.server, entry.tool].join("\0")}>
        <span><strong>{entry.server && entry.server + " · "}{entry.tool}</strong><small>{entry.runtimeId === "*" ? say("所有 Agent") : runtimes.find(({ id }) => id === entry.runtimeId)?.label ?? entry.runtimeId} · {entry.project}{entry.expires && " · " + say("到期时间 {time}", { time: new Date(entry.expires).toLocaleString() })}</small></span>
        <button type="button" onClick={() => void revoke(entry)}>{say("撤销")}</button>
      </li>)}</ul>
      : <p className="tier-note">{pageSystem.command ? say("项目中已允许的命令和工具会列在这里，可以随时撤销。") : say("权限卡片上选“以后都允许”的第三方 MCP 工具会列在这里，之后在同一项目、同一运行时里自动允许一次。")}</p>}
    </details>
  </>;
}
