// What dictation can end with besides light tidying (dictation.ts). They are kept and edited in the library of specs, but
// in a file of their own: they say how the user's words are to be put, and no agent ever gets them as instructions.
import type { Spec } from "./specs.js";

/** There from the start, to use, change or delete; without a date until the user changes them. */
export const defaultPolishes: Spec[] = [
  { id: "polish-expert", kind: "polish", name: "专业提示词", updatedAt: "", text: `换成专业名词和概念，把每条需求说清楚，写成给 AI 助手的提示词：

- 口语的说法换成准确的专业名词或概念，例如“弹出来的那个小窗口”写成“模态对话框（modal）”，“一卡一卡的”写成“掉帧”。拿不准指哪个概念时，保留原来的说法
- 每条需求说清三件事：对象是什么，现在怎样，想要怎样。没说到的不补
- 需求多于一条时分点列出，顺序照说话的先后
- 直接、简洁，去掉铺垫和客套` },
  { id: "polish-outline", kind: "polish", name: "分条列清楚", updatedAt: "", text: `理出目标、要求和限制，用词基本照原话：

- 先用一句话写出要做什么
- 再分点写具体要求，一点一件事
- 说到的限制、不要做的事和验收办法，放在最后
- 没说到的部分不写，也不留空标题` },
  { id: "polish-english", kind: "polish", name: "英文提示词", updatedAt: "", text: `用自然、准确的英文写成给 AI 助手的提示词：

- 专业名词用英文里通行的说法
- 代码、文件名、命令和界面上的中文文字保留原样
- 句子简短直接，需求多于一条时分点列出` },
];
