// The delegation activity panel: a button beside the side-panel toggle, with the number of running workers, that
// opens a panel anchored under it. Rows show each worker's tier, runtime and model, task, time and what it is doing;
// clicking a row opens that worker's session in the side panel. Same surface as the context menus.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { DelegationSettings } from "../server/types.js";
import { Icon } from "./Icon.js";
import { RunMark, type RunState } from "./RunMark.js";
import { api, fileUrl, type RuntimeInfo } from "./api.js";
import { opaqueFile } from "../server/codeFiles.js";
import type { OpenFile } from "./codeLink.js";
import { FileRows, isScratch } from "./Files.js";
import { ImageAttachment } from "./Figure.js";
import { watchActivity, type Activity } from "./stream.js";
import { sizeText } from "./moving.js";
import { askConfirm, askText, ContextMenu, MenuItem, MenuLabel, MenuSeparator, useDismiss } from "./ui.js";
import { useFocusInside } from "./keyboard.js";
import { inLanguage, type Label, say, builtIn, titled } from "../i18n/index.js";

type Status = "queued" | "waiting" | "locked" | "running" | "needs_input" | "done" | "failed" | "timeout" | "cancelled" | "interrupted";
interface Row {
  id: string; status: Status; tierId: string; tier: string; runtimeId: string; model: string; goal: string; worker?: string; seconds: number;
  activity?: string; waiting?: string; question?: string; summary?: string; reason?: string; conflicts: string[]; locked?: string[]; changes: boolean; escalated?: boolean;
  outOfScope?: string[]; note?: string; check?: "passed" | "failed" | "unverified";
}
interface Group { parent: string; title: string; batch: number; created: number; items: Row[]; restorable?: boolean; running?: boolean }
interface Data { groups: Group[]; tiers: { id: string; name: string; runtimeId: string; model?: string; unavailableUntil?: number }[] }

const labels: Record<Status, Label> = { queued: "排队", waiting: "等待依赖", locked: "等待锁", running: "运行中", needs_input: "需要输入",
  done: "完成", failed: "失败", timeout: "超时", cancelled: "已停止", interrupted: "中断" };
const marks: Record<Status, RunState> = { queued: "queued", waiting: "queued", locked: "queued", running: "running", needs_input: "permission",
  done: "done", failed: "failed", timeout: "failed", cancelled: "stopped", interrupted: "stopped" };
const live = (status: Status) => ["queued", "waiting", "locked", "running"].includes(status);
const time = (seconds: number) => seconds >= 3600 ? `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`
  : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

function modelName(runtimes: RuntimeInfo[], runtimeId: string, model: string) {
  const options = runtimes.find(({ id }) => id === runtimeId)?.options.find(({ category }) => category === "model" || category === "model_config")?.options;
  const named = options?.find(({ value }) => value === model)?.name;
  if (named) return named;
  // dsh spells a model as ["provider","model"]; show the model part.
  try { const parts: unknown = JSON.parse(model); if (Array.isArray(parts) && typeof parts.at(-1) === "string") return parts.at(-1) as string; } catch { /* a plain name */ }
  return model;
}

/** Per delegation: how many ended done, how many checks passed of those checked, how many done ones nothing verified. */
function tally(items: Row[]) {
  const done = items.filter(({ status }) => status === "done").length;
  const checked = items.filter(({ check }) => check === "passed" || check === "failed");
  const passed = checked.filter(({ check }) => check === "passed").length;
  const unverified = items.filter(({ check }) => check === "unverified").length;
  return [say("完成 {done}/{count}", { done, count: items.length }), checked.length > 0 && say("检查通过 {passed}/{count}", { passed, count: checked.length }), unverified > 0 && say("未验证 {unverified}", { unverified })].filter(Boolean).join(" · ");
}

// The workspace a conversation's header opens: its delegations (main conversations), the files its replies delivered
// and its figures. A side conversation's own workspace has files and figures only.
type WorkspaceTab = "delegation" | "files" | "figures";
let lastTab: WorkspaceTab = "delegation";
export function ActivityButton({ session, runtimes, open, setOpen, activity, report, openWorker, openChanges, openCode, side = false }: {
  side?: boolean; openCode?: (path: string) => void;
  session?: string; runtimes: RuntimeInfo[]; open: boolean; setOpen: (open: boolean) => void; activity: Activity;
  report: (error: unknown) => void; openWorker: (parent: string, worker: string) => void;
  /** `item`: "delegation:d3" for a worker's changes, "restore:2" for everything since the 2nd delegation began. */
  openChanges: (parent: string, item: string) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [scope, setScope] = useState<"session" | "all">("session");
  const [tab, setTab] = useState<WorkspaceTab>(side ? "files" : lastTab);
  useEffect(() => { if (!side) lastTab = tab; }, [tab]);
  const [data, setData] = useState<Data>();
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; row: Row; parent: string; kind: "model" | "rerun" }>();
  const [position, setPosition] = useState<{ left: number; top: number; maxHeight: number }>();
  const running = Object.values(activity).filter(({ worker }) => worker).length;
  const workers = Object.values(activity).filter(({ worker, parentId }) => worker && parentId === session).length;
  // Every mounted conversation has this button and they share one open state; only the one on screen (not in a hidden
  // pane) shows the panel, loads it and closes it on an outside click. Otherwise a hidden pane's copy would appear in
  // the window's corner, and close the real one on a click inside it.
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => { setShown(Boolean(open && button.current?.getClientRects().length)); }, [open]);
  useDismiss(open && shown && !menu, () => setOpen(false), () => [button.current, panel.current]);
  useFocusInside(open && shown, panel);

  async function load() {
    try { setData(await api<Data>("/delegations" + (scope === "session" && session ? "?session=" + session : ""))); }
    catch (error) { report(error); }
  }
  useEffect(() => { if (open && shown && tab === "delegation") void load(); }, [open, shown, scope, session, tab]);
  // Delegation changes arrive on the page's event stream; elapsed times tick while something runs.
  useEffect(() => {
    if (!open || !shown || tab !== "delegation") return;
    const stop = watchActivity((_activity, message) => { if (message?.event.type === "delegation" || message?.event.type === "turn_ended") void load(); });
    const ticking = data?.groups.some(({ items }) => items.some(({ status }) => live(status)));
    const timer = ticking ? setInterval(() => void load(), 2000) : undefined;
    return () => { stop(); clearInterval(timer); };
  }, [open, shown, scope, session, tab, Boolean(data?.groups.some(({ items }) => items.some(({ status }) => live(status))))]);
  useLayoutEffect(() => {
    if (!open || !button.current || !panel.current) return;
    const anchor = button.current.getBoundingClientRect();
    const width = panel.current.offsetWidth;
    setPosition({ left: Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8)), top: anchor.bottom + 6, maxHeight: Math.min(window.innerHeight * 0.6, window.innerHeight - anchor.bottom - 14) });
  }, [open, shown, editing, data, tab]);

  async function act(parent: string, row: Row, action: Record<string, string>) {
    try { await api(`/delegations/${parent}/${row.id}`, "POST", action); await load(); } catch (error) { report(error); }
  }
  async function undo(parent: string, row: Row) {
    const files = row.outOfScope ?? [];
    if (!await askConfirm({ title: say("撤回 #{id} 的越界改动？", { id: row.id }), message: say("把 {value} 恢复到这个 worker 开工前的样子。现在的内容会先备份。", { value: files.join(say("、")) }), confirm: say("撤回@@越界") })) return;
    await act(parent, row, { action: "undo" });
  }
  async function supplement(parent: string, row: Row) {
    const text = await askText({ title: say("给 #{id} 补充说明", { id: row.id }), label: row.question ? say("它的问题：{question}", { question: row.question }) : say("运行中的会被打断，带着这条消息继续"), placeholder: say("要告诉它的话"), confirm: say("发送") });
    if (typeof text === "string" && text.trim()) await act(parent, row, { action: "message", text });
  }

  const line = (row: Row) => row.status === "running" ? [inLanguage(row.activity) ?? say("思考中"), row.locked && say("锁定 {value}", { value: row.locked.join(say("、")) })].filter(Boolean).join(" · ")
    : row.status === "needs_input" ? say("问：{value}", { value: (row.question ?? "") })
    : live(row.status) ? inLanguage(row.waiting) ?? say(labels[row.status])
    : [inLanguage(row.summary) || inLanguage(row.reason) || say(labels[row.status]), row.escalated && say("已升级")].filter(Boolean).join(" · ");
  const rows = (group: Group) => group.items.map((row) => {
    const tooltip = [say(labels[row.status]), builtIn(row.tier), modelName(runtimes, row.runtimeId, row.model)].filter(Boolean).join(" · ");
    return <div key={row.id} className="activity-row" role="menuitem" tabIndex={0} title={row.goal}
      onClick={() => { if (row.worker) { openWorker(group.parent, row.worker); setOpen(false); } }}
      onKeyDown={(event) => { if (event.key === "Enter" && row.worker) { openWorker(group.parent, row.worker); setOpen(false); } }}>
      <span className="activity-mark" title={tooltip}><RunMark state={marks[row.status]} note={say(labels[row.status])} /></span>
      <span className="activity-goal">{row.goal}</span>
      <span className="activity-time">{time(row.seconds)}</span>
      <span className="activity-line" title={tooltip}>{[builtIn(row.tier), modelName(runtimes, row.runtimeId, row.model) || runtimes.find(({ id }) => id === row.runtimeId)?.label, line(row)].filter(Boolean).join(" · ")}
        {row.conflicts.length > 0 && <span className="activity-conflict">{say(" · 冲突：{value}", { value: row.conflicts.join(say("、")) })}</span>}
        {(row.outOfScope?.length ?? 0) > 0 && <span className="activity-conflict">{say(" · 越界改动：{value}", { value: row.outOfScope!.join(say("、")) })}</span>}
        {row.note && <span> · {inLanguage(row.note)}</span>}</span>
      <div className="activity-actions" onClick={(event) => event.stopPropagation()}>
        {live(row.status) && <button type="button" className="icon-button" title={say("停止")} aria-label={say("停止")} onClick={() => void act(group.parent, row, { action: "stop" })}><Icon name="stop" size={14} /></button>}
        <button type="button" className="icon-button" title={say("补充说明")} aria-label={say("补充说明")} onClick={() => void supplement(group.parent, row)}><Icon name="quote" size={14} /></button>
        {row.worker && <button type="button" className="icon-button" title={say("换模型")} aria-label={say("换模型")} onClick={(event) => setMenu({ x: event.clientX, y: event.clientY, row, parent: group.parent, kind: "model" })}><Icon name="auto" size={14} /></button>}
        <button type="button" className="icon-button" title={say("换档重跑")} aria-label={say("换档重跑")} onClick={(event) => setMenu({ x: event.clientX, y: event.clientY, row, parent: group.parent, kind: "rerun" })}><Icon name="retry" size={14} /></button>
        {row.changes && <button type="button" className="icon-button" title={say("查看改动")} aria-label={say("查看改动")} onClick={() => { openChanges(group.parent, "delegation:" + row.id); setOpen(false); }}><Icon name="diff" size={14} /></button>}
        {(row.outOfScope?.length ?? 0) > 0 && <button type="button" className="icon-button" title={say("撤回越界改动")} aria-label={say("撤回越界改动")} onClick={() => void undo(group.parent, row)}><Icon name="history" size={14} /></button>}
      </div>
    </div>;
  });

  const groups = data?.groups ?? [];
  return <>
    <button ref={button} type="button" className={"icon-button activity-button" + (open ? " open" : "")} aria-label={side ? say("工作空间") : say("下派活动")}
      title={side ? say("工作空间：这个侧栏会话的文件和图片") : say("工作空间：下派、文件和图片")} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Icon name="agents" />{!side && workers > 0 && <span className="activity-count">{workers}</span>}
    </button>
    {open && shown && createPortal(<div ref={panel} role="menu" className="menu activity-panel" style={position ? { ...position, visibility: "visible" } : { visibility: "hidden", left: 0, top: 0 }}>
      <div className="segmented workspace-tabs" role="tablist" aria-label={say("工作空间")}>
        {(side ? ["files", "figures"] as const : ["delegation", "files", "figures"] as const).map((id) =>
          <button key={id} type="button" role="tab" aria-selected={tab === id} aria-checked={tab === id} onClick={() => setTab(id)}>{{ delegation: say("下派"), files: say("文件"), figures: say("图片") }[id]}</button>)}
      </div>
      {tab !== "delegation" ? (session ? <Outputs session={session} kind={tab} report={report} openCode={openCode && ((path) => { openCode(path); setOpen(false); })} /> : <p className="menu-hint">{say("发出第一条消息后，这里会列出交付的文件和图片。")}</p>) : <>
      <div className="activity-head">
        <div className="segmented" role="radiogroup" aria-label={say("范围")}>
          <button type="button" role="radio" aria-checked={scope === "session"} onClick={() => setScope("session")}>{say("当前会话")}</button>
          <button type="button" role="radio" aria-checked={scope === "all"} onClick={() => setScope("all")}>{say("全部会话{value}", { value: running > 0 && scope === "all" ? ` · ${running}` : "" })}</button>
        </div>
        <button type="button" className={"icon-button" + (editing ? " open" : "")} title={say("各档的运行时和模型")} aria-label={say("各档的运行时和模型")} onClick={() => setEditing(!editing)}><Icon name="gear" size={15} /></button>
      </div>
      {editing ? <TierQuickEdit runtimes={runtimes} report={report} unavailable={data?.tiers ?? []} />
        : !groups.length ? <p className="menu-hint">{scope === "session" ? say("这个会话还没有下派。") : say("还没有下派。")}</p>
        : groups.map((group) => {
          const total = Math.max(...group.items.map(({ seconds }) => seconds));
          return <section key={group.parent + group.batch} className="activity-group">
            <div className="activity-group-head">
              <MenuLabel>{say("{value}第 {batch} 轮 · {count} 项 · {time} · {tally}", { value: scope === "all" ? titled(group.title) + " · " : "", batch: group.batch, count: group.items.length, time: time(total), tally: tally(group.items) })}</MenuLabel>
              {group.restorable && !group.running && <button type="button" className="icon-button" title={say("恢复到开工前（先看改动）")} aria-label={say("恢复到开工前")}
                onClick={() => { openChanges(group.parent, "restore:" + group.batch); setOpen(false); }}><Icon name="history" size={14} /></button>}
            </div>
            {rows(group)}
          </section>;
        })}
      </>}
    </div>, document.body)}
    {menu && <ContextMenu x={menu.x} y={menu.y} close={() => setMenu(undefined)}>
      {menu.kind === "model" ? <>
        <MenuLabel>{say("同一运行时内换模型（保留进度）")}</MenuLabel>
        {(runtimes.find(({ id }) => id === menu.row.runtimeId)?.options.find(({ category }) => category === "model" || category === "model_config")?.options ?? [])
          .map((option) => <MenuItem key={option.value} label={option.name} checked={option.value === menu.row.model}
            onSelect={() => void act(menu.parent, menu.row, { action: "model", model: option.value })} />)}
        <MenuSeparator />
        <MenuLabel>{say("换到另一档（交接进度）")}</MenuLabel>
        {(data?.tiers ?? []).filter(({ id }) => id !== menu.row.tierId).map((tier) =>
          <MenuItem key={tier.id} label={builtIn(tier.name)} description={runtimes.find(({ id }) => id === tier.runtimeId)?.label} onSelect={() => void act(menu.parent, menu.row, { action: "tier", tier: tier.id })} />)}
      </> : <>
        <MenuLabel>{say("用同样的任务从头跑")}</MenuLabel>
        {(data?.tiers ?? []).map((tier) => <MenuItem key={tier.id} label={builtIn(tier.name)} description={runtimes.find(({ id }) => id === tier.runtimeId)?.label}
          onSelect={() => void act(menu.parent, menu.row, { action: "rerun", tier: tier.id })} />)}
      </>}
    </ContextMenu>}
  </>;
}

/** A side conversation's own workspace: its files and figures. */
export function SideWorkspace({ session, report, openCode }: { session?: string; report: (error: unknown) => void; openCode?: (path: string) => void }) {
  const [open, setOpen] = useState(false);
  return <ActivityButton side openCode={openCode} session={session} runtimes={[]} open={open} setOpen={setOpen} activity={{}} report={report} openWorker={() => {}} openChanges={() => {}} />;
}

/** A workspace tab: the files the conversation's replies delivered, or its figures (newest first, still on disk). */
function Outputs({ session, kind, report, openCode }: { session: string; kind: "files" | "figures"; report: (error: unknown) => void; openCode?: (path: string) => void }) {
  const [data, setData] = useState<{ cwd?: string; files: { path: string }[]; figures: { path: string }[] }>();
  const [own, setOwn] = useState<{ files?: number; tmp?: { files: number; bytes: number } }>();
  const measure = () => void api<NonNullable<typeof own>>(`/sessions/${session}/folder`).then(setOwn).catch(report);
  useEffect(measure, [session]);
  async function clean(bytes: number) {
    if (!await askConfirm({ title: say("清理中间文件？"), message: say("把这个会话 tmp/ 里的文件（{size}）移到废纸篓。交付的文件和图片不受影响。", { size: sizeText(bytes) }), confirm: say("移到废纸篓") })) return;
    await api(`/sessions/${session}/folder`, "POST", { action: "clean" });
    measure();
  }
  useEffect(() => { void api<NonNullable<typeof data>>(`/sessions/${session}/outputs`).then(setData).catch(report); }, [session, kind]);
  const open: OpenFile = (path, how = {}) => {
    if (path && openCode && !how.reveal && !how.system && !how.app && !opaqueFile.test(path)) return openCode(path);
    void api(`/sessions/${session}/open`, "POST", { path, reveal: how.reveal, app: how.app }).catch(report);
  };
  if (!data) return <p className="menu-hint">{say("正在读取…")}</p>;
  const list = kind === "files" ? data.files.filter(({ path }) => !isScratch(path)) : data.figures;
  return <div className="workspace-outputs">
    {!list.length ? <p className="menu-hint">{kind === "files" ? say("这个会话还没有交付文件。") : say("这个会话还没有生成图片。")}</p>
      : kind === "files" ? <FileRows files={list.map(({ path }) => path)} session={session} cwd={data.cwd} open={open} />
      : <div className="figure-grid">{list.map(({ path }) => <ImageAttachment key={path} src={fileUrl(session, path)} name={path.split("/").pop() ?? path} />)}</div>}
    <button type="button" className="workspace-folder" title={data.cwd ?? say("这个会话的工作目录")} onClick={() => open(undefined)}><Icon name="folderOpen" size={14} />{say("在访达中打开工作目录")}</button>
    {own?.files ? <button type="button" className="workspace-folder" onClick={() => void api(`/sessions/${session}/folder`, "POST", { action: "show" }).catch(report)}><Icon name="folder" size={14} />{say("在访达中显示会话文件")}</button> : null}
    {own?.tmp?.files ? <button type="button" className="workspace-folder" title={say("移到废纸篓")} onClick={() => void clean(own.tmp!.bytes).catch(report)}><Icon name="trash" size={14} />{say("清理中间文件（{size}）", { size: sizeText(own.tmp.bytes) })}</button> : null}
  </div>;
}

/** The gear view: each tier's runtime and model, changed in place (the settings panel shows the same). */
function TierQuickEdit({ runtimes, report, unavailable }: { runtimes: RuntimeInfo[]; report: (error: unknown) => void; unavailable: Data["tiers"] }) {
  const [delegation, setDelegation] = useState<DelegationSettings>();
  useEffect(() => { void api<{ delegation: DelegationSettings }>("/settings").then(({ delegation }) => setDelegation(delegation)).catch(report); }, []);
  if (!delegation) return null;
  async function change(id: string, patch: { runtimeId?: string; model?: string }) {
    const next = { ...delegation!, tiers: delegation!.tiers.map((tier) => tier.id === id ? { ...tier, ...patch, ...(patch.runtimeId && { model: undefined, effort: undefined }) } : tier) };
    setDelegation(next);
    try { await api("/settings", "PATCH", { delegation: next }); } catch (error) { report(error); }
  }
  return <div className="activity-tiers">
    {delegation.tiers.map((tier) => {
      const models = runtimes.find(({ id }) => id === tier.runtimeId)?.options.find(({ category }) => category === "model" || category === "model_config")?.options ?? [];
      const until = unavailable.find(({ id }) => id === tier.id)?.unavailableUntil;
      return <label key={tier.id}><span>{builtIn(tier.name)}{runtimes.find(({ id }) => id === tier.runtimeId)?.installed === false ? say(" · 未安装") : until ? say(" · 暂时不可用") : ""}</span>
        <select value={tier.runtimeId} onChange={(event) => void change(tier.id, { runtimeId: event.target.value })}>
          {runtimes.map(({ id, label, installed }) => <option key={id} value={id}>{label}{installed === false ? say("（未安装）") : ""}</option>)}
        </select>
        <select value={tier.model ?? ""} onChange={(event) => void change(tier.id, { model: event.target.value || undefined })}>
          <option value="">{say("默认模型")}</option>
          {models.map(({ value, name }) => <option key={value} value={value}>{name}</option>)}
        </select>
      </label>;
    })}
    <p className="menu-hint">{say("改动影响之后的下派，和设置里的“下派”一致。")}</p>
  </div>;
}
