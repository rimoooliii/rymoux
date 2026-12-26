// What the agents changed on disk, reviewed like a pull request: a file list, each file opening into its diff.
// Scope is the whole working state (against HEAD, or against the worktree's starting commit), or one turn.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "./api.js";
import { changeCodeFolders } from "./codeLink.js";
import { pageSystem } from "../system/page.js";
import { Icon } from "./Icon.js";
import { askConfirm } from "./ui.js";
import type { UserEdit } from "../server/types.js";
import { type Label, inLanguage, say } from "../i18n/index.js";
import { sayWith } from "./language.js";

export interface ChangedFile {
  path: string; previousPath?: string; status: "added" | "modified" | "deleted" | "renamed" | "untracked";
  additions: number | null; deletions: number | null;
}
export interface ChangeSummary { kind: "worktree" | "checkout" | "none"; branch?: string; ahead?: number; behind?: number; files: ChangedFile[] }

const statusMark: Record<ChangedFile["status"], [string, Label]> = {
  added: ["A", "新增"], modified: ["M", "修改"], deleted: ["D", "删除"], renamed: ["R", "重命名"], untracked: ["U", "未跟踪"],
};

type Line = { kind: "add" | "del" | "ctx" | "hunk" | "note"; text: string; old?: number; new?: number };
/** Unified diff → display lines; the file headers before the first hunk are dropped. */
export function parsePatch(patch: string): Line[] {
  const lines: Line[] = [];
  let old = 0, now = 0, inHunk = false;
  for (const raw of patch.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
    if (hunk) { old = Number(hunk[1]); now = Number(hunk[2]); inHunk = true; lines.push({ kind: "hunk", text: hunk[3].trim() }); continue; }
    if (!inHunk) continue;
    if (raw.startsWith("+")) lines.push({ kind: "add", text: raw.slice(1), new: now++ });
    else if (raw.startsWith("-")) lines.push({ kind: "del", text: raw.slice(1), old: old++ });
    else if (raw.startsWith("\\")) lines.push({ kind: "note", text: say("文件末尾没有换行") });
    else if (raw.startsWith(" ")) lines.push({ kind: "ctx", text: raw.slice(1), old: old++, new: now++ });
  }
  return lines;
}

/** Under a user message: the hand edits that went with it. */
export function EditNote({ edits }: { edits: UserEdit[] }) {
  const names = [...new Set(edits.map(({ path }) => path.slice(path.lastIndexOf("/") + 1)))];
  return <details className="spec-note edit-note">
    <summary title={say("AI 会知道这些是你改的")}><Icon name="edit" size={13} /><span>{say("附上你的改动：{value}{count}", { value: names.slice(0, 3).join(say("、")), count: names.length > 3 ? say(" 等 {count} 个文件", { count: names.length }) : "" })}</span><Icon name="chevron" size={12} /></summary>
    <div className="edit-note-body">{edits.map((edit, index) => <div key={index}><p>{edit.undo ? say("撤回了 {path}", { path: edit.path }) : edit.path}</p>{edit.patch ? <DiffLines lines={parsePatch(edit.patch)} /> : <p>{pageSystem.command ? say("未附上差异，AI 会重新读取这个文件。") : say("改动较多，AI 会重新读取这个文件。")}</p>}</div>)}</div>
  </details>;
}
const DiffLines = ({ lines }: { lines: Line[] }) => <>{lines.map((line, index) => line.kind === "hunk"
  ? <div key={index} className="diff-hunk" role="row">{line.text || "…"}</div>
  : <div key={index} className={"diff-line " + line.kind} role="row">
    <span className="diff-no" aria-hidden="true">{line.old ?? ""}</span>
    <span className="diff-no" aria-hidden="true">{line.new ?? ""}</span>
    <span className="diff-sign" aria-hidden="true">{line.kind === "add" ? "+" : line.kind === "del" ? "−" : ""}</span>
    <code>{line.text || " "}</code>
  </div>)}</>;

const shownLines = 1500;
function FileDiff({ base, file, query }: { base: string; file: ChangedFile; query: string }) {
  const [patch, setPatch] = useState<Line[] | "binary" | string>();
  const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true;
    fetch(`/api${base}/changes/patch?path=${encodeURIComponent(file.path)}${query}`).then(async (response) => {
      const type = response.headers.get("Content-Type") ?? "";
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? say("读取改动失败"));
      const result = type.includes("json") ? await response.json() as { binary?: boolean } : await response.text();
      if (live) setPatch(typeof result === "string" ? parsePatch(result) : "binary");
    }).catch((reason: Error) => { if (live) setPatch(reason.message); });
    return () => { live = false; };
  }, [base, file.path, query]);
  if (patch === undefined) return <div className="diff-note">{say("正在读取…")}</div>;
  if (patch === "binary") return <div className="diff-note">{say("二进制文件，不显示内容")}</div>;
  if (typeof patch === "string") return <div className="diff-note error">{patch}</div>;
  if (!patch.length) return <div className="diff-note">{say("没有文本差异")}</div>;
  const visible = all ? patch : patch.slice(0, shownLines);
  return <div className="diff" role="table" aria-label={say("{path} 的改动", { path: file.path })}>
    <DiffLines lines={visible} />
    {!all && patch.length > shownLines && <button type="button" className="diff-more" onClick={() => setAll(true)}>{say("显示其余 {count} 行", { count: patch.length - shownLines })}</button>}
  </div>;
}

function Counts({ file }: { file: ChangedFile }) {
  if (file.additions === null || file.deletions === null) return <span className="change-counts">{say("二进制")}</span>;
  return <span className="change-counts">{file.additions > 0 && <b className="plus">+{file.additions}</b>}{file.deletions > 0 && <b className="minus">−{file.deletions}</b>}</span>;
}

export function ChangesPanel({ sessionId, message, repoRoot, header, hide, onRemoved }: {
  sessionId: string; message?: string; repoRoot?: string; header: ReactNode; hide: () => void; onRemoved?: () => void;
}) {
  const base = "/sessions/" + sessionId;
  const query = message ? "&message=" + encodeURIComponent(message) : "";
  const [summary, setSummary] = useState<ChangeSummary & { version: number } | string>();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [version, setVersion] = useState(0);
  const [note, setNote] = useState("");
  useEffect(() => {
    let live = true;
    api<ChangeSummary>(base + "/changes" + (message ? "?message=" + encodeURIComponent(message) : ""))
      .then((next) => { if (!live) return; setSummary({ ...next, version }); if (next.files.length <= 3) setOpen(new Set(next.files.map(({ path }) => path))); })
      .catch((reason: Error) => { if (live) setSummary(reason.message); });
    return () => { live = false; };
  }, [base, message, version]);
  const totals = useMemo(() => typeof summary === "object" ? summary.files.reduce((sum, file) =>
    ({ additions: sum.additions + (file.additions ?? 0), deletions: sum.deletions + (file.deletions ?? 0) }), { additions: 0, deletions: 0 }) : undefined, [summary]);
  const toggle = (path: string) => setOpen((current) => { const next = new Set(current); if (next.has(path)) next.delete(path); else next.add(path); return next; });

  async function remove(branch: string) {
    if (!await askConfirm({ title: say("移除工作树？"), message: say("删除工作树目录，保留分支 {branch} 和其中的全部提交。之后会话回到原仓库目录。", { branch }), confirm: say("移除") })) return;
    async function removeTree() {
      const response = await fetch(`/api${base}/worktree/remove`, { method: "POST" });
      const result = await response.json().catch(() => ({})) as { error?: string; status?: { changes: { path: string }[]; ignored: string[] } };
      if (response.ok) return true;
      const files = [...(result.status?.changes ?? []).map(({ path }) => path), ...(result.status?.ignored ?? [])];
      const message = (result.error ?? say("移除失败")) + (files.length ? say("：{value}{count}。请先提交或清理。", { value: files.slice(0, 6).join(say("、")), count: (files.length > 6 ? say(" 等 {count} 项", { count: files.length }) : "") }) : "");
      if (pageSystem.command) throw new Error(message);
      setNote(message);
      return false;
    }
    if (pageSystem.command) {
      try { await changeCodeFolders([sessionId], removeTree); }
      catch (error) { setNote(error instanceof Error ? error.message : String(error)); return; }
    } else if (!await removeTree()) return;
    setNote(""); onRemoved?.(); setVersion((value) => value + 1);
  }
  // "restore:2": everything changed in the working folder since the 2nd delegation began; restoring needs a confirmation.
  const batch = message?.startsWith("restore:") ? Number(message.slice("restore:".length)) : undefined;
  async function restoreBatch() {
    if (typeof summary !== "object" || !await askConfirm({ title: say("恢复到开工前？"), message: say("把这 {count} 个文件恢复到这次下派开工前的样子，包括期间其他人做的改动。现在的内容会先备份到 Rymoux 的数据目录。", { count: summary.files.length }), confirm: say("恢复") })) return;
    try {
      const result = await api<{ files: string[]; backup: string }>(`/delegations/${sessionId}/batch/${batch}/restore`, "POST");
      setNote(say("已恢复 {count} 个文件，原内容备份在 {backup}", { count: result.files.length, backup: result.backup }));
      setVersion((value) => value + 1);
    } catch (error) { setNote((error as Error).message); }
  }
  const mergeCommand = typeof summary === "object" && summary.branch ? (repoRoot ? `git -C "${repoRoot}" merge ${summary.branch}` : `git merge ${summary.branch}`) : "";

  return <main className="main side-session changes-pane">
    <header className="pane-header">
      <div className="pane-lead">{header}</div>
      <div className="pane-actions">
        <button type="button" className="icon-button" aria-label={say("刷新改动")} title={say("刷新")} onClick={() => setVersion((value) => value + 1)}><Icon name="retry" size={15} /></button>
        <button type="button" className="icon-button" aria-label={say("隐藏侧栏")} title={say("隐藏侧栏")} onClick={hide}><Icon name="side" /></button>
      </div>
    </header>
    <div className="scroller changes-scroller">
      {summary === undefined ? <p className="changes-empty">{say("正在读取改动…")}</p>
        : typeof summary === "string" ? <p className="changes-empty error">{inLanguage(summary)}</p>
        : <>
          <div className="changes-head">
            <h2>{batch !== undefined ? say("这次下派开工后的改动") : message ? say("这一轮的改动") : summary.kind === "worktree" ? say("工作树的改动") : say("未提交的改动")}</h2>
            <p>
              {summary.kind === "none" ? say("工作目录不在 Git 仓库中，无法列出改动。") : !summary.files.length ? say("没有改动。") :
                <>{say("{count} 个文件", { count: summary.files.length })}{totals && <> · <b className="plus">+{totals.additions}</b> <b className="minus">−{totals.deletions}</b></>}</>}
              {summary.kind === "worktree" && summary.branch && <> · {summary.ahead ? sayWith("分支 {branch}，领先 {ahead} 个提交", { branch: <code>{summary.branch}</code>, ahead: summary.ahead }) : sayWith("分支 {branch}", { branch: <code>{summary.branch}</code> })}</>}
            </p>
          </div>
          <ul className="change-list">
            {summary.files.map((file) => {
              const expanded = open.has(file.path);
              const slash = file.path.lastIndexOf("/");
              const [mark, label] = statusMark[file.status];
              return <li key={file.path} className={expanded ? "open" : undefined}>
                <button type="button" className="change-row" aria-expanded={expanded} onClick={() => toggle(file.path)}>
                  <Icon name={expanded ? "chevron" : "chevronRight"} size={13} />
                  <span className={"change-status " + file.status} title={say(label)}>{mark}</span>
                  <span className="change-path" title={file.previousPath ? file.previousPath + " → " + file.path : file.path}>
                    {slash >= 0 && <span className="change-dir">{file.path.slice(0, slash + 1)}</span>}{file.path.slice(slash + 1)}
                  </span>
                  <Counts file={file} />
                </button>
                {expanded && <FileDiff key={pageSystem.command ? summary.version : undefined} base={base} file={file} query={query} />}
              </li>;
            })}
          </ul>
          {batch !== undefined && <div className="changes-foot">
            <p>{say("恢复会把上面的文件改回这次下派开工前的样子（只限当前工作目录）。分支、暂存区和提交不变。")}</p>
            <div className="changes-actions">
              <button type="button" className="button" disabled={!summary.files.length} onClick={() => void restoreBatch()}><Icon name="history" size={14} />{say("恢复到开工前…")}</button>
            </div>
            {note && <p className="changes-note" role="status">{inLanguage(note)}</p>}
          </div>}
          {summary.kind === "worktree" && summary.branch && !message && <div className="changes-foot">
            <p>{sayWith("这个会话在独立工作树中工作，原目录没有改动。确认无误后，在原仓库合并分支 {branch}。", { branch: <code>{summary.branch}</code> })}</p>
            <div className="changes-actions">
              <button type="button" className="button" onClick={() => void navigator.clipboard?.writeText(mergeCommand).then(() => setNote(say("已复制：{mergeCommand}", { mergeCommand }))).catch(() => setNote(mergeCommand))}>
                <Icon name="copy" size={14} />{say("复制合并命令")}</button>
              <button type="button" className="button" onClick={() => void remove(summary.branch!)}><Icon name="trash" size={14} />{say("移除工作树…")}</button>
            </div>
            {note && <p className="changes-note" role="status">{inLanguage(note)}</p>}
          </div>}
        </>}
    </div>
  </main>;
}
