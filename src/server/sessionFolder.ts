// Where a conversation keeps its own material: rymoux-files/<date>-<first 6 of its id>/ in its working folder, with
// uploads/, figures/, output/ and tmp/ made when needed; side conversations use their main one's. rymoux-files/shared/
// holds what the whole project uses. The path is settled once, before the first turn, and never follows the title: old
// messages and the agents' own sessions keep pointing at it. Conversations from before (without a `folder`) stay as they
// were.
import { mkdir, readdir, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { filesRoot, sharedFolder } from "./codeFiles.js";
import type { Store } from "./store.js";
import type { SessionMeta } from "./types.js";

export { filesRoot, sharedFolder };
const two = (value: number) => String(value).padStart(2, "0");
const nameFor = (meta: SessionMeta, now = new Date()) => `${filesRoot}/${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${meta.id.slice(0, 6)}`;

/** The folder a session uses, or undefined for one from before. */
export async function folderOf(store: Store, meta: SessionMeta) {
  return meta.parentId ? (await store.get(meta.parentId))?.folder : meta.folder;
}
/** Settles the folder of a conversation that has not begun; `meta` itself is changed, and saved. */
export async function settleFolder(store: Store, meta: SessionMeta) {
  const main = meta.parentId ? await store.get(meta.parentId) : meta;
  if (!main || main.folder || main.replyRules || (await store.messages(main.id, true)).length) return main?.folder;
  main.folder = nameFor(main);
  await store.save(main);
  return main.folder;
}

/** Keeps the conversations' folders out of project-wide searches and of Git's status, while a search in one of them, or
 * in shared/, still works ("*" would hide them from that too). In place before the first file: an agent may commit all it sees. */
export async function guardFolders(root: string) {
  const folder = join(root, filesRoot);
  await mkdir(folder, { recursive: true });
  for (const [name, text] of [[".ignore", "/*/\n!/shared/\n"], [".gitignore", "/*/\n/.gitignore\n/.ignore\n"]]) {
    await writeFile(join(folder, name), text, { flag: "wx" }).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
  }
}

/** Takes the rules away again when there is nothing for them to guard. */
export async function unguardFolders(root: string) {
  const folder = join(root, filesRoot);
  if ((await readdir(folder).catch(() => [""])).some((name) => name !== ".ignore" && name !== ".gitignore")) return;
  for (const name of [".ignore", ".gitignore"]) await rm(join(folder, name), { force: true });
  await rmdir(folder);
}

/** Whether a file made during a turn can be this conversation's delivery: not another conversation's, nor uploaded,
 * shared or intermediate. */
export function ownFile(path: string, folder?: string) {
  if (path !== filesRoot && !path.startsWith(filesRoot + "/")) return true;
  if (!folder || !path.startsWith(folder + "/")) return false;
  return !/^(?:uploads|tmp)(?:\/|$)/.test(path.slice(folder.length + 1));
}
/** Another conversation's file: not shown among this one's results. */
export const othersFile = (path: string, folder?: string) => path.startsWith(filesRoot + "/") && !path.startsWith(sharedFolder + "/") && !(folder && path.startsWith(folder + "/"));

export async function sizeOf(folder: string): Promise<{ files: number; bytes: number }> {
  let files = 0, bytes = 0;
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) { const inside = await sizeOf(path); files += inside.files; bytes += inside.bytes; }
    else { files++; bytes += entry.isFile() ? await stat(path).then(({ size }) => size, () => 0) : 0; }
  }
  return { files, bytes };
}

/** For the agent, at the very end of its instructions, so that what comes before stays the same for every conversation. */
export function folderGuide(folder: string, project: boolean) {
  return ["文件放哪里（项目的 AGENTS.md 另有规定时，以它为准）：",
    project && "- 项目里的其他文件会用到它，或者用户指定了位置：放在项目原来的地方。",
    project && "- 用户要你写的程序（脚本、模块、测试和它们的配置）属于项目：按项目现有的结构放，没有现成的结构就放在工作目录最外层。程序运行时生成的图和数据放在程序旁边的 results/，代码里不要写本会话文件夹的路径。",
    (project ? "- 其余的都" : "- 生成的文件都") + "放进本会话的文件夹，路径见下。讲解用的图和画图脚本放 figures/，交付给用户的文件放 output/，编译产物、渲染检查、临时脚本等中间文件放 tmp/，需要时自己建子文件夹。用户上传的在 uploads/，不要改动。",
    project && "- 项目最外层的 figures/、output/、tmp/、attachments/ 由用户自己决定怎么用：除了更新项目文件已经在引用的内容，用户没有指定就不要新建这些文件夹，也不要往里放东西。",
    "- 即使某个技能或工具的说明让你用 output/、tmp/（例如 output/pdf、tmp/pdfs），也改放本会话文件夹里的对应位置。",
    project && `- 需要讲义、参考资料时，先看 ${sharedFolder}/。用户说某份资料以后都要用，就复制到那里；已有同名而内容不同的文件时换个名字，不要覆盖。`,
    project && `- ${filesRoot}/ 里其他会话的文件夹，用户提到时才读。`,
    `本会话的文件夹：${folder}/（相对于工作目录）。在回复里引用这里的图片和文件时，写从工作目录开始的完整相对路径，例如 ![说明](${folder}/figures/文件名.svg)。`,
  ].filter(Boolean).join("\n");
}
