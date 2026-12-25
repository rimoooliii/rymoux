import { useEffect, useState } from "react";
import type { Settings } from "../server/types.js";
import { Icon } from "./Icon.js";
import { api, type RuntimeInfo, type Status } from "./api.js";
import { desktopHandlers } from "./desktop.js";
import { DelegationSection } from "./DelegationSettings.js";
import { readPreference, writePreference, type Appearance, type Density, type Typography } from "./preferences.js";
import { type Label, inLanguage, say, sayKnown } from "../i18n/index.js";
import { chooseLanguage, languageChoice, sayWith, type LanguageChoice } from "./language.js";

type Values = Pick<Settings, "activeRuntimeId" | "debugProtocolLog" | "handoff" | "proactiveFigures" | "autoApproveFigures" | "inkColors" | "layeredReplies">;
const budgets: Record<string, Label> = { recentTurns: "最近完整轮次", maxChars: "交接字符上限", memoryMaxChars: "记忆字符上限" };
type RuntimeCheck = { id: string; state: "connected" | "signed-out" | "missing" | "unknown"; hint?: string; commands?: string[] };
// The panel in tabs: what is changed often first, the rest one click away.
type Tab = "general" | "replies" | "delegation" | "runtimes" | "advanced";
const tabs: [Tab, Label][] = [["general", "常规"], ["replies", "回复"], ["delegation", "下派"], ["runtimes", "运行时@@分栏"], ["advanced", "高级"]];
const stateLabel: Record<RuntimeCheck["state"], Label> = { connected: "已连接", "signed-out": "未登录", missing: "未安装", unknown: "无法确认" };

export function SettingsPanel({ initialTab, desktopVersion, contact, runtimes, busy, close, refresh, report }: {
  initialTab: Tab; desktopVersion?: string; contact?: Status["contact"]; runtimes: RuntimeInfo[]; busy: boolean; close: () => void; refresh: () => Promise<void>; report: (error: unknown) => void;
}) {
  const [settings, setSettings] = useState<Values>();
  const [tab, setTab] = useState<(typeof tabs)[number][0]>(initialTab);
  const [deepSeekKey, setDeepSeekKey] = useState("");
  const [hasDeepSeekKey, setHasDeepSeekKey] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [keyError, setKeyError] = useState("");
  const [typography, setTypography] = useState<Typography>(() => readPreference("typography") === "interface" ? "interface" : "book");
  const [spoken, setSpoken] = useState(languageChoice);
  const [appearance, setAppearance] = useState<Appearance>(() => (readPreference("appearance") as Appearance | null) ?? "system");
  const [size, setSize] = useState(() => readPreference("textSize") ?? "standard");
  const [density, setDensity] = useState<Density>(() => readPreference("density") === "compact" ? "compact" : "comfortable");
  const [codeLayout, setCodeLayout] = useState(() => readPreference("codeLayout") ?? "column");
  const [checks, setChecks] = useState<RuntimeCheck[]>();
  const [exporting, setExporting] = useState(false);
  const [changingFigures, setChangingFigures] = useState(false);
  const keychain = runtimes.some(entry => entry.id === "deepseek") ? desktopHandlers()?.deepseekKey : undefined;
  const companion = desktopHandlers()?.companion;
  const [mya, setMya] = useState<boolean>();
  useEffect(() => {
    void companion?.postMessage("status").then(setMya).catch(report);
    const changed = (event: Event) => setMya((event as CustomEvent<boolean>).detail);
    window.addEventListener("rymoux:companion", changed);
    return () => window.removeEventListener("rymoux:companion", changed);
  }, []);
  // GET /settings carries every setting (tiers and MCP approvals too); the advanced form sends back only what it changed.
  const [loaded, setLoaded] = useState<Values>();
  useEffect(() => { void api<Values>("/settings").then((values) => { setSettings(values); setLoaded(values); }).catch(report); }, []);
  async function checkRuntimes() {
    setChecks(undefined);
    try { setChecks(await api<RuntimeCheck[]>("/runtime-check")); }
    catch (reason) { setChecks([]); report(reason); }
  }
  useEffect(() => { void checkRuntimes(); }, []);
  useEffect(() => {
    void keychain?.postMessage("status").then(setHasDeepSeekKey).catch((reason) => setKeyError(String(reason)));
  }, []);
  async function updateKey(key: string | null) {
    if (!keychain || busy || savingKey) return;
    setSavingKey(true);
    setKeyError("");
    try {
      setHasDeepSeekKey(await keychain.postMessage({ key }));
      setDeepSeekKey("");
      await refresh();
      void checkRuntimes();
    } catch (reason) { setKeyError(String(reason)); }
    finally { setSavingKey(false); }
  }
  async function exportDiagnostics() {
    setExporting(true);
    try {
      const response = await fetch("/api/diagnostics");
      if (!response.ok) throw new Error(say("导出诊断信息失败"));
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await response.blob());
      link.download = say("Rymoux 诊断信息.txt");
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 0);
    } catch (reason) { report(reason); }
    finally { setExporting(false); }
  }
  if (!settings) return null;
  return <section className="settings-panel tabbed" aria-label={say("设置")}>
    <header><h2>{say("设置")}{desktopVersion && <small className="desktop-version">{desktopVersion}</small>}</h2><button type="button" className="icon-button" aria-label={say("关闭")} onClick={close}><Icon name="close" /></button></header>
    <div className="segmented settings-tabs" role="tablist" aria-label={say("设置分栏")}>
      {tabs.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} aria-checked={tab === id} onClick={() => setTab(id)}>{say(label)}</button>)}
    </div>
    <div className="settings-body" key={tab}>
    {tab === "general" && <>
    <div className="appearance-controls">
    <label>{say("语言 / Language")}<select value={spoken} onChange={(event) => { const value = event.target.value as LanguageChoice; setSpoken(value); chooseLanguage(value); }}>
      <option value="system">{say("跟随系统")}</option><option value="zh">简体中文</option><option value="en">English</option></select></label>
    <label>{say("外观")}<select value={appearance} onChange={(event) => {
      const value = event.target.value as Appearance;
      setAppearance(value); writePreference("appearance", value);
    }}><option value="system">{say("跟随系统")}</option><option value="light">{say("浅色")}</option><option value="dark">{say("深色")}</option></select></label>
    <label>{say("正文字体")}<select value={typography} onChange={(event) => {
      const value = event.target.value as Typography;
      setTypography(value);
      writePreference("typography", value);
    }}><option value="book">{say("书籍风")}</option><option value="interface">{say("界面风")}</option></select></label>
    <label>{say("正文字号")}<select value={size} onChange={(event) => {
      setSize(event.target.value); writePreference("textSize", event.target.value);
    }}><option value="small">{say("小")}</option><option value="standard">{say("标准")}</option><option value="large">{say("大")}</option></select></label>
    <label>{say("排版密度")}<select value={density} onChange={(event) => {
      const value = event.target.value as Density;
      setDensity(value); writePreference("density", value);
    }}><option value="comfortable">{say("舒适")}</option><option value="compact">{say("紧凑")}</option></select></label>
    <label>{say("代码的位置")}<select value={codeLayout} onChange={(event) => {
      setCodeLayout(event.target.value); writePreference("codeLayout", event.target.value);
      window.dispatchEvent(new Event("rymoux:code-layout"));
    }}><option value="column">{say("对话和侧栏之间")}</option><option value="side">{say("侧栏里")}</option></select></label>
    </div>
    </>}
    {tab === "replies" && <>
    <label className="checkbox"><input type="checkbox" role="switch" checked={settings.proactiveFigures ?? true} disabled={busy || changingFigures}
      onChange={(event) => {
        const proactiveFigures = event.target.checked;
        setChangingFigures(true);
        void api("/settings", "PATCH", { proactiveFigures }).then(() => setSettings((current) => current && { ...current, proactiveFigures }))
          .catch(report).finally(() => setChangingFigures(false));
      }} /><span>{say("主动配图")}<small>{say("讲解物理过程、能带、相图等内容时让模型主动画图")}</small></span></label>
    <label className="checkbox"><input type="checkbox" role="switch" checked={settings.autoApproveFigures ?? true} disabled={busy || changingFigures}
      onChange={(event) => {
        const autoApproveFigures = event.target.checked;
        setChangingFigures(true);
        void api("/settings", "PATCH", { autoApproveFigures }).then(() => setSettings((current) => current && { ...current, autoApproveFigures }))
          .catch(report).finally(() => setChangingFigures(false));
      }} /><span>{say("作图免确认")}<small>{say("写入 figures/ 下的图，或用 Python、LaTeX 处理其中的文件时，不再逐次询问")}</small></span></label>
    <label className="checkbox"><input type="checkbox" role="switch" checked={settings.inkColors ?? true} disabled={busy || changingFigures}
      onChange={(event) => {
        const inkColors = event.target.checked;
        setChangingFigures(true);
        void api("/settings", "PATCH", { inkColors }).then(() => setSettings((current) => current && { ...current, inkColors }))
          .catch(report).finally(() => setChangingFigures(false));
      }} /><span>{say("色彩标注")}<small>{sayWith("让模型用少量颜色区分{key}、{term}、{ok}和{warn}", { key: <b className="ink ink-key">{say("重点")}</b>, term: <b className="ink ink-term">{say("术语")}</b>, ok: <b className="ink ink-ok">{say("成立的结论")}</b>, warn: <b className="ink ink-warn">{say("注意事项")}</b> })}</small></span></label>
    <label className="checkbox"><input type="checkbox" role="switch" checked={settings.layeredReplies ?? true} disabled={busy || changingFigures}
      onChange={(event) => {
        const layeredReplies = event.target.checked;
        setChangingFigures(true);
        void api("/settings", "PATCH", { layeredReplies }).then(() => setSettings((current) => current && { ...current, layeredReplies }))
          .catch(report).finally(() => setChangingFigures(false));
      }} /><span>{say("长回答分层显示")}<small>{say("长回答先列出每一步的结论，推导和计算折叠起来，需要时点开")}</small></span></label>
    </>}
    {tab === "general" && <>
    {companion && mya !== undefined && <label className="checkbox"><input type="checkbox" role="switch" checked={mya}
      onChange={(event) => { void companion.postMessage(event.target.checked).then(setMya).catch(report); }} />
      <span>{say("桌面伴随 Mya")}<small>{say("在桌面上陪你，随会话状态变化。拖动移动，捏合或滚动缩放，右键查看更多选项")}</small></span></label>}
    {keychain && <form className="deepseek-settings" onSubmit={(event) => {
      event.preventDefault();
      if (deepSeekKey.trim()) void updateKey(deepSeekKey.trim());
    }}>
      <label>DeepSeek API Key
        <input type="password" value={deepSeekKey} autoComplete="off" spellCheck={false}
          placeholder={hasDeepSeekKey ? say("输入新的密钥以替换") : say("粘贴 DeepSeek API Key")}
          onChange={(event) => setDeepSeekKey(event.target.value)} />
      </label>
      <div className="actions credential-actions">
        <span role="status">{hasDeepSeekKey ? say("已存入 macOS 钥匙串") : say("保存到 macOS 钥匙串")}</span>
        {hasDeepSeekKey && <button type="button" disabled={busy || savingKey} onClick={() => void updateKey(null)}>{say("清除密钥")}</button>}
        <button type="submit" disabled={busy || savingKey || !deepSeekKey.trim()}>{say("保存密钥")}</button>
      </div>
      {keyError && <p className="notice error" role="alert">{inLanguage(keyError)}</p>}
    </form>}
    </>}
    {tab === "delegation" && <DelegationSection runtimes={runtimes} report={report} />}
    {tab === "runtimes" && <>
    <ul className="runtime-checks">{runtimes.map((entry) => {
      const check = checks?.find(({ id }) => id === entry.id);
      const stored = entry.id === "deepseek" && hasDeepSeekKey && check?.state === "signed-out";
      return <li key={entry.id}><strong>{entry.label}</strong><span>{stored ? say("已配置，首轮发送时验证") : check ? say(stateLabel[check.state]) : checks ? say("无法确认") : say("检测中…")}</span>
        {entry.unsandboxed && <small>{say("在这个系统上没有沙盒：它执行的命令能访问你能访问的一切。请留意每次的确认，不要用自动模式处理不信任的内容。")}</small>}{!stored && check?.hint && <small>{inLanguage(check.hint)}</small>}{!stored && check?.commands?.map((command) => <small key={command}><code>{command}</code></small>)}</li>;
    })}</ul>
    <div className="actions"><button type="button" onClick={() => { void checkRuntimes(); void refresh().catch(report); }}>{say("重新检测")}</button></div>
    </>}
    {tab === "advanced" && <form className="advanced-settings" onSubmit={(event) => {
      event.preventDefault();
      const keys = ["activeRuntimeId", "handoff", "debugProtocolLog"] as const;
      const changed = Object.fromEntries(keys.filter((key) => JSON.stringify(settings[key]) !== JSON.stringify(loaded?.[key])).map((key) => [key, settings[key]]));
      void (Object.keys(changed).length ? api("/settings", "PATCH", changed) : Promise.resolve()).then(refresh).then(close).catch(report);
    }}>
      <label>{say("新会话默认 Runtime")}<select value={settings.activeRuntimeId} onChange={(event) => setSettings({ ...settings, activeRuntimeId: event.target.value })}>
          {runtimes.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
        </select>
      </label>
      {Object.entries(budgets).map(([name, label]) => {
        const key = name as keyof Values["handoff"];
        return <label key={key}>{say(label)}<input type="number" min="0" value={settings.handoff[key]}
          onChange={(event) => setSettings({ ...settings, handoff: { ...settings.handoff, [key]: Number(event.target.value) } })} /></label>;
      })}
      <label className="checkbox"><input type="checkbox" checked={settings.debugProtocolLog}
        onChange={(event) => setSettings({ ...settings, debugProtocolLog: event.target.checked })} />{say("协议调试日志（可能含对话和文件内容）")}</label>
      <div className="actions"><button type="button" disabled={exporting} title={say("版本、系统、各 CLI 的状态和最近的错误；不含对话内容")} onClick={() => void exportDiagnostics()}>{say("导出诊断信息")}</button>
        <button className="primary" type="submit">{say("保存设置")}</button></div>
      {contact && <p className="tier-note">{say("联系作者 / 提交 bug：")}<a style={{ color: "inherit" }} href={"mailto:" + contact.mail + "?subject=" + encodeURIComponent(say("Rymoux Demo 反馈")) + "&body=" +
        encodeURIComponent(say("遇到的问题：\n\n当时在做什么：\n\n（请附上“导出诊断信息”生成的文件）\n{version}\n", { version: contact.version }))}>{contact.mail}</a>{say("。请先点“导出诊断信息”，把生成的文件附在邮件里。")}</p>}
    </form>}
    </div>
  </section>;
}
