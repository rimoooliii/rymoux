// Part of npm run check: every Chinese text that the user can see has its English.
//   src/web      Chinese goes through say, sayWith or a table of Labels (the compiler then asks for the English).
//   src/server, src/git, src/system   a text (with its gaps) is in src/i18n/fromServer.ts, or is listed below as written for the models.
//   desktop/macos, desktop/windows  say("中文", "English") side by side.
// It reads the syntax, so nobody has to remember the rule.
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { english } from "../src/i18n/english.js";
import { fromServer } from "../src/i18n/fromServer.js";

const han = /[\u3400-\u9fff]/;
/** Written for the models, for Rymoux's own files or for its log: Chinese, word for word, on purpose. By file: everything,
 * or what stands in these functions and constants, or begins like this. */
const kept: Record<string, true | { in?: string[]; begins?: string[] }> = {
  "voice.ts": { in: ["instructions", "transcribe", "polish"] },
  "delegateText.ts": true, "handoff.ts": true, "historyTools.ts": true, "codeView.ts": true, "mcpBridge.ts": true, "rx.ts": true, "title.ts": true,
  "harness.ts": { in: ["harnessProfile"] }, "antigravity.ts": { in: ["antigravityProfile"] },
  "runner.ts": { in: ["academicLayout", "tableMath", "proactiveFigures", "inkGuidance", "layerGuidance", "fileScope", "destinations", "figureFormats", "titleHead", "titleRules", "titleGuidance", "retitleGuidance", "languageRule", "math", "replyRole", "paths", "viewed", "requestRequirements", "request", "memory", "promptText"],
    begins: ["请把主会话当作旁听背景", "本轮只读", "本轮按需确认", "已自动允许：", "已拒绝："] },
"delegate.ts": { in: ["parseTasks", "requireInstalled", "taskText", "handoff", "checks", "flush", "quota"], begins: ["第 {} 项", "已排队，不等完成", "主 agent 的补充说明", "补充：", "无法保存下派状态", "下派调度失败", "无法写入下派记录", "自动续", "协作任务", "（无法检查改动", "没能读取 rx 记录", "找不到 worker 会话", "档次的运行时不存在"] },
  "specs.ts": { in: ["specBlock", "listSpecsTool", "readSpecTool", "saveSpecTool", "listSessionsTool"] }, "conventions.ts": { begins: ["{}## 约定", "## 约定"] }, "tiers.ts": { in: ["abilities"], begins: ["可用档次", "- {}：{}", "（未写用途）"] }, "project.ts": { begins: ["Rymoux 会在对话中直接显示图片", "{}\n[项目记忆已截断]"] },
  "store.ts": { in: ["defaultRoles"] }, "deepseek.ts": { begins: ["[附件: ", "你无法访问用户的本地文件"] }, "conversation.ts": { in: ["writeTranscript", "transcript"], begins: ["附件：", "后台任务报告", "用户", "助手"] },
  "workspace.ts": { begins: ["Rymoux 恢复点"] },
  "powershell.ts": { in: ["workerCommands", "refused"], begins: ["引号", "单引号里的选项", "没有参数", "脚本参数里的特殊字符", "uniq 的", "sort 的", "node 只能", "tsc 要加", "网络路径", "选项里的", "开头的 *", "空命令"] },
  "page.ts": { in: ["terms"] },
  // A card is a file of its own, read back by these words.
  "knowledge.ts": { begins: ["[回到原对话", "关联　", "![图片]"] },
  "index.ts": { begins: ["无法写入协议日志", "worker 不能改规范库", "未知工具"] },
  // The page's own lists in two languages, the names languages go by, and what is kept as data and put into the language by sayKnown.
  "Musing.tsx": { in: ["chinese"], begins: ["{}中…"] }, "codeDocs.ts": { in: ["chinese"] }, "SettingsPanel.tsx": { begins: ["简体中文"] },
  "References.tsx": { in: ["verdict", "ReferenceMark"] }, "MessageList.tsx": { begins: ["图片", "公式", "文字"] },
};

const problems: string[] = [];
const gap = /\{\w+\}/g;
const bare = (key: string) => key.replace(/@@.*$/s, "").replace(gap, "{}").replace(/(?:\{\})+/g, "{}");
const known = new Set([...Object.keys(english), ...Object.keys(fromServer)].map(bare));
for (const [key, value] of [...Object.entries(english), ...Object.entries(fromServer)]) for (const text of typeof value === "string" ? [value] : value) {
  const gaps = (from: string) => [...new Set(from.match(gap))].sort().join();
  if (gaps(key) !== gaps(text)) problems.push(`gaps differ: ${key} → ${text}`);
  // The heading that conventions are kept under in AGENTS.md, and the name of the other language.
  if (han.test(text.replaceAll("## 约定", "").replace("语言", ""))) problems.push(`Chinese in the English: ${text}`);
}

const list = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? ["codex-types", "dev", "nebulae"].includes(entry.name) ? [] : list(folder + "/" + entry.name) : [folder + "/" + entry.name]);
function pieces(node: ts.Node): string {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map(({ literal }) => "{}" + literal.text).join("");
  if (ts.isParenthesizedExpression(node)) return ts.isBinaryExpression(node.expression) && node.expression.operatorToken.kind === ts.SyntaxKind.PlusToken ? pieces(node.expression) : "{}";
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return pieces(node.left) + pieces(node.right);
  return "{}";
}
/** The expressions in a text's gaps. */
function fillings(node: ts.Node): ts.Node[] {
  if (ts.isStringLiteralLike(node)) return [];
  if (ts.isTemplateExpression(node)) return node.templateSpans.map(({ expression }) => expression);
  if (ts.isParenthesizedExpression(node) && ts.isBinaryExpression(node.expression) && node.expression.operatorToken.kind === ts.SyntaxKind.PlusToken) return fillings(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return [...fillings(node.left), ...fillings(node.right)];
  return [node];
}
const nameOf = (node: ts.Node) => ((ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name ? node.name.getText() : ts.isBinaryExpression(node) && ts.isIdentifier(node.left) ? node.left.text : undefined);
for (const file of [...list("src/web"), ...list("src/server"), ...list("src/git"), ...list("src/system")].filter((name) => /\.tsx?$/.test(name))) {
  const web = file.startsWith("src/web"), own = kept[file.split("/").at(-1)!];
  if (own === true) continue;
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ["say", "sayWith", "sayIn"].includes(node.expression.text)) return node.arguments.slice(node.expression.text === "sayIn" ? 2 : 1).forEach(visit);
    if (ts.isVariableDeclaration(node) && node.type?.getText().includes("Label")) return;
    const name = nameOf(node);
    if (name && own?.in?.includes(name)) return;
    const joined = ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;
    if (joined || ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || ts.isJsxText(node)) {
      const text = ts.isJsxText(node) ? node.text.trim() : pieces(node).replace(/(?:\{\})+/g, "{}");
      if (han.test(text)) {
        const compared = ts.isBinaryExpression(node.parent) && /^[!=]==$/.test(node.parent.operatorToken.getText()) || ts.isCallExpression(node.parent) && /\.(?:startsWith|includes)$/.test(node.parent.expression.getText());
        if (!compared && !own?.begins?.some((start) => text.startsWith(start)) && (web || !known.has(text))) problems.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${web ? "goes past say" : "has no English"}: ${text.replace(/\n/g, "⏎").slice(0, 120)}`);
        // What fills the gaps may be such texts again.
        if (!ts.isJsxText(node)) fillings(node).forEach(visit);
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}
// Swift and Rust: say("中文", "English"), or a sentence for the page, which finds its English there. SVGPrint is a command of its own.
for (const file of [...list("desktop/macos"), ...list("desktop/windows/src")].filter((name) => /\.(?:swift|rs)$/.test(name) && !name.endsWith("SVGPrint.swift"))) {
  const code = readFileSync(file, "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/\bsay\(\s*(?:"""[\s\S]*?"""|"(?:[^"\\]|\\.)*")/g, "say(").replace(/^.*\]\[title\] \?\? title$/gm, "");
  code.split("\n").forEach((line, index) => {
    if (!han.test(line)) return;
    const texts = [...line.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(([, text]) => text.replace(/\\\([^)]*\)/g, "{}")).filter((text) => han.test(text));
    if (!texts.length || texts.some((text) => !known.has(text))) problems.push(`${file}: goes past say: ${line.trim().slice(0, 120)} (line ${index + 1} without comments)`);
  });
}
if (problems.length) { console.error(problems.join("\n") + `\n${problems.length} texts without their English (see AGENTS.md, section 3).`); process.exit(1); }
