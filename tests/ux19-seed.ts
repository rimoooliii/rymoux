// The conversations and cards the UX19 page test (and its before/after screenshots) work on. Made up, not the user's.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { writeCard } from "../src/server/knowledge.js";
import { record, Store } from "../src/server/store.js";

export async function seed(root: string) {
  const project = join(root, "群论笔记");
  await mkdir(project, { recursive: true });
  const store = new Store(join(root, "data"));
  await store.init();
  const say = async (id: string, ...lines: string[]) => {
    const messages = lines.map((text, index) => record(index % 2 ? "assistant" : "user", text, index % 2 ? { runtimeId: "claude", status: "complete" } : {}));
    for (const message of messages) await store.append(id, message);
    return messages;
  };
  const qm = await store.create({ cwd: project, title: "角动量耦合" }, "claude");
  await say(qm.id, "SU(2) 的特征标怎么用在角动量耦合里？", "把**特征标**相乘再分解：$\\chi_{j_1}\\chi_{j_2}=\\sum_J \\chi_J$，这就是 Clebsch–Gordan 级数。");
  const main = await store.create({ cwd: project, title: "群论入门" }, "claude");
  const lines = await say(main.id,
    "有限群的特征标是什么？", "## 特征标\n\n表示 $D$ 的**特征标**是矩阵的迹：\n\n$$\\chi(g)=\\mathrm{tr}\\,D(g)=\\sum_i D_{ii}(g)$$\n\n同一共轭类上的取值相同。",
    "正交关系呢？", ":::detail[不可约特征标满足正交关系 $\\langle\\chi_a,\\chi_b\\rangle=\\delta_{ab}$]\n由 Schur 引理推出。\n:::",
    "$S_3$ 的特征标表写一下", "| 类 | $e$ | $(12)$ | $(123)$ |\n|---|---|---|---|\n| 平凡 | 1 | 1 | 1 |\n| 符号 | 1 | -1 | 1 |\n| 标准 | 2 | 0 | -1 |\n\n这就是 $S_3$ 的特征标表。",
    "怎么用特征标分解表示？", "重数 $m_a=\\langle\\chi_a,\\chi\\rangle$，特征标内积给出每个不可约表示出现几次。");
  const side = await store.create({ cwd: project, parentId: main.id, title: "投影算符" }, "claude");
  await say(side.id, "投影算符和特征标的关系？", "$P_a=\\frac{d_a}{|G|}\\sum_g \\chi_a^*(g)D(g)$，系数就是特征标的共轭。");
  const card = { kind: "文字" as const, topic: "表示论", tags: ["群论"], links: [], sessionId: main.id };
  await writeCard(store, { ...card, messageId: lines[3].id, title: "特征标正交关系", text: "**不可约特征标**两两正交：$\\langle\\chi_a,\\chi_b\\rangle=\\delta_{ab}$。", verified: true });
  await writeCard(store, { ...card, messageId: lines[5].id, title: "S₃ 特征标表", text: "三个共轭类，三个不可约表示。", verified: false });
  return { store: new Store(join(root, "data")), main, side, qm, project };
}
