// Quoted passages as they stand in a sent message, and back: a message taken back into the composer for editing gets its
// quotes as separate bars again.
import type { CodeRef } from "./codeLink.js";
import { inkMarkdown } from "./ink.js";
import { plainLayers } from "./layers.js";
import { say } from "../i18n/index.js";

export interface Quoted { text: string; formulaSource?: string; code?: CodeRef }

export function quotedText(q: Quoted) {
  if (q.code) {
    // Code goes as it is, with where it stands: line numbers alone would no longer fit once the file changes.
    const { path, from, to } = q.code;
    const fence = "`".repeat(Math.max(3, ...[...q.text.matchAll(/`+/g)].map(([run]) => run.length + 1)));
    return [say("`{path}` 第 {value} 行：", { path, value: from === to ? from : from + "–" + to }), fence + (/\.(\w+)$/.exec(path)?.[1] ?? ""), ...q.text.replace(/\n$/, "").split("\n"), fence].map((line) => "> " + line).join("\n");
  }
  const text = inkMarkdown(plainLayers(q.text.trim()), "plain");
  const request = q.formulaSource ? say("只核对以下公式这一步。说明成立条件和依据，缺少前提时明确指出，不推测上下文。") : "";
  return [text.split("\n").map((line) => "> " + line).join("\n"), request].filter(Boolean).join("\n\n");
}

/** The quotes a message starts with, and what follows them. */
export function splitQuoted(content: string): { quotes: Quoted[]; text: string } {
  const quotes: Quoted[] = [];
  let text = content;
  for (;;) {
    const block = /^(?:>[^\n]*(?:\n|$))+/.exec(text)?.[0];
    if (!block) return { quotes, text };
    const body = block.trimEnd().split("\n").map((line) => line.replace(/^> ?/, "")).join("\n");
    const code = /^`([^`\n]+)`(?: 第 |:)(\d+)(?:–(\d+))?(?: 行：)?\n(`{3,})[^\n]*\n([\s\S]*)\n\4$/.exec(body);
    quotes.push(code ? { text: code[5], code: { path: code[1], from: Number(code[2]), to: Number(code[3] ?? code[2]) } } : { text: body });
    text = text.slice(block.length).replace(/^\n+/, "");
  }
}
