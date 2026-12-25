// Which commands a worker may run on Windows. Unlike the review for bash (bash.ts), which names what is refused, this one
// names what is allowed: everything else is refused.
//
// A line does not say whether PowerShell, cmd or Git Bash will read it, and the three disagree about quotes, escapes and
// special characters. So a line passes only if it means the same to all of them: plain words and simple quotes, joined
// by ; && || | or new lines. Whatever one of them would expand, substitute, escape or redirect is refused.
import { lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { gitVerdict } from "./bash.js";

interface Word { text: string; quoted: boolean }
const refused = (what: string) => "看不懂的命令不放行：" + what;

// Quotes and dashes that PowerShell takes for " ' and -, spaces it takes for a space, and control characters.
const lookalikes = /[\u2018-\u201f\u2013-\u2015\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u00a0\u1680\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\ufeff]/;

/** The simple commands of a line, or why it cannot be read safely. */
function commandsOf(line: string): Word[][] | string {
  if (lookalikes.test(line)) return "命令里有看起来像引号、横线或空格的特殊字符，不放行";
  // Error output joined to the rest or thrown away changes nothing.
  const text = line.replace(/(^|\s)2>\s?(?:&1|\$null|\/dev\/null|nul)(?=$|[\s;|&])/gi, " ");
  const commands: Word[][] = [];
  let words: Word[] = [], word = "", started = false, quoted = false;
  const endWord = () => { if (started) words.push({ text: word, quoted }); word = ""; started = quoted = false; };
  const endCommand = () => { endWord(); if (words.length) commands.push(words); words = []; };
  const special = (character: string) => `命令里的 ${character} 在不同的命令行里意思不同，不放行`;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === " " || c === "\t") { endWord(); continue; }
    if (c === "\n" || c === "\r" || c === ";") { endCommand(); continue; }
    if (c === "|") { if (text[i + 1] === "|") i++; endCommand(); continue; }
    if (c === "&") { if (text[i + 1] !== "&") return special("&"); i++; endCommand(); continue; }
    if (c === '"' || c === "'") {
      const end = text.indexOf(c, i + 1), inside = text.slice(i + 1, end);
      // Two quotes in a row, or one after a backslash, stand for a quote in some of them.
      if (end < 0 || text[end + 1] === c || inside.endsWith("\\") || text[i - 1] === "\\") return refused("引号");
      const meaning = (c === '"' ? /[$`%!\n]/ : /[&|<>^%"\n]/).exec(inside);
      if (meaning) return special(meaning[0]);
      // cmd does not know ' as a quote: what follows a space would be a word of its own.
      if (c === "'" && /\s[-/]/.test(inside)) return refused("单引号里的选项");
      word += inside; started = quoted = true; i = end; continue;
    }
    if ("`$%^<>(){}".includes(c) || (!started && "#!@".includes(c))) return special(c);
    word += c; started = true;
  }
  endCommand();
  return commands;
}

type Rule = (args: Word[]) => string | undefined;
const anything: Rule = () => undefined;
const flagsOf = (args: Word[]) => args.map(({ text }) => text).filter((text) => text.startsWith("-"));
/** Also when an option is given by its beginning (--outp for --output), with one dash for two, or with its value attached (-ofile). */
const without = (...options: string[]): Rule => (args) => {
  const found = flagsOf(args).find((flag) => {
    const name = flag.split("=")[0].toLowerCase(), bare = name.replace(/^-+/, "");
    return options.some((option) => bare === option.replace(/^-+/, "") || (name.startsWith("--") && name.length > 3 && option.startsWith(name))
      || (/^-\w$/.test(option) && name.startsWith(option)));
  });
  return found && refused(found);
};
const only = (pattern: RegExp): Rule => (args) => { const other = flagsOf(args).find((flag) => !pattern.test(flag)); return other && refused(other); };
/** The first word after the program is one of these. */
const first = (names: RegExp, rule: Rule = anything): Rule => (args) => names.test(args[0]?.text ?? "") ? rule(args.slice(1)) : refused(args[0]?.text ?? "没有参数");
const both = (...rules: Rule[]): Rule => (args) => { for (const rule of rules) { const reason = rule(args); if (reason) return reason; } };
// npm hands a script's arguments to cmd.
const script = /^(?:test|check|lint|build|typecheck|type-check|tsc)(?:[:-][\w:-]+)?$/;
const scripts: Rule = (args) => args.some(({ text }) => /[&|<>^%"]/.test(text)) ? refused("脚本参数里的特殊字符")
  // Before "--" the options are npm's own; one of them names the shell for the script.
  : only(/^(?:--|--silent|-s|--if-present|--workspaces|--workspace=[\w@/-]+|--version|-v)$/)(args.slice(0, args.findIndex(({ text }) => text === "--") + 1 || undefined)) ?? (/^(?:test|t|ls|list|--version|-v)$/.test(args[0]?.text ?? "") ? undefined : first(/^run(?:-script)?$/, first(script))(args));
const git: Rule = (args) => {
  let i = 0;
  while (args[i]?.text.startsWith("-")) {
    if (args[i].text === "-C") i += 2;
    else if (["--no-pager", "--no-optional-locks", "--version"].includes(args[i].text)) i++;
    else return refused("git " + args[i].text);
  }
  const rest = args.slice(i);
  return without("--output", "--output-directory", "--open-files-in-pager", "--ext-diff", "--textconv", "--filters", "--exec", "--upload-pack")(rest)
    ?? (rest.some(({ text }) => /^-[a-zA-Z]*O/.test(text)) ? refused("git -O") : undefined) ?? gitVerdict(rest.map(({ text }) => text));
};
const tex = only(/^--?(?:pdf|xelatex|lualatex|interaction=\w+|halt-on-error|file-line-error|synctex=\d|output-directory(?:=.*)?|outdir=.*|c|C|version)$/);

const allowed = new Map<string, Rule>(Object.entries({
  // PowerShell: reading, choosing, counting, showing.
  ...Object.fromEntries(["get-childitem", "get-content", "get-item", "get-location", "get-date", "get-filehash", "get-command", "select-string", "select-object",
    "sort-object", "measure-object", "group-object", "compare-object", "where-object", "format-table", "format-list", "format-wide", "out-string", "out-host",
    "write-output", "write-host", "test-path", "resolve-path", "split-path", "join-path", "convertfrom-json", "convertto-json", "convertfrom-csv",
    "set-location", "push-location", "pop-location"].map((name) => [name, anything])),
  // Names that only read, whichever of the three reads the line.
  ...Object.fromEntries(["ls", "dir", "cat", "type", "echo", "pwd", "cd", "where", "which", "head", "tail", "wc", "grep", "findstr", "cut", "tr", "basename", "dirname", "stat", "diff", "true"].map((name) => [name, anything])),
  uniq: (args: Word[]) => args.filter(({ text }) => !text.startsWith("-")).length > 1 ? refused("uniq 的输出文件") : undefined,
  sort: both(only(/^-[bdfnruhV]+$|^-k\d[\d,.a-zA-Z]*$/), (args) => args.some(({ text }) => /^\/o/i.test(text)) ? refused("sort 的输出文件") : undefined),
  find: without("-exec", "-execdir", "-ok", "-okdir", "-delete", "-fprint", "-fprint0", "-fprintf", "-fls"),
  rg: without("--pre", "--pre-glob", "--hostname-bin"),
  git,
  // Checks of the project: they run its own code, as on the Mac.
  npm: scripts, pnpm: scripts, yarn: scripts,
  node: both(only(/^(?:--version|-v|--test(?:-[\w-]+)?(?:=.*)?|--import)$/), (args) => args.some(({ text }, i) => text === "--import" && args[i + 1]?.text !== "tsx") ? refused("--import") : args.some(({ text }) => /^(?:--test|--version|-v)$/.test(text)) ? undefined : refused("node 只能用来跑测试")),
  ...Object.fromEntries(["python", "python3", "py"].map((name) => [name, ((args) => /^(?:--version|-V)$/.test(args[0]?.text ?? "") ? undefined : first(/^-m$/, first(/^(?:pytest|unittest|mypy)$/))(args)) as Rule])),
  pytest: anything, mypy: without("--install-types"), ctest: anything,
  ruff: first(/^check$/, without("--fix", "--unsafe-fixes", "--output-file", "-o")),
  tsc: (args: Word[]) => args.some(({ text }) => /^--noEmit$/i.test(text)) ? undefined : refused("tsc 要加 --noEmit"),
  vitest: first(/^run$/, without("--update", "-u")), jest: without("--updatesnapshot", "-u"), eslint: without("--fix", "--output-file", "-o"),
  cargo: first(/^(?:check|test|clippy|build|tree|metadata|--version)$/, without("--fix", "--config")),
  go: first(/^(?:test|vet|build|list|version)$/, without("-exec", "-toolexec", "-vettool", "-o")),
  dotnet: first(/^(?:build|test|--version)$/),
  xelatex: tex, lualatex: tex, pdflatex: tex, latexmk: tex,
} satisfies Record<string, Rule>));
/** Programs that get an expanded * as options too: a file may be called "--pre=…". */
const globs = /^(?:get-|select-string|ls$|dir$|cat$|type$|wc$|head$|tail$|grep$|findstr$|stat$|diff$)/;

const downloads = new Set(["invoke-webrequest", "invoke-restmethod", "iwr", "irm", "curl", "wget", "start-bitstransfer", "bitsadmin", "certutil", "npx", "winget", "choco", "scoop", "pip", "pip3", "uvx", "pipx"]);
const aliases: Record<string, string> = { gc: "Get-Content", gci: "Get-ChildItem", gi: "Get-Item", gl: "Get-Location", sls: "Select-String", select: "Select-Object", measure: "Measure-Object", group: "Group-Object", compare: "Compare-Object", ft: "Format-Table", fl: "Format-List", sl: "Set-Location", "?": "Where-Object", write: "Write-Output", rvpa: "Resolve-Path" };

function verdict(words: Word[], depth: number): string | undefined {
  const name = words[0].text.toLowerCase().replace(/\.(?:exe|cmd)$/, ""), args = words.slice(1);
  if (name === "rx" && args.length) return verdict(args, depth);
  if (/^(?:powershell|pwsh|cmd|bash|sh|zsh|wsl)$/.test(name)) {
    return flagsOf(args).some((flag) => /^-e(?:nc?|ncodedcommand|c)?$/i.test(flag) || /^-enc/i.test(flag)) ? "编码过的命令不放行" : refused(name);
  }
  if (["iex", "invoke-expression", "invoke-command", "icm", "start-process", "saps", "start"].includes(name)) return "不能用一条命令去运行另一段内容：" + words[0].text;
  if (downloads.has(name)) return "不能用命令下载或安装东西：" + words[0].text;
  if (Object.hasOwn(aliases, name)) return `别名不放行，请写全名 ${aliases[name]}`;
  const rule = allowed.get(name);
  if (!rule) return refused(words[0].text);
  // A share on another computer would be sent the user's sign-in; "::" names a provider's path.
  const elsewhere = args.find(({ text }) => /(?:^|[=,])(?:\\\\|\/\/)[\w.?-]+[\\/]/.test(text) || (name.includes("-") && text.includes("::")));
  if (elsewhere) return refused("网络路径");
  if (args.some(({ text }) => text.startsWith("-") && text.includes("\\"))) return refused("选项里的 \\");
  if (!globs.test(name) && args.some(({ text, quoted }) => !quoted && /^[*?[]/.test(text))) return refused("开头的 *，请写成 ./*");
  return rule(args);
}

const system32 = String.raw`(?:"?[A-Za-z]:\\Windows\\System32\\(?:WindowsPowerShell\\v1\.0\\)?|"?[A-Za-z]:\\Program Files\\(?:PowerShell\\7|Git\\(?:usr\\)?bin)\\)?`;
const shells = [
  new RegExp(`^${system32}(?:powershell|pwsh)(?:\\.exe)?"?(?:\\s+-(?:NoLogo|NoProfile|NonInteractive|ExecutionPolicy\\s+\\w+))*\\s+-(?:Command|c)\\s+([\\s\\S]+)$`, "i"),
  new RegExp(`^${system32}cmd(?:\\.exe)?"?(?:\\s+/[dsq])*\\s+/c\\s+([\\s\\S]+)$`, "i"),
  new RegExp(`^${system32}(?:ba|z)?sh(?:\\.exe)?"?\\s+-l?i?c\\s+([\\s\\S]+)$`, "i"),
];
/** The line inside `powershell -Command …`, `cmd /c …` or `bash -c …`; the line itself when there is no shell around it. */
export function insideShell(line: string): string {
  for (const shell of shells) {
    const inner = shell.exec(line)?.[1].trim();
    if (inner === undefined) continue;
    const quote = inner[0];
    // Taken out of its quotes only when they are the only ones of their kind.
    return (quote === '"' || quote === "'") && inner.length > 1 && inner.indexOf(quote, 1) === inner.length - 1 ? inner.slice(1, -1).trim() : inner;
  }
  return line;
}

/** Why a worker may not run `line` on Windows, or undefined when it may. */
export function reviewWindows(line: string, depth = 0): string | undefined {
  const bare = line.trim().replace(/^rx(?:\.exe)?\s+/i, ""), inner = insideShell(bare);
  if (inner !== bare) return depth > 3 ? "命令嵌套太深，无法审查" : reviewWindows(inner, depth + 1);
  const commands = commandsOf(bare);
  if (typeof commands === "string") return commands;
  if (!commands.length) return refused("空命令");
  for (const words of commands) {
    const reason = verdict(words, depth);
    if (reason) return reason;
  }
}

/** What a worker is told, so that it does not try what will be refused. */
export const workerCommands = "这台电脑是 Windows，只放行明确认识的命令，其余会被拒绝，被拒绝后不要换写法重试。可以用：Get-ChildItem、Get-Content、Select-String、Test-Path 等只读的 PowerShell 命令（写全名，不用别名），ls、cat、grep、rg、find、head、tail、wc，只读的 git 命令，以及项目检查：npm test、npm run <test|check|lint|build>、node --test、python -m pytest、cargo、go、dotnet 的检查和测试。不要用变量、反引号、括号、重定向、脚本文件或 -EncodedCommand；改文件用编辑工具。";

// Only a small set of literal commands may bypass a question. Unknown input,
// provider paths and links always require a fresh decision, even on a repeat.
type Decision = "read" | "project" | "day" | "ask";
const rank: Decision[] = ["read", "project", "day", "ask"];
const secret = /(?:^|[\\/])(?:\.env(?:\..*)?|\.ssh|\.aws|\.git|\.npmrc|\.netrc|\.pypirc|\.config|\.kube|id_[^\\/]+|[^\\/]*(?:token|secret|credential|password|api[_-]?key)[^\\/]*|[^\\/]+\.(?:pem|pfx|p12|key|kdbx))(?:[\\/]|$)/i;
function localFile(cwd: string, path: string) {
  if (secret.test(path) || !path || /[:?*[\]~<>%$@=!|,;]/.test(path) || /^[\\/]/.test(path)) return false;
  let location = cwd;
  try {
    for (const part of path.split(/[\\/]/)) {
      if (!part || part === ".") continue;
      if (/[ .]$/.test(part) || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)) return false;
      location = join(location, part);
      if (lstatSync(location).isSymbolicLink()) return false;
    }
    return realpathSync.native(location).toLowerCase() === location.toLowerCase();
  } catch { return false; }
}

function classify(cwd: string, words: Word[]): Decision {
  if (words[0].quoted || verdict(words, 0)) return "ask";
  const name = words[0].text.toLowerCase(), args = words.slice(1).map(w => w.text);
  if (args.some(arg => secret.test(arg))) return "ask";
  if (["get-childitem", "get-item", "get-content", "test-path", "get-filehash", "cat", "ls", "dir"].includes(name)) {
    const paths = args.filter(a => !/^-(?:literalpath|path|raw|name|file|directory|force|noenumerate)$/i.test(a));
    return (paths.length || ["ls","dir","get-childitem"].includes(name)) && paths.every(p => !p.startsWith("-") && localFile(cwd,p)) ? "read" : "ask";
  }
  if (["get-location","pwd"].includes(name) && !args.length) return "read";
  if (name === "git" && args.length === 1 && ["status","diff","log","ls-files"].includes(args[0])) return "read";
  if (["npm","pnpm","yarn"].includes(name) && localFile(cwd, "package.json")
    && (args.length === 1 && args[0] === "test" || args.length === 2 && args[0] === "run" && script.test(args[1]))) return "project";
  if (name === "node" && args.length === 1 && args[0] === "--test") return "project";
  if (name === "cargo" && args.length === 1 && ["check","build","test"].includes(args[0]) && localFile(cwd, "Cargo.toml")) return "project";
  if (["python","python3"].includes(name) && args.length === 2 && args[0] === "-m" && args[1] === "pytest") return "project";
  if (["git","node","python","python3","cargo"].includes(name) && args.length === 1 && args[0] === "--version") return "day";
  return "ask";
}

export function projectCommand(cwd: string, line: string): Decision {
  if (/[<>]/.test(line)) return "ask";
  const commands = commandsOf(line.trim());
  if (typeof commands === "string" || !commands.length) return "ask";
  return rank[Math.max(...commands.map(words => rank.indexOf(classify(cwd, words))))];
}
