// Project memory (MEM1): the originals are kept and searched when needed, nothing is summarised in advance. The panel
// shows and edits AGENTS.md and opens the files under memory/ with the system's apps.
import { useEffect, useState, useRef } from "react";
import type { MemoryView } from "../server/memory.js";
import { api } from "./api.js";
import { useFocusInside } from "./keyboard.js";
import { Icon } from "./Icon.js";
import type { SidebarProject } from "./ProjectList.js";
import { askConfirm } from "./ui.js";
import { inLanguage, say } from "../i18n/index.js";

const load = (path: string) => api<MemoryView>("/projects/memory?path=" + encodeURIComponent(path));

export function MemoryPanel({ project, close }: {
  project: SidebarProject; close: () => void;
}) {
  const { path } = project;
  const [view, setView] = useState<MemoryView>();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const rules = view?.files.find(f => f.name === "AGENTS.md");
  const others = view?.files.filter(f => f.name !== "AGENTS.md") ?? [];
  const dirty = text !== (rules?.text ?? "");

  async function run(work: () => Promise<void>) {
    setBusy(true); setError(""); setNotice("");
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function reload() {
    const result = await load(path);
    setView(result); setText(result.files.find(f => f.name === "AGENTS.md")?.text ?? "");
  }
  useEffect(() => { void run(reload); }, [path]);
  async function dismiss() {
    if (busy) return;
    if (dirty && !await askConfirm({ title: say("放弃未保存的 AGENTS.md 编辑？"), message: path, danger: true, confirm: say("放弃编辑") })) return;
    close();
  }
  async function save() {
    if (!await askConfirm({ title: rules ? say("保存 AGENTS.md？") : say("创建 AGENTS.md？"), message: say("{path}/AGENTS.md · 内容将影响项目 Agent 指令。", { path }), confirm: say("保存") })) return;
    await run(async () => {
      await api("/projects/memory", "POST", { path, action: "save", name: "AGENTS.md", hash: rules?.hash ?? null, text });
      window.dispatchEvent(new CustomEvent("rymoux:memory", { detail: path }));
      await reload();
      setNotice(say("已保存"));
    });
  }
  const box = useRef<HTMLElement>(null);
  useFocusInside(true, box, true);
  return <div className="modal" onMouseDown={e => { if (e.target === e.currentTarget) void dismiss(); }}
    onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); void dismiss(); } }}>
    <section ref={box} className="settings-panel memory-panel" role="dialog" aria-modal="true" aria-label={say("项目记忆")}>
      <header><h2>{say("项目记忆 · {name}", { name: project.name })}</h2><button className="icon-button" aria-label={say("关闭项目记忆")} onClick={() => void dismiss()}><Icon name="close" /></button></header>
      <small>{path}</small>
      <small>{say("原文全部保留，不预先总结。你提到以前讨论过的内容时，模型会搜索会话原文并注明出处；需要长期遵守的约定，从回复里的“记下”追加到 AGENTS.md 的“## 约定”。")}</small>
      {error && <p className="error" role="alert">{inLanguage(error)}</p>}
      {view && <>
        <label>AGENTS.md{dirty && say(" · 未保存")}<textarea aria-label="AGENTS.md" value={text} disabled={busy} spellCheck={false} onChange={e => setText(e.target.value)} /></label>
        <div className="actions credential-actions">
          <span role="status">{busy ? say("处理中…") : notice || say("{count} 字符", { count: text.length })}</span>
          {dirty && <button disabled={busy} onClick={() => setText(rules?.text ?? "")}>{say("取消")}</button>}
          <button className="primary" disabled={busy || !dirty} onClick={() => void save()}>{say("保存")}</button>
        </div>
        <h3>{say("memory/ 下的文件")}</h3>
        {others.length ? <ul className="approvals">{others.map(f => <li key={f.name}>
          <span><strong>{f.name}</strong><small>{say("{count} 字符", { count: f.text.length })}</small></span>
          <button type="button" disabled={busy} onClick={() => void run(() => api("/projects/memory/open", "POST", { path, name: f.name }))}>{say("打开")}</button>
        </li>)}</ul> : <p className="tier-note">{say("memory/ 下没有文件。")}</p>}
      </>}
    </section>
  </div>;
}
