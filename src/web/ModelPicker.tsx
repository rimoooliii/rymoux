import type { ConfigOption, Role, SessionKind } from "../server/types.js";
import { effectiveMode, modeChoices, modeOption } from "../server/modes.js";
import type { RuntimeInfo } from "./api.js";
import { Icon, type IconName } from "./Icon.js";
import { Dropdown, MenuItem, MenuLabel, MenuSeparator } from "./ui.js";
import { builtIn, inLanguage, say } from "../i18n/index.js";

export type ModelChoices = Record<string, string | boolean>;
export const modelOption = (runtime?: RuntimeInfo) => runtime?.options.find(({ category }) => category === "model" || category === "model_config");
export const runtimeColor = (id?: string) => ({ claude: "#d97757", codex: "#6b6a66", google: "#4c8df6", deepseek: "#6a5cf0", dsh: "#6a5cf0" } as Record<string, string>)[id ?? ""] ?? "#a19e96";

export function modelName(runtimes: RuntimeInfo[], runtimeId?: string, model?: string) {
  const runtime = runtimes.find(({ id }) => id === runtimeId);
  const name = modelOption(runtime)?.options?.find(({ value }) => value === model)?.name;
  if (name) return name;
  if (!model || model === "default") return undefined;
  return model.replace(/^gpt-/i, "GPT-").replace(/-([a-z])/g, (_, letter: string) => " " + letter.toUpperCase());
}

const current = (option: ConfigOption, choices: ModelChoices) => choices[option.id] ?? option.currentValue;

/** Agent + model + reasoning effort in one menu. */
export function ModelMenu({ runtimes, runtimeId, choices, disabled, select, setOption, freshNative, setFreshNative }: {
  runtimes: RuntimeInfo[]; runtimeId: string; choices: ModelChoices; disabled: boolean;
  select: (runtimeId: string, model?: { id: string; value: string }) => void;
  setOption: (id: string, value: string | boolean) => void;
  freshNative?: boolean; setFreshNative?: (enabled: boolean) => void;
}) {
  const runtime = runtimes.find(({ id }) => id === runtimeId);
  const model = modelOption(runtime);
  const active = model?.options?.find(({ value }) => value === String(current(model, choices)));
  const effort = active?.reasoning ?? runtime?.options.find(({ category }) => category === "thought_level");
  const effortName = effort?.options?.find(({ value }) => value === String(current(effort, choices)))?.name;
  const extras = runtime?.options.filter(({ category }) => category === "speed") ?? [];
  return <Dropdown label={say("选择 Agent 与模型")} title={say("Agent 与模型")} className="pill model-pill" panelClass="model-menu" placement="up-end" disabled={disabled}
    trigger={<><span className="agent-dot" style={{ background: runtimeColor(runtimeId) }} /><span className="pill-agent">{runtime?.label ?? say("选择 Agent")}</span>
      {active && <span className="pill-model">{active.name}</span>}{effortName && <small>{effortName}</small>}<Icon name="chevron" size={13} /></>}>
    {() => <>
      <MenuLabel>Agent</MenuLabel>
      {runtimes.map((item) => <MenuItem key={item.id} label={<><span className="agent-dot" style={{ background: runtimeColor(item.id) }} />{item.label}</>}
        description={item.available ? undefined : inLanguage(item.reason)} checked={item.id === runtimeId} onSelect={() => select(item.id)} />)}
      {model?.options?.length ? <><MenuSeparator /><MenuLabel>{say("模型")}</MenuLabel>
        {model.options.map(({ value, name, reasoning }) => <MenuItem key={value} label={name} keep={Boolean(reasoning)} checked={value === active?.value}
          onSelect={() => {
            select(runtimeId, { id: model.id, value });
            if (reasoning) requestAnimationFrame(() => document.querySelector('.model-menu [role="radiogroup"]')?.scrollIntoView({ block: "nearest" }));
          }} />)}</> : null}
      {effort?.options?.length ? <><MenuSeparator /><MenuLabel>{say("推理强度")}</MenuLabel>
        <div className="segmented" role="radiogroup" aria-label={say("推理强度")}>{effort.options.map(({ value, name }) =>
          <button type="button" key={value} role="radio" aria-checked={value === String(current(effort, choices))} onClick={() => setOption(effort.id, value)}>{name}</button>)}</div></> : null}
      {extras.map((option) => option.type === "boolean"
        ? <MenuItem key={option.id} keep label={inLanguage(option.name)} checked={Boolean(current(option, choices))} onSelect={() => setOption(option.id, !current(option, choices))} />
        : <div key={option.id}><MenuSeparator /><MenuLabel>{inLanguage(option.name)}</MenuLabel>
          <div className="segmented">{option.options?.map(({ value, name }) => <button type="button" key={value} aria-checked={value === String(current(option, choices))}
            role="radio" onClick={() => setOption(option.id, value)}>{name}</button>)}</div></div>)}
      {setFreshNative && <><MenuSeparator /><MenuLabel>{say("CLI 会话")}</MenuLabel>
        <div className="segmented" role="radiogroup" aria-label={say("CLI 会话")}>
          <button type="button" role="radio" aria-checked={!freshNative} onClick={() => setFreshNative(false)}>{say("继续上次")}</button>
          <button type="button" role="radio" aria-checked={Boolean(freshNative)} onClick={() => setFreshNative(true)}>{say("新开会话")}</button>
        </div>
        <p className="menu-hint">{freshNative ? say("下一轮新开 {value} 的会话，用交接单带上之前的对话。", { value: runtime?.label ?? "Agent" }) : say("沿用 {value} 上次的会话和缓存，只补发新消息。", { value: runtime?.label ?? "Agent" })}</p></>}
    </>}
  </Dropdown>;
}

const modeIcons: Record<number, IconName> = { 0: "readOnly", 1: "manual", 2: "edits", 3: "auto" };

/** Permission mode (read-only / manual / auto…), from whatever the runtime reports. */
export function ModeMenu({ runtime, choices, kind, disabled, setOption }: {
  runtime?: RuntimeInfo; choices: ModelChoices; kind: SessionKind; disabled: boolean; setOption: (id: string, value: string) => void;
}) {
  const option = modeOption(runtime?.options);
  if (!option) return null;
  const modes = modeChoices(option);
  const value = effectiveMode(runtime?.options, choices, kind, runtime?.readOnlyMode);
  const selected = modes.find((mode) => mode.value === value);
  return <Dropdown label={say("权限模式")} title={inLanguage(selected?.description)} className={"pill mode-pill level-" + (selected?.level ?? 9)} panelClass="mode-menu" placement="up-start" disabled={disabled}
    trigger={<><Icon name={modeIcons[selected?.level ?? 1] ?? "shield"} size={15} /><span>{inLanguage(selected?.label) ?? say("权限")}</span><Icon name="chevron" size={13} /></>}>
    {() => <>
      <MenuLabel>{say("权限模式 · {label}", { label: runtime?.label ?? "" })}</MenuLabel>
      {modes.map((mode) => <MenuItem key={mode.value} icon={modeIcons[mode.level] ?? "shield"} label={inLanguage(mode.label)} description={inLanguage(mode.description)}
        checked={mode.value === value} onSelect={() => setOption(option.id, mode.value)} />)}
    </>}
  </Dropdown>;
}

export function RoleMenu({ roles, projectRoles, value, disabled, select, manage }: {
  roles: Role[]; projectRoles: Role[]; value: string; disabled: boolean; select: (id: string) => void; manage: () => void;
}) {
  const role = [...projectRoles, ...roles].find(({ id }) => id === value);
  return <Dropdown label={say("角色")} title={say("角色")} className="pill role-pill" panelClass="role-menu" placement="up-start" disabled={disabled}
    trigger={<><Icon name="persona" size={15} /><span>{role ? builtIn(role.name) : say("角色")}</span><Icon name="chevron" size={13} /></>}>
    {() => <>
      <MenuLabel>{say("角色")}</MenuLabel>
      {roles.map((item) => <MenuItem key={item.id} label={builtIn(item.name)} checked={item.id === value} onSelect={() => select(item.id)} />)}
      {projectRoles.length > 0 && <><MenuSeparator /><MenuLabel>{say("项目角色")}</MenuLabel>
        {projectRoles.map((item) => <MenuItem key={item.id} label={item.name} checked={item.id === value} onSelect={() => select(item.id)} />)}</>}
      <MenuSeparator />
      <MenuItem icon="gear" label={say("管理角色…")} onSelect={manage} />
    </>}
  </Dropdown>;
}
