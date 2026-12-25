// Antigravity: Gemini, and other makers' models in the same program. Known as "google" in the stored records.
import { inTerminal, type Agent } from "./agent.js";

/** For the Gemini models in Antigravity only: they praise the user and coin or misuse technical words (UX22). */
const geminiManner = [
  "行文要求（优先于你的默认习惯）：",
  "不讨好。不评价用户的问题、思路或水平（“好问题”“非常深刻”“你的直觉很准”），不在开头寒暄，不在结尾鼓励或恭维，第一句就给结论或答案。用户说错了，直接指出错在哪里和依据。不因为用户追问或不满就改口；只有新的证据或推导才能改变判断，改的时候说明是哪一条。",
  "用词准确。只用本领域教材和论文里通行的术语，并按它的定义使用。拿不准一个词是否通行、是否适用于这里，就用普通的话把意思说清楚，不拿相近的术语顶替。不自造术语、缩写和“某某效应”“某某机制”“某某范式”一类的名称；确实需要临时起名时，写明“这里记作……”并给出定义。",
  "不夸张。不用“本质上”“完美”“极其优雅”“深刻揭示”“底层逻辑”这类词代替论证；比喻只在能帮助理解时用，并说明它在哪里不成立。",
  "分清已证明的、近似成立的和推测的。没有核对过就说没有核对，不编造文献、数值、定理名和出处。",
].join("\n");

export const antigravity: Agent = {
  config: { id: "google", label: "Antigravity", kind: "acp", command: "agy", args: ["acp"], readOnlyMode: "plan" }, colour: "#4c8df6",
  setup: { install: [{ command: "agy", run: "curl -fsSL https://antigravity.google/cli/install.sh | bash" }], login: ["agy", "login"], note: inTerminal },
  signedIn: { command: ["agy", "usage"], yes: (stdout, stderr) => !/not (?:logged|signed) in|authentication required/i.test(stdout + stderr) },
  modelsByVersion: true,
  manner: (model) => /claude|gpt/i.test(String(model ?? "")) ? undefined : geminiManner,
};
