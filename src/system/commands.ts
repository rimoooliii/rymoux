import type { Label } from "../i18n/index.js";

export const commands = [
  ["palette", "Ctrl+/", "操作面板"],
  ["focusList", "Ctrl+1", "前往会话列表"],
  ["focusMain", "Ctrl+2", "前往主会话"],
  ["focusCode", "Ctrl+3", "前往代码栏"],
  ["focusSide", "Ctrl+4", "前往协作侧栏"],
  ["previous", "Ctrl+Alt+↑", "上一个会话"],
  ["next", "Ctrl+Alt+↓", "下一个会话"],
  ["search", "Ctrl+K", "搜索全部对话"],
  ["find", "Ctrl+F", "在当前栏查找"],
  ["new", "Ctrl+N", "新会话"],
  ["settings", "Ctrl+,", "设置"],
  ["compose", "Ctrl+L", "回到输入框"],
  ["attach", "Ctrl+U", "添加附件"],
  ["model", "Ctrl+Shift+I", "选择模型与推理强度"],
  ["up", "Ctrl+↑", "上一条消息"],
  ["down", "Ctrl+↓", "下一条消息"],
  ["sky", "Ctrl+Shift+B", "只看星云"],
  ["sidebar", "Ctrl+B", "展开或收起会话列表"],
  ["code", "Ctrl+J", "展开或收起代码栏"],
  ["main", "Ctrl+Shift+J", "展开或收起主会话"],
  ["side", "Ctrl+Shift+A", "展开或收起协作侧栏"],
  ["sideChat", "Ctrl+;", "新建侧栏对话"],
  ["history", "Ctrl+Shift+H", "侧栏会话历史"],
  ["changes", "Ctrl+Shift+D", "文件改动"],
  ["terminal", "Ctrl+`", "终端"],
  ["tree", "Ctrl+O", "展开或收起文件列表"],
  ["run", "Ctrl+R", "运行或停止"],
  ["preview", "Ctrl+Shift+V", "切换预览与源码"],
  ["prevTab", "Ctrl+Alt+←", "上一个标签"],
  ["nextTab", "Ctrl+Alt+→", "下一个标签"],
  ["close", "Ctrl+W", "关闭当前标签"],
  ["closeCode", "Ctrl+Alt+W", "关闭代码标签"],
  ["closeSide", "Ctrl+Shift+W", "关闭侧栏标签"],
  ["blank", "Ctrl+T", "新建代码标签"],
] as const satisfies readonly (readonly [string, string, Label])[];
export type Command = typeof commands[number][0];
const keys = new Map<string, Command>(commands.map(([id, keys]) => [keys,id]));
const special = new Map([["ArrowLeft","←"],["ArrowRight","→"],["ArrowUp","↑"],["ArrowDown","↓"],["Backquote","`"],["Slash","/"],["Semicolon",";"],["Comma",","]]);
export function commandFor(event: Pick<KeyboardEvent,"code"|"key"|"ctrlKey"|"altKey"|"metaKey"|"shiftKey">) {
  if (!event.ctrlKey || event.metaKey) return;
  const key = special.get(event.code) ?? special.get(event.key) ?? event.key.toUpperCase();
  return keys.get("Ctrl+" + (event.altKey ? "Alt+" : "") + (event.shiftKey ? "Shift+" : "") + key);
}
