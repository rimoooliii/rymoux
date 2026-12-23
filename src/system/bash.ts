// Which shell commands a worker may not run: those that rewrite Git's state (branches, index, stash, history) and
// recursive deletes. Commands are split into simple commands; wrappers (rx, env, sh -c, eval, xargs, $(…)) are looked
// through. Read-only Git commands stay allowed.

const separators = new Set([";", "&&", "||", "|", "&", "\n", "(", ")", "{", "}", "!"]);

/** Splits a command line into simple commands (lists of words). `$(…)` and backtick parts come back as extra commands. */
export function simpleCommands(line: string): string[][] {
  const commands: string[][] = [];
  const nested: string[] = [];
  let words: string[] = [], word = "", quoted = false;
  const endWord = () => { if (word || quoted) words.push(word); word = ""; quoted = false; };
  const endCommand = () => { endWord(); if (words.length) commands.push(words); words = []; };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\" && i + 1 < line.length) { word += line[++i] === "\n" ? "" : line[i]; continue; }
    if (c === "'") { const end = line.indexOf("'", i + 1); word += line.slice(i + 1, end < 0 ? undefined : end); quoted = true; i = end < 0 ? line.length : end; continue; }
    if (c === '"') {
      let j = i + 1;
      for (; j < line.length && line[j] !== '"'; j++) {
        if (line[j] === "\\" && j + 1 < line.length) { word += line[++j]; continue; }
        if (line[j] === "$" && line[j + 1] === "(") { const end = closing(line, j + 1); nested.push(line.slice(j + 2, end)); word += "_"; j = end; continue; }
        if (line[j] === "`") { const end = line.indexOf("`", j + 1); nested.push(line.slice(j + 1, end < 0 ? undefined : end)); word += "_"; j = end < 0 ? line.length : end; continue; }
        word += line[j];
      }
      quoted = true; i = j; continue;
    }
    if (c === "$" && line[i + 1] === "(") { const end = closing(line, i + 1); nested.push(line.slice(i + 2, end)); word += "_"; i = end; continue; }
    if (c === "`") { const end = line.indexOf("`", i + 1); nested.push(line.slice(i + 1, end < 0 ? undefined : end)); word += "_"; i = end < 0 ? line.length : end; continue; }
    if (c === "#" && !word && !quoted) { const end = line.indexOf("\n", i); i = end < 0 ? line.length : end - 1; continue; }
    if (c === " " || c === "\t") { endWord(); continue; }
    const two = line.slice(i, i + 2);
    if (two === "&&" || two === "||") { endCommand(); i++; continue; }
    if (separators.has(c)) { endCommand(); continue; }
    if (c === ">" || c === "<") { endWord(); while (line[i + 1] === ">" || line[i + 1] === "&") i++; continue; }
    word += c;
  }
  endCommand();
  return [...commands, ...nested.flatMap(simpleCommands)];
}
function closing(line: string, open: number) {
  let depth = 0;
  for (let i = open; i < line.length; i++) {
    if (line[i] === "(") depth++;
    else if (line[i] === ")" && --depth === 0) return i;
  }
  return line.length;
}

const base = (word: string) => word.slice(word.lastIndexOf("/") + 1);
const assignment = /^[A-Za-z_][A-Za-z0-9_]*=/;
// Git subcommands that only read. Anything else (checkout, restore, reset, clean, stash, commit, switch, merge, rebase,
// pull, push, apply, am, cherry-pick, revert, rm, mv, add, gc, update-ref, …) is refused.
const readOnlyGit = new Set(["status", "diff", "log", "show", "blame", "annotate", "grep", "ls-files", "ls-tree", "rev-parse", "describe",
  "shortlog", "cat-file", "merge-base", "name-rev", "for-each-ref", "show-ref", "rev-list", "diff-tree", "diff-files", "diff-index",
  "whatchanged", "count-objects", "check-ignore", "check-attr", "var", "help", "version", "--version", "--help", "-h"]);
const gitValueOptions = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"]);

export function gitVerdict(args: string[]): string | undefined {
  let i = 0;
  while (i < args.length && args[i].startsWith("-") && !readOnlyGit.has(args[i])) i += gitValueOptions.has(args[i]) ? 2 : 1;
  const sub = args[i], rest = args.slice(i + 1);
  if (sub === undefined) return;
  if (readOnlyGit.has(sub)) return;
  const flags = rest.filter((arg) => arg.startsWith("-"));
  const positional = rest.filter((arg) => !arg.startsWith("-"));
  const listing = flags.some((flag) => flag === "-l" || flag === "--list");
  if (sub === "branch" && !flags.some((flag) => /^-(?:[dDmMcCfu]|-delete|-move|-copy|-force|-set-upstream-to|-unset-upstream|-edit-description)/.test(flag))
    && (!positional.length || listing)) return;
  if (sub === "tag" && (!rest.length || listing)) return;
  if (sub === "remote" && (!positional.length || ["show", "get-url"].includes(positional[0]))) return;
  if (sub === "config" && flags.some((flag) => /^--(?:get|get-all|get-regexp|list)$|^-l$/.test(flag))) return;
  if ((sub === "stash" || sub === "worktree" || sub === "notes") && ["list", "show"].includes(positional[0] ?? "")) return;
  if (sub === "reflog" && (!positional.length || positional[0] === "show")) return;
  if (sub === "submodule" && positional[0] === "status") return;
  return `git ${sub} 会改写 Git 状态`;
}

function verdict(words: string[], depth: number): string | undefined {
  if (depth > 6) return "命令嵌套太深，无法审查";
  let i = 0;
  // Look through assignments and wrappers to the command that actually runs.
  for (;;) {
    while (i < words.length && assignment.test(words[i])) i++;
    const name = base(words[i] ?? "");
    if (["rx", "command", "builtin", "exec", "nohup", "time", "sudo", "doas"].includes(name)) { i++; while (words[i]?.startsWith("-")) i++; continue; }
    if (name === "env" || name === "nice" || name === "stdbuf") { i++; while (words[i]?.startsWith("-") || assignment.test(words[i] ?? "")) i++; continue; }
    if (name === "timeout") { i++; while (words[i]?.startsWith("-")) i++; i++; continue; }
    if (name === "xargs") { i++; while (words[i]?.startsWith("-")) i += /^-[IdEsnLP]$/.test(words[i]) ? 2 : 1; continue; }
    break;
  }
  const name = base(words[i] ?? ""), args = words.slice(i + 1);
  if (!name) return;
  if (/^(?:ba|z|da|k|fi)?sh$/.test(name)) {
    const flag = args.findIndex((arg) => /^-[a-z]*c[a-z]*$/.test(arg));
    // An argument list joined with spaces may have lost the script's quotes: review everything after -c.
    if (flag >= 0 && args[flag + 1] !== undefined) return review(args.slice(flag + 1).join(" "), depth + 1);
    return;
  }
  if (name === "eval") return review(args.join(" "), depth + 1);
  if (name === "git") return gitVerdict(args);
  if (name === "rm" && args.some((arg) => /^-[a-zA-Z]*[rR]/.test(arg) || arg === "--recursive")) return "递归删除";
  if (name === "find") {
    if (args.includes("-delete")) return "find -delete 会递归删除";
    const exec = args.findIndex((arg) => /^-(?:exec|execdir|ok|okdir)$/.test(arg));
    if (exec >= 0) {
      const run = args.slice(exec + 1).filter((arg) => arg !== "{}" && arg !== "+" && arg !== ";");
      return base(run[0] ?? "") === "rm" ? "find 配合 rm 会递归删除" : verdict(run, depth + 1);
    }
  }
  return;
}

/** Why a worker may not run `line`, or undefined when it may. */
export function review(line: string, depth = 0): string | undefined {
  for (const words of simpleCommands(line)) {
    const reason = verdict(words, depth);
    if (reason) return reason;
  }
}
