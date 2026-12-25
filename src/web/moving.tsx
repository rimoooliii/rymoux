// Before a conversation moves to another folder: what goes with it, and which files it mentions stay behind.
import { api } from "./api.js";
import { askConfirm } from "./ui.js";
import { say } from "../i18n/index.js";

export interface MovePreview { files: number; bytes: number; left: string[] }
export const sizeText = (bytes: number) => bytes < 1000 ? bytes + " B" : bytes < 1e6 ? Math.round(bytes / 1000) + " KB" : bytes < 1e9 ? (bytes / 1e6).toFixed(1) + " MB" : (bytes / 1e9).toFixed(1) + " GB";

export function MoveNote({ preview: { files, bytes, left } }: { preview: MovePreview }) {
  return <>
    {files > 0 && <div>{say("会话的 {count} 个文件（{size}）会一起移过去。", { count: files, size: sizeText(bytes) })}</div>}
    {left.length > 0 && <div>{say("对话里提到的这些文件留在原处，不会跟过去：")}<span className="undo-files">{left.join("\n")}</span></div>}
  </>;
}
export const movePreview = (session: string, cwd: string) => api<MovePreview>(`/sessions/${session}/move?cwd=${encodeURIComponent(cwd)}`);
/** Asks only when something moves or stays behind. */
export async function confirmMove(session: string, cwd: string) {
  const preview = await movePreview(session, cwd);
  return !preview.files && !preview.left.length || askConfirm({ title: say("移动会话？"), message: <MoveNote preview={preview} />, confirm: say("移动") });
}
