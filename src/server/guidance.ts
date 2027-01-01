// What Rymoux tells an agent on its own account, all of it, besides the user's message. Every sentence takes some of the
// attention the message needs, so: only what the agent cannot know by itself and what may concern the next reply; once;
// short. What only matters when something happens is said then, by the tool that is used (see delegateText.ts). A test
// (ux26.test.ts) holds the whole to a length: to add something, make something else shorter or later.
import { createHash } from "node:crypto";
import { sharedFolder } from "./codeFiles.js";

/** The parts, by the name an agent hears when one no longer holds. Each is sent once to an agent's session, and again only
 * when it has changed. */
export type Part = readonly [name: string, text: string];
export interface Situation {
  academic: boolean; figures: boolean; proactive: boolean; ink: boolean; layers: boolean; language: boolean;
  /** The conversation's own folder, and whether it lies in a project. `writes`: the agent may change files. */
  folder?: string; project: boolean; writes: boolean;
  tiers?: string; manner?: string; role: string; specs: string[];
}

const formulas = "公式：行内 $…$，独立 $$…$$。逐行编号用 align* 或单独的行间公式，不在 aligned 里写 \\tag。表格里不写 |，用 \\lvert \\rvert、\\langle \\rangle。";
const academicStyle = "讲解理论和推导时按学术正文写：信息密度高，少用标题和单句段落，不说套话，不重复总结。短式子放行内，只把重要结论、长式和关键推导单独成行，连续推导放进一个 aligned。写全符号定义、关键步骤的依据、成立条件和物理解释，沿用用户的符号，分清严格结论、近似和直觉。";
const drawing = "讲解中值得画的内容（过程、几何、曲线、结构、数据对比）主动画图，放在对应的位置。";
const formats = "图片能在对话里直接显示。示意图直接写 ```svg 代码块（背景透明，不画外框，文字不压线），流程图用 ```mermaid；要精确的图用 matplotlib 或 TikZ 生成 SVG，再用 ![说明](路径) 引用。";
const marks = "可以用 :key[重点结论]、:term[新术语]、:ok[已核对的结果]、:warn[易错点或条件] 标出三四处短语，标题、表头和代码里不用。";
const layers = "回答较长（约 600 字以上）或有多步推导时，要分层写：每个要点先用一句完整的话说出结论，支撑它的推导、验算、代码和长表格放进折叠块，折叠块不嵌套：\n:::detail[这一步得出了什么，一句话]\n细节\n:::\n只读折叠块外的文字也要能看懂；最终公式、决定和要用户回答的问题写在外面。";
// Agents' own find/ls/rg over the home folder made macOS ask Rymoux for Desktop, Downloads, Photos and more (TCC log, 2026-12-13/14).
const work = "只在工作目录里查找文件；目录以外只访问用户给出的路径，别处会让系统弹出隐私授权。代码位置写成 `相对路径:行号`。重算时覆盖原来的结果文件。缺库时先说明，装进项目自己的环境。可能输出很长的命令（测试、构建、编译）前面加 rx，例如 rx npm test。";
const memory = "用户提到以前聊过的内容时，用 search_history、read_history 查原文，注明出处；查不到就直说。用户明确要求以后都照做时，在回复末尾单独一行写 :remember[约定]，由用户决定是否记下。“规范”指规范库里的，用 list_specs、read_spec、save_spec。";
const delegating = "要读很多、结论却很短，材料不在你上下文里，结果又能核对的活，可以用 delegate 派给 worker 并行做。";
const spoken = "用用户消息的语言回复，标题也一样。";

/** Where files go; the folder's name comes last, so that what is before it is the same for every conversation. */
export const places = (folder: string, project: boolean) => [
  project ? "文件：用户要的程序和项目会用到的文件，放在项目里原来的地方（没有现成结构就放最外层），运行结果放程序旁边的 results/；其余生成的放会话自己的文件夹：" : "文件：生成的文件放会话自己的文件夹：",
  "figures/ 放图和画图脚本，output/ 放交付的文件，tmp/ 放中间文件；uploads/ 是用户上传的，不要改。技能说明里的 output/、tmp/ 也指这里。",
  project && "不要在项目最外层新建 figures/、output/、tmp/。共用资料在 " + sharedFolder + "/，用户说以后都要用的也复制进去，不覆盖同名文件；其他会话的文件夹，用户提到才读。AGENTS.md 另有规定时以它为准。",
  "\n本会话的文件夹：" + folder + "/。引用时写从工作目录开始的完整路径，代码里不写这个路径。",
].filter(Boolean).join("");

/** What holds for a conversation now. */
export function parts(now: Situation): Part[] {
  const all: [string, string | false | undefined][] = [
    ["公式", formulas], ["学术正文", now.academic && academicStyle],
    // Conversations from before they had a folder of their own keep their figures where they are.
    ["画图", now.figures && [now.academic && now.proactive && drawing, formats, !now.folder && "生成的图放 figures/out/。"].filter(Boolean).join("")],
    ["颜色标记", now.ink && marks], ["分层", now.layers && layers], ["做事", work], ["以前的会话", memory],
    ["下派", now.tiers && delegating + now.tiers], ["语言", now.language && spoken], ["行文", now.manner], ["角色", now.role],
    ["规范", now.specs.length > 0 && "以下规范对这个会话有效，回答时遵守：\n" + now.specs.join("\n")],
    ["文件位置", now.writes && now.folder && places(now.folder, now.project)],
  ];
  return all.filter((part): part is [string, string] => Boolean(part[1]));
}
export const written = (list: Part[]) => list.map(([, text]) => text).join("\n");
/** What an agent's session has been told, to be kept with it. */
export const told = (list: Part[]): Record<string, string> => Object.fromEntries(list.map(([name, text]) => [name, createHash("sha256").update(text).digest("hex").slice(0, 12)]));
/** For an agent's session that goes on: the parts that are new or have changed, and which no longer hold. */
export function news(list: Part[], before: Record<string, string> | undefined) {
  // One from before 0.6.6 was told everything in other words.
  if (!before) return "从这一轮起按以下要求回复，以前给过的要求不再适用：\n" + written(list);
  const now = told(list), changed = list.filter(([name]) => now[name] !== before[name]), gone = Object.keys(before).filter((name) => !now[name]);
  return [changed.length > 0 && "以下要求有更新，其余不变：\n" + written(changed), gone.length > 0 && "这些要求不再适用：" + gone.join("、")].filter(Boolean).join("\n");
}

const naming = "标题 6–12 字，最多 16 个字符，用具体主题开头，按材料本身的内容起名（例：康普顿散射截面推导），不用动词、问句、网址或文件名。";
/** Goes out with the first message, and once more when the subject is known. */
export const titleGuidance = "回复的第一行单独写 RYMOUX_TITLE: 标题，换行再写正文；只有这一次，不要漏。" + naming + "要先打开材料才知道主题时，看完后、正文之前再单独写这一行。";
export const retitleGuidance = (title: string) => "回复的第一行单独写 RYMOUX_TITLE: 标题，换行再写正文；只有这一次，不要漏。这个会话现在叫「" + title + "」，按到目前为止的整段对话重新起名，已经准确就照写。" + naming;
