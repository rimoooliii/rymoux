// Which commands need no question, or not again. Looking at the project's files never asks. What a project is built and
// tested with, and its own scripts, can be allowed always; other commands and third-party MCP tools for a day. A command
// is known by what it runs ("npm test", "python3 scripts/a.py"), whatever comes after, a tool by its name. The agent hears
// "allow once" every time, so nothing is written into the project's or the user's own settings. Not offered for what
// deletes, installs, fetches, publishes, rewrites Git's state, runs code given inline, or reaches outside the project:
// that is asked every time.
import { isAbsolute } from "node:path";
import { review, simpleCommands } from "./commands.js";
import { secretFile } from "./secrets.js";
import type { Store } from "./store.js";
import type { Approval, Permission } from "./types.js";
import { normalizePath } from "./workspace.js";

/** They only read, and go along with an allowed command (cd src && npm test | tail -20). */
const readers = new Set(["cd", "cat", "ls", "head", "tail", "wc", "sort", "uniq", "cut", "grep", "rg", "find", "echo", "printf", "pwd", "true", "which", "tree", "du", "file", "stat", "diff", "cmp", "jq", "sed -n", "command -v"]);
/** sed printing lines by their numbers, the way agents read a part of a file: nothing else of sed only looks. */
const lineNumbers = /^\d+(?:,\d+)?p(?:;\d+(?:,\d+)?p)*$/;
/** The options that make one of them write or run something. */
const readerActs: Record<string, RegExp> = { sort: /^(?:-[a-zA-Z]*o|--o|--co)/, tree: /^(?:-o|--output)/, rg: /^--(?:pre(?!-glob)|hostname-bin)/, file: /^(?:-[a-zA-Z]*C|--compile)/, find: /^-(?:exec|ok|delete|fprint|fls)/ };
/** Those that may take in hidden files, where keys are kept: not without a question. */
const wider: Record<string, RegExp> = { grep: /^-(?:[a-zA-Z]*[rR]|-(?:dereference-)?recursive|-directories)/, rg: /^-(?:[a-zA-Z]*[u.]|-(?:hidden|no-ignore|unrestricted))/, diff: /^-(?:[a-zA-Z]*r|-recursive)/ };
const hiddenNames = /(?:^|\/)\.[^/]*[*?[]|\{.*(?:,|\.\.)/;
const gitLooks = /^git (?:status|diff|log|show|blame|ls-files|rev-parse|describe|shortlog|merge-base)$/;
/** What projects are built, checked and tested with: `true`, or only by these names after it. */
const developing: Record<string, true | RegExp> = {
  ...Object.fromEntries(["tsc", "eslint", "prettier", "biome", "stylelint", "vitest", "jest", "mocha", "playwright", "vite", "webpack", "rollup", "esbuild", "pytest", "unittest", "ruff", "mypy", "pyright", "black", "isort", "flake8", "pylint", "tox",
    "make", "cmake", "ctest", "ninja", "gcc", "g++", "clang", "clang++", "cc", "c++", "rustc", "swiftc", "javac", "latexmk", "xelatex", "pdflatex", "lualatex", "bibtex", "biber"].map((name) => [name, true as const])),
  cargo: /^(?:test|build|check|clippy|fmt|run|bench|doc)$/, go: /^(?:test|build|vet|fmt|run)$/, swift: /^(?:test|build|run)$/, dotnet: /^(?:test|build|run|format)$/,
  gradle: /^(?:test|build|check)$/, mvn: /^(?:test|compile|verify|package)$/, quarto: /^(?:render|check)$/,
};
const interpreters = /^(?:python3?(?:\.\d+)?|node|ruby|perl|php|Rscript|julia|bun|deno|tsx|ts-node|bash|sh|zsh)$/;
const never = new Set(["sudo", "doas", "su", "rm", "rmdir", "unlink", "shred", "truncate", "dd", "mv", "cp", "ln", "tee", "touch", "chmod", "chown", "chflags", "kill", "killall", "pkill", "shutdown", "reboot",
  "diskutil", "launchctl", "osascript", "open", "security", "defaults", "crontab", "ssh", "scp", "sftp", "rsync", "curl", "wget", "nc", "ftp", "gh", "docker", "podman", "kubectl", "terraform", "aws", "gcloud",
  "brew", "uvx", "pipx", "bunx", "source", ".", "eval", "exec", "env", "xargs", "nohup", "command", "builtin", "alias", "export", "sed", "awk"]);
const risky = /^(?:install|i|ci|add|uninstall|remove|rm|link|publish|push|deploy|release|login|logout|upgrade|update|exec|x|dlx|create|init|config|set|delete|clean|pip)$/;
const bare = /^[a-z][\w:-]*$/i;
/** Also in a name put together of words (deploy:prod). */
const riskyName = (name: string) => name.split(/[:._-]/).some((part) => risky.test(part));
/** A script of the project, by its own name or by what it is told to do, that sends something out or takes something away. */
const outward = (words: string[]) => words.some((word) => word.slice(word.lastIndexOf("/") + 1).split(/[:._-]/).some((part) => /^(?:publish|push|deploy|release|upload|login|logout|delete|uninstall)$/.test(part)));

/** What one simple command runs, or undefined when it is to be asked about every time. */
function ruleOf(words: string[], cwd: string): string | undefined {
  // rx only shortens the output.
  const [first, ...args] = words[0] === "rx" ? words.slice(1) : words;
  const inside = (path: string) => path.split("/").includes("..") ? undefined : normalizePath(cwd, path);
  for (const arg of args) {
    const value = !arg.startsWith("-") ? arg : arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : arg.includes("/") ? arg.slice(arg.indexOf("/")) : "";
    if (value.includes("$") || value.startsWith("~") || value.split("/").includes("..") || secretFile.test(value.replaceAll(":", "/")) || (isAbsolute(value) && inside(value) === undefined)) return;
  }
  if (first === undefined || !/^[\w./+-]+$/.test(first)) return;
  let name = first;
  if (first.includes("/")) {
    const system = /^\/(?:usr\/(?:local\/)?|opt\/homebrew\/)?bin\/([^/]+)$/.exec(first);
    const own = system ? undefined : inside(first), installed = own && /^node_modules\/\.bin\/([^/]+)$/.exec(own);
    // A program of the project itself is known by its path.
    if (!system && !installed) return own && !outward([own, ...args]) ? "./" + own : undefined;
    name = (system ?? installed)![1];
  }
  if (name === "sed" && args[0] === "-n" && lineNumbers.test(args[1] ?? "") && !args.slice(2).some((arg) => arg.startsWith("-"))) return "sed -n";
  if (name === "command" && args.length === 2 && args[0] === "-v" && bare.test(args[1])) return "command -v";
  if (never.has(name)) return;
  // Without a folder it goes to the home folder.
  if (name === "cd" && (args.length !== 1 || args[0].startsWith("-"))) return;
  if (name === "uniq" && args.filter((arg) => !arg.startsWith("-")).length > 1) return;
  if (readers.has(name)) return args.some((arg) => readerActs[name]?.test(arg)) ? undefined : name;
  if (name === "git" && args[0] === "--no-pager") args.shift();
  const [sub, next] = args;
  if (name === "git") return sub && bare.test(sub) && !args.some((arg) => /^(?:-O|--output$|--output=|--ext|--open|--textc)/.test(arg)) ? "git " + sub : undefined;
  if (["npm", "pnpm", "yarn", "bun"].includes(name) && (name !== "bun" || (sub && bare.test(sub)))) return sub === "test" ? name + " test" : sub === "run" && next && bare.test(next) && !riskyName(next) ? `${name} run ${next}` : undefined;
  if (interpreters.test(name)) {
    if (sub === "-m") return next && bare.test(next.replaceAll(".", "_")) && !risky.test(next) ? `${name} -m ${next}` : undefined;
    const script = sub && !sub.startsWith("-") && /[./]/.test(sub) ? inside(sub) : undefined;
    return script && !outward([script, ...args.slice(1)]) ? `${name} ${script}` : undefined;
  }
  if (args.some((arg) => risky.test(arg)) || (sub && bare.test(sub) && riskyName(sub))) return;
  if (name === "npx") return sub && bare.test(sub) ? "npx " + sub : undefined;
  return sub && bare.test(sub) ? name + " " + sub : name;
}
/** The simple commands of a line with what each runs, or undefined when any of them is to be asked about every time. */
function parts(line: string, cwd: string) {
  let text = line.trim();
  const wrapped = /^(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(text);
  if (wrapped) text = wrapped[2].trim();
  text = text.replace(/\s+2>\s*(?:&1|\/dev\/null)(?=\s|$)/g, "");
  // Written to a file, put together as it runs, or left running.
  if (/[<>`]|\$\(|(?:^|[^&])&(?:[^&]|$)/.test(text) || review(text)) return;
  const all = simpleCommands(text).map((words) => ({ words, rule: ruleOf(words, cwd) }));
  if (all.length && all.every((part): part is { words: string[]; rule: string } => part.rule !== undefined)) return all;
}
/** What a command line runs, by name; undefined when any part of it is to be asked about every time. */
export function commandRules(line: string, cwd: string) {
  const all = [...new Set(parts(line, cwd)?.map(({ rule }) => rule))], acting = all.filter((rule) => !readers.has(rule));
  return acting.length ? acting : all.length ? all : undefined;
}
/** Whether a command line only looks at the project's files: nothing to ask. */
export function onlyLooks(line: string, cwd: string) {
  return Boolean(parts(line, cwd)?.every(({ words, rule }) => (gitLooks.test(rule) || (readers.has(rule) && rule !== "jq"))
    && !words.some((word) => hiddenNames.test(word) || wider[rule]?.test(word))));
}
/** Whether a command can be allowed without an end: the project's own work, and nothing that touches keys or accounts. */
export function lasting(rule: string) {
  const [name, ...rest] = rule.split(" "), sub = rest.at(-1);
  if (readers.has(name) || name === "git" || name.startsWith("./") || ["npm", "pnpm", "yarn", "bun"].includes(name)) return true;
  if (interpreters.test(name)) return rest[0] !== "-m" || developing[sub!] === true;
  const known = developing[name === "npx" ? sub! : name];
  return known === true || Boolean(known && sub && known.test(sub));
}
/** The folder a command is to run in, where the agent names one. */
export function commandFolder(input: unknown) {
  const { cwd, Cwd, workdir } = (input ?? {}) as Record<string, unknown>, folder = cwd ?? Cwd ?? workdir;
  return typeof folder === "string" ? folder : undefined;
}

/** Always, or for a day from when it was chosen; using it does not make it last longer. */
export const holds = ({ always, at }: Approval) => always || Date.now() - Date.parse(at) < 24 * 60 * 60 * 1000;

export class Approvals {
  private list: Approval[] = [];
  constructor(private store: Store) {}
  async load() { this.list = (await this.store.settings()).approvals; }
  allowsTool(project: string, runtimeId: string, { server, tool }: NonNullable<Permission["mcp"]>) {
    return this.list.some((entry) => holds(entry) && "tool" in entry && entry.project === project && entry.runtimeId === runtimeId && entry.server === server && entry.tool === tool);
  }
  /** Those of `rules` that are still to be asked about. */
  unanswered(project: string, rules: string[]) {
    return rules.filter((rule) => !this.list.some((entry) => holds(entry) && "command" in entry && entry.project === project && entry.command === rule));
  }
  async remember(added: Omit<Extract<Approval, { tool: string }>, "at">[] | Omit<Extract<Approval, { command: string }>, "at">[]) {
    const settings = await this.store.settings(), bare = ({ at: _at, always: _always, ...entry }: Approval) => JSON.stringify(entry);
    const same = (one: Approval, other: Approval) => bare(one) === bare(other);
    const entries = added.map((entry) => ({ ...entry, at: new Date().toISOString() })) as Approval[];
    this.list = [...settings.approvals.filter((item) => !entries.some((entry) => same(item, entry))), ...entries];
    await this.store.saveSettings({ ...settings, approvals: this.list });
  }
}
