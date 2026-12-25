import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import type { ProjectDisplay, SessionSummary } from "../server/types.js";
import { Icon } from "./Icon.js";
import { RunMark, type RunState } from "./RunMark.js";
import { ContextMenu, MenuItem, MenuLabel, MenuSeparator } from "./ui.js";
import { api } from "./api.js";
import { say, titled } from "../i18n/index.js";

export type SidebarProject = ProjectDisplay & { path: string };
export function collectProjects(sessions: SessionSummary[], metadata: Record<string, ProjectDisplay>): SidebarProject[] {
  const paths = new Set([...Object.keys(metadata), ...sessions.filter(({ empty }) => !empty).map(({ projectPath }) => projectPath).filter((path): path is string => Boolean(path))]);
  return [...paths].map((path) => ({ path, ...metadata[path] ?? {
    name: path.split("/").filter(Boolean).at(-1) ?? "/", order: Number.MAX_SAFE_INTEGER, collapsed: false,
  } })).sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || a.order - b.order || a.name.localeCompare(b.name));
}

export interface SidebarActions {
  open: (id: string) => void;
  openSide: (parent: string, id: string) => void;
  create: (path: string) => void;
  createProject: () => void;
  project: (path: string, change: Partial<ProjectDisplay>) => void;
  memory: (project: SidebarProject) => void;
  renameProject: (project: SidebarProject) => void;
  folder: (action: "path" | "open" | "move" | "detach" | "trash" | "delete", item: SidebarProject | SessionSummary) => void;
  pin: (session: SessionSummary) => void;
  rename: (session: SessionSummary) => void;
  move: (session: SessionSummary, path: string) => void;
  /** Shows the conversation's own folder in the Finder. */
  showFiles: (session: SessionSummary) => void;
  remove: (session: SessionSummary) => void;
}

type Menu = { x: number; y: number } & ({ session: SessionSummary } | { project: SidebarProject });

export function ProjectList({ projects, sessions, selected, searching, actions, runState, runNote, sideMatches, parents, activeSide }: {
  sideMatches: SessionSummary[]; parents: SessionSummary[]; activeSide?: string;
  projects: SidebarProject[]; sessions: SessionSummary[]; selected?: string; searching: boolean; actions: SidebarActions;
  runState?: (id: string) => RunState | undefined;
  /** Extra words for a running session's mark, such as how many workers it has delegated to. */
  runNote?: (id: string) => string | undefined;
}) {
  const [menu, setMenu] = useState<Menu>();
  // A project known only from its sessions has no saved switch: ask the server what applies when its menu opens.
  const [academic, setAcademic] = useState<Record<string, boolean>>({});
  const menuProject = menu && "project" in menu ? menu.project : undefined;
  useEffect(() => {
    if (!menuProject || menuProject.academicWriting !== undefined) return;
    const path = menuProject.path;
    void api<{ academicWriting: boolean }>("/project?cwd=" + encodeURIComponent(path)).then(({ academicWriting }) => setAcademic((current) => ({ ...current, [path]: academicWriting }))).catch(() => undefined);
  }, [menuProject?.path]);
  const [foldedResults, setFoldedResults] = useState(new Set<string>());
  useEffect(() => { if (!searching) setFoldedResults(new Set()); }, [searching]);
  const expanded = (project: SidebarProject) => searching ? !foldedResults.has(project.path) : !project.collapsed;
  function toggle(project: SidebarProject) {
    if (!searching) return actions.project(project.path, { collapsed: !project.collapsed });
    setFoldedResults(previous => {
      const next = new Set(previous);
      if (next.has(project.path)) next.delete(project.path);
      else next.add(project.path);
      return next;
    });
  }
  const visible = sessions.filter((session) => !session.empty || session.id === selected);
  const pinned = visible.filter(({ pinned }) => pinned);
  const rest = visible.filter(({ pinned }) => !pinned);
  const loose = rest.filter(({ projectPath }) => !projectPath || !projects.some(({ path }) => path === projectPath));
  const at = (event: MouseEvent) => {
    event.preventDefault();
    if (event.type === "contextmenu") return { x: event.clientX, y: event.clientY };
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: box.left, y: box.bottom + 4 };
  };
  const row = (session: SessionSummary, nested = false) => { const state = runState?.(session.id); return <div key={session.id}
    className={"nav-row session" + (selected === session.id ? " selected" : "") + (nested ? " nested" : "") + (state ? " has-state" : "") + (state === "done" ? " unread" : "") + (menu && "session" in menu && menu.session.id === session.id ? " menu-open" : "")}
    onContextMenu={(event) => setMenu({ ...at(event), session })}>
    <button type="button" className="nav-main" title={titled(session.title)} onClick={() => actions.open(session.id)}>
      {session.pinned && !nested && <span className="nav-icon"><Icon name="pin" size={14} /></span>}
      <span className="nav-label">{titled(session.title)}</span>
      <RunMark state={state} note={state === "done" ? undefined : runNote?.(session.id)} />
    </button>
    <button type="button" className="nav-more" aria-label={say("{title} 的操作", { title: titled(session.title) })} onClick={(event) => setMenu({ ...at(event), session })}><Icon name="dots" size={15} /></button>
  </div>; };
  const section = (title: string, children: ReactNode, action?: ReactNode) => <section className="nav-section">
    <div className="nav-heading"><span>{title}</span>{action}</div>{children}
  </section>;

  const folderMenu = (item: SidebarProject | SessionSummary) => {
    const path = "path" in item ? item.path : item.cwd;
    return <>
      <MenuSeparator />
      {"path" in item && <MenuItem icon="plus" label={say("添加项目文件夹…")} onSelect={actions.createProject} />}
      <MenuItem icon="folder" label={path ? say("更换文件夹…") : say("选择或新建文件夹…")} onSelect={() => actions.folder("move", item)} />
      {path && <>
        <MenuItem icon="info" label={say("查看文件夹路径…")} onSelect={() => actions.folder("path", item)} />
        <MenuItem icon="folderOpen" label={say("在访达中显示目录")} onSelect={() => actions.folder("open", item)} />
        <MenuItem icon="move" label={say("解除文件夹关联…")} onSelect={() => actions.folder("detach", item)} />
        <MenuItem icon="trash" danger label={say("将文件夹移到废纸篓…")} onSelect={() => actions.folder("trash", item)} />
      </>}
    </>;
  };
  return <nav className="session-list" aria-label={say("会话")}>
    {pinned.length > 0 && section(say("置顶"), pinned.map((session) => row(session)))}
    {section(say("项目"), <>
      {projects.map((project) => {
        const entries = rest.filter(({ projectPath }) => projectPath === project.path);
        if (searching && !entries.length) return null;
        const open = expanded(project);
        return <div className="project" key={project.path}>
          <div className={"nav-row project-row" + (menu && "project" in menu && menu.project.path === project.path ? " menu-open" : "")}
            onContextMenu={(event) => setMenu({ ...at(event), project })}>
            <button type="button" className="nav-main" aria-expanded={open} title={project.path}
              onClick={() => toggle(project)}>
              <span className="nav-icon folder"><Icon name={open ? "folderOpen" : "folder"} size={15} /></span>
              <span className="nav-label">{project.name}</span>
              {project.pinned && <span className="nav-badge"><Icon name="pin" size={12} /></span>}
            </button>
            <button type="button" className="nav-more" aria-label={say("在 {name} 中新建会话", { name: project.name })} title={say("在此新建会话")} onClick={() => actions.create(project.path)}><Icon name="plus" size={15} /></button>
            <button type="button" className="nav-more" aria-label={say("{name} 项目操作", { name: project.name })} onClick={(event) => setMenu({ ...at(event), project })}><Icon name="dots" size={15} /></button>
          </div>
          {open && entries.map((session) => row(session, true))}
          {open && !entries.length && !searching && <p className="nav-empty">{say("还没有会话")}</p>}
        </div>;
      })}
      {!projects.length && <button type="button" className="nav-row nav-hint" onClick={actions.createProject}><Icon name="plus" size={15} />{say("添加项目文件夹")}</button>}
    </>, <button type="button" className="nav-add" title={say("新建项目")} aria-label={say("新建项目")} onClick={actions.createProject}><Icon name="plus" size={15} /></button>)}
    {loose.length > 0 && section(say("未分组"), loose.map((session) => row(session)))}
    {searching && sideMatches.length > 0 && section(say("协作侧栏"), sideMatches.map(side => {
      const parent = parents.find(s => s.id === side.parentId);
      if (!parent) return null;
      const label = titled(side.title) + " · " + titled(parent.title);
      return <div key={side.id} className={"nav-row session" + (side.id === activeSide ? " selected" : "")}>
        <button type="button" className="nav-main" title={label} onClick={() => actions.openSide(parent.id, side.id)}>
          <span className="nav-icon"><Icon name="side" size={14} /></span>
          <span className="nav-label">{label}</span><RunMark state={runState?.(side.id)} />
        </button>
      </div>;
    }))}
    {searching && !visible.length && !sideMatches.length && <p className="nav-empty">{say("没有匹配的会话")}</p>}

    {menu && <ContextMenu x={menu.x} y={menu.y} close={() => setMenu(undefined)}>
      {"session" in menu ? <>
        <MenuItem icon={menu.session.pinned ? "unpin" : "pin"} label={menu.session.pinned ? say("取消置顶") : say("置顶")} onSelect={() => actions.pin(menu.session)} />
        <MenuItem icon="edit" label={say("重命名")} onSelect={() => actions.rename(menu.session)} />
        {menu.session.folder && <MenuItem icon="folderOpen" label={say("在访达中显示会话文件")} onSelect={() => actions.showFiles(menu.session)} />}
        {folderMenu(menu.session)}
        {projects.length > 0 && <>
          <MenuSeparator /><MenuLabel>{say("移到项目")}</MenuLabel>
          {projects.map((project) => <MenuItem key={project.path} icon="move" label={project.name} checked={menu.session.projectPath === project.path}
            onSelect={() => { if (menu.session.projectPath !== project.path) actions.move(menu.session, project.path); }} />)}
        </>}
        <MenuSeparator />
        <MenuItem icon="trash" label={say("删除会话…")} danger onSelect={() => actions.remove(menu.session)} />
      </> : <>
        <MenuItem icon="edits" label={say("项目记忆…")} onSelect={() => actions.memory(menu.project)} />
        <MenuItem icon="compose" label={say("在此新建会话")} onSelect={() => actions.create(menu.project.path)} />
        <MenuItem icon={menu.project.pinned ? "unpin" : "pin"} label={menu.project.pinned ? say("取消置顶") : say("置顶项目")}
          onSelect={() => actions.project(menu.project.path, { pinned: !menu.project.pinned })} />
        <MenuItem icon="edit" label={say("重命名")} onSelect={() => actions.renameProject(menu.project)} />
        <MenuItem label={say("学术写作要求")} description={say("学术正文、物理解释、公式推导和主动作图；对之后的新会话生效")}
          checked={(menu.project.academicWriting ?? academic[menu.project.path]) !== false}
          onSelect={() => actions.project(menu.project.path, { academicWriting: (menu.project.academicWriting ?? academic[menu.project.path]) === false })} />
        <MenuItem icon={expanded(menu.project) ? "folder" : "folderOpen"} label={expanded(menu.project) ? say("折叠") : say("展开")}
          onSelect={() => toggle(menu.project)} />
        {folderMenu(menu.project)}
        <MenuSeparator />
        <MenuItem icon="trash" label={say("删除项目…")} danger onSelect={() => actions.folder("delete", menu.project)} />
      </>}
    </ContextMenu>}
  </nav>;
}
