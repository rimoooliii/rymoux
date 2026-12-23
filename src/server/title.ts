import type { Message, SessionMeta } from "./types.js";

// Apply the same short subject-first form to streamed titles, quoted requests and worker goals.
export function titleFrom(text: string): string {
  // A passage quoted from the code column is what the question is about, not its subject.
  text = text.replace(/^> `[^`\n]+`(?: 第 [\d–]+ 行：|:[\d–]+)\n(?:>.*(?:\n|$))*/gm, "");
  // A web address names nothing: it is left out, and names the conversation (site first) only when there is nothing else.
  const site = /https?:\/\/(?:www\.)?([^\s/?#:\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]+)/i.exec(text)?.[1];
  const named = site ? titleFrom(text.replace(/<?https?:\/\/[^\s<>()\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]+>?/gi, " ")) : undefined;
  if (site) return named || [...site + " 网页"].slice(0, 16).join("").trim();
  const line = text.replace(/^\s*>+\s?/gm, "").replace(/^#d\d+\s*·\s*/, "").trim().split(/[\n。！？]/u).find(s => /[\p{L}\p{N}]/u.test(s))?.trim() ?? "";
  const subject = line.replace(/^(?:请问|请你|请|你(?=总结|解释|介绍|分析|整理|翻译|讲解|说明|看看)|帮我|麻烦你?|能不能|能否|可不可以|我想知道|我想|我要|如何|怎样|怎么|为什么|什么是|关于|给我|详细地?|简要地?|重新|独立(?=核对|验证|检查)|以下|一下|这[段个条份]|\s)+/u, "")
    .replace(/^(?!计算[机物数]|分析力学|研究生|生成函数|证明论|设计模式|搜索引擎)(推导|证明|解释|介绍|总结|实现|修复|改进|讨论|比较|求解|分析|检查|核对|核验|验证|计算|翻译|优化|查找|编写|整理|研究|阅读|生成|绘制|设计|审查|搜索|解决|查看|写出|讲解|说明)(?:一下|以下|这[段个条份]|关于|\s)*([^，；]+)(?:[，；].*)?$/u, "$2$1")
    .replace(/^(?:please\s+)?(?:explain|prove|derive|review|check|fix|summarize|compare|analyze|implement)\s+(?:the\s+)?/i, "");
  const plain = subject.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_~#<>$\\]/g, "").replace(/\s+/g, " ").trim()
    .replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, "");
  if (!plain) return "";
  // In a language of longer words a name needs more room, ends at a word, and takes no Chinese before it.
  if (!/[\u3400-\u9fff]/.test(plain)) return plain.length <= 40 ? plain : plain.slice(0, 41).replace(/\s+\S*$/, "").slice(0, 40);
  const title = /^(?:我[们想要]|你[能看帮]|它的|这[是里种样]|那[是里种样]|是否|如果|把|将|让|可以|需要|先[看做]|再[看做]|is |what |how |why |can )/iu.test(plain) ? "问题讨论 · " + plain
    : /^(?:\d|[=+−])/u.test(plain) ? "公式 · " + plain : plain;
  return [...title].slice(0, 16).join("").trim();
}

export function historyTitle(messages: Message[]) {
  const first = messages.find(m => !m.superseded && m.role === "user" && m.origin !== "delegation") ?? messages.find(m => !m.superseded);
  if (!first) return "新会话";
  return titleFrom(first.content) || titleFrom(first.attachments?.[0]?.name ?? "") || "新会话";
}

export function displayTitle(meta: SessionMeta, first?: string) {
  if (meta.titleLocked && !(meta.worker && meta.title.startsWith("#" + meta.worker.item + " · "))) return meta.title;
  const source = /^(?:新会话|新对话|侧栏会话|https?:\/\/|请独立核对下面的内容|只核对以下公式这一步|Review only this step of the formula)/.test(meta.title) && first ? first : meta.title;
  return titleFrom(source) || "新会话";
}
