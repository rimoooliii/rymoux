// Windows.
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir, networkInterfaces, release, version } from "node:os";
import { basename, dirname, extname, isAbsolute, join, normalize, parse } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { parseFragment } from "parse5";
import type * as Pty from "node-pty";
import { insideShell, projectCommand, reviewWindows, workerCommands } from "./powershell.js";
import { shimTarget } from "./shims.js";
import type { System } from "./types.js";

const run = promisify(execFile);
const require = createRequire(import.meta.url);
const app = () => process.env.RYMOUX_EXECUTABLE!;
const systemRoot = process.env.SystemRoot ?? "C:\\Windows";
const local = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
const systemPowerShell = join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const quiet = { shell: false, windowsHide: true };

// A folder a worker writes to must not lend its files as programs: Windows otherwise looks for "git" beside the project first.
if (process.platform === "win32") process.env.NoDefaultCurrentDirectoryInExePath = "1";

/** PATH as a newly opened terminal has it. This process keeps the PATH it was started with, and installing a program
 * (a runtime, while its install command is on screen) only changes the one in the registry. */
let added: string[] = [], asked = 0;
function askPath() {
  if (Date.now() - asked < 20_000) return;
  asked = Date.now();
  try {
    const script = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariable('Path','User') + ';' + [Environment]::GetEnvironmentVariable('Path','Machine')";
    const known = new Set((process.env.PATH ?? "").split(";").map(key));
    added = execFileSync(systemPowerShell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], { ...quiet, encoding: "utf8", timeout: 5000 }).trim().split(";").filter((path) => path && !known.has(key(path)));
  } catch { /* the PATH there was is still good */ }
}
const searched = () => [...(process.env.PATH ?? "").split(";"), join(homedir(), ".local", "bin"), join(process.env.APPDATA ?? "", "npm"), ...added].filter(Boolean);

// Looking at a file without opening it: the Store's programs (python.exe, codex.exe) cannot be opened.
const there = (path: string) => { try { return !lstatSync(path).isDirectory(); } catch { return false; } };
const batch = (path: string) => /\.(?:cmd|bat)$/i.test(path);
/** What a .cmd starts, or undefined when it is a script of its own that only cmd could run. */
function behind(path: string) {
  const target = shimTarget(readFileSync(path, "utf8")), file = target && join(dirname(path), target);
  return file && existsSync(file) ? file : undefined;
}
function look(command: string) {
  const names = extname(command) && !/^\.\d/.test(extname(command)) ? [command] : [".exe", ".com", ".cmd", ".bat"].map((extension) => command + extension);
  const folders = isAbsolute(command) ? [""] : searched();
  for (const folder of folders) for (const name of names) {
    const path = folder ? join(folder, name) : name;
    if (there(path) && (!batch(path) || behind(path))) return path;
  }
}
// The Store desktop app puts its CLI on PATH for its children only. Explorer does not inherit it.
let desktopCli: string | undefined, checkedDesktop = 0;
function desktopCodex() {
  if (Date.now() - checkedDesktop < 20_000) return desktopCli;
  checkedDesktop = Date.now();
  desktopCli = undefined;
  try {
    const script = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-AppxPackage -Name OpenAI.Codex | Where-Object PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0').InstallLocation";
    const root = execFileSync(systemPowerShell, ["-NoProfile", "-NonInteractive", "-Command", script], { ...quiet, encoding: "utf8", timeout: 5000 }).trim();
    if (isAbsolute(root)) desktopCli = look(join(root, "app", "resources", "codex.exe"));
  } catch { /* no desktop CLI */ }
  return desktopCli;
}
function find(command: string) {
  const found = look(command) ?? (command === "agy" ? look(join(local, "agy", "bin", "agy.exe")) : undefined);
  if (found || isAbsolute(command)) return found;
  askPath();
  return look(command) ?? (command === "codex" ? desktopCodex() : undefined);
}
const shell = () => look("pwsh") ?? systemPowerShell;

const key = (path: string) => path.replaceAll("\\", "/").toLowerCase();
const inside = (file: string, root: string) => key(file) === key(root) || key(file).startsWith(key(root).replace(/\/+$/, "") + "/");
const devices = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(?:\.|$)/i;

/** Starts the Explorer with exactly this command line. It takes over from a running one and always reports failure. */
const explorer = (line: string) => new Promise<void>((resolve, reject) => {
  const child = spawn(join(systemRoot, "explorer.exe"), [line], { shell: false, windowsVerbatimArguments: true, stdio: "ignore" });
  child.once("error", reject);
  child.once("spawn", resolve);
});

/** Edge comes with Windows; without a window it prints a page. */
const edge = () => [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, local].filter(Boolean).map((folder) => join(folder!, "Microsoft", "Edge", "Application", "msedge.exe")).find(existsSync);
function svgSize(text: string) {
  const svg = parseFragment(text).childNodes.find((node) => node.nodeName === "svg") as { attrs: { name: string; value: string }[] } | undefined;
  const value = (name: string) => svg?.attrs.find((attribute) => attribute.name.toLowerCase() === name)?.value.trim() ?? "";
  const units: Record<string, number> = { "": 1, px: 1, pt: 96 / 72, pc: 16, cm: 96 / 2.54, mm: 96 / 25.4, in: 96 };
  const pixels = (length: string) => { const match = /^(\d+(?:\.\d+)?)(px|pt|pc|cm|mm|in)?$/.exec(length); return match ? Number(match[1]) * units[match[2] ?? ""] : 0; };
  const [, , width, height] = value("viewbox").split(/[\s,]+/).map(Number);
  const size = [pixels(value("width")) || width, pixels(value("height")) || height];
  return size.every((length) => Number.isFinite(length) && length > 0) ? size : [600, 400];
}

export const windows: System = {
  describe: async () => ({ name: version(), version: release() }),
  dataFolder: () => join(local, "Rymoux"),
  homeFolders: /[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"':]+/gi,
  proxiesNames: () => Object.values(networkInterfaces()).some((entries) => entries?.some((entry) => entry.address === "198.18.0.1")),

  environment() {
    // One spelling for each name: Windows does not tell Path from PATH, an object does.
    const names = Object.fromEntries(Object.entries(process.env).map(([name, value]) => [name.toUpperCase(), value]));
    return { ...names, PATH: searched().join(";") };
  },
  find,
  launch(command, args) {
    const file = find(command);
    // Left as it is, the start fails and says which program is missing.
    if (!file) return { file: command, args };
    if (!batch(file)) return { file, args };
    const target = behind(file)!;
    if (/\.exe$/i.test(target)) return { file: target, args };
    const beside = join(dirname(file), "node.exe");
    return { file: existsSync(beside) ? beside : process.execPath, args: [target, ...args] };
  },
  end(child) {
    // The whole tree at once, while its root is still there to find the rest by; and waited for, as a kill elsewhere is.
    if (child.pid && child.exitCode === null) spawnSync(join(systemRoot, "System32", "taskkill.exe"), ["/pid", String(child.pid), "/T", "/F"], { ...quiet, stdio: "ignore", timeout: 5000 });
  },
  dsh: () => "dsh",
  perModelEffort: true, googleCheckMs: 20000,
  installGuide: {
    claude: { install: [{ command: "claude", run: "irm https://claude.ai/install.ps1 | iex" },
      { command: "claude-agent-acp", run: "npm install -g @agentclientprotocol/claude-agent-acp@0.116.0" }],
      login: ["claude", "auth", "login"], note: "在 PowerShell 里依次运行下面的命令，再点“重新检测”。npm 随 Node.js 安装（nodejs.org）。" },
    codex: { install: [{ command: "codex", run: "irm https://chatgpt.com/codex/install.ps1 | iex" }],
      login: ["codex", "login"], note: "在 PowerShell 里依次运行下面的命令，再点“重新检测”。" },
    google: { install: [{ command: "agy", run: "irm https://antigravity.google/cli/install.ps1 | iex" }],
      login: ["agy", "login"], note: "在 PowerShell 里依次运行下面的命令，再点“重新检测”。" },
  },
  signIn(command, args) {
    const file = find(command);
    return [!file ? command : /[^\w:.\\-]/.test(file) ? `& '${file.replaceAll("'", "''")}'` : file, ...args].join(" ");
  },
  onPath: (folder) => folder.replace(/[\\/]$/, ""),
  // Started directly, without a shell: which one Claude Code uses depends on whether Git Bash is there.
  rxHook: (folder) => ({ matcher: "Bash|PowerShell", hooks: [{ type: "command", command: join(folder, "rx.exe"), args: ["--claude-hook"], timeout: 30 }] }),
  shellTools: ["Bash", "PowerShell"],
  projectCommand,
  review: (line) => reviewWindows(line),
  workerNote: workerCommands,
  shellMeaning: /[;&|`$<>\n\\%^!@{}#]|\(|\)/,
  unsandboxed: ["claude"],
  startingTiers: (tiers) => tiers.map((tier) => tier.runtimeId === "claude" ? { ...tier, writes: false } : tier),

  run(line) {
    // Text in UTF-8, and the exit code of the last command, as a shell elsewhere gives it.
    const script = `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n${line}\n$ok = $?\nif ($ok) { exit 0 }\nif ($LASTEXITCODE) { exit $LASTEXITCODE }\nexit 1`;
    return { file: shell(), args: ["-NoLogo", "-NonInteractive", "-Command", script], options: { windowsHide: true }, env: { PYTHONIOENCODING: "utf-8" } };
  },
  stopRun(child) { windows.end(child); },
  unwrap: insideShell,
  quote: (path) => /^[\w+:.\/\\-]+$/.test(path) ? path : "'" + path.replaceAll("'", "''") + "'",
  runners: { js: "node", mjs: "node", cjs: "node", sh: "bash", bash: "bash", ps1: "powershell -ExecutionPolicy Bypass -File", bat: "cmd /c", cmd: "cmd /c", jl: "julia", r: "Rscript", rb: "ruby", pl: "perl", lua: "lua", php: "php", go: "go run", m: "octave", wl: "wolframscript -file", gp: "gnuplot" },
  python: (root) => ["env", ".venv", "venv"].map((folder) => folder + "/Scripts/python.exe").find((python) => existsSync(join(root, python))) ?? "python",
  loadPty: (packaged) => require(existsSync(packaged) ? packaged : "node-pty") as typeof Pty,
  terminal: () => ({ file: shell(), args: ["-NoLogo"], env: {} }),

  key,
  // Not a device (NUL), a second stream (a.txt:b), or a name whose last dots or spaces Windows would drop.
  plain: (path) => path.split("/").every((part) => part === "" || part === "." || part === ".." || (!/[<>:"|?*\u0000-\u001f]/.test(part) && !/[. ]$/.test(part) && !devices.test(part))),
  trueName(root, path) {
    // As the folder spells it; a file that is still to be made keeps its own name in a folder spelled right.
    const spelled = (part: string): string | undefined => {
      try {
        const base = realpathSync.native(root), real = realpathSync.native(join(root, part)), found = key(real).startsWith(key(base).replace(/\/$/, "") + "/") ? real.slice(base.replace(/\\$/, "").length + 1).replaceAll("\\", "/") : undefined;
        return found !== undefined && key(found) === key(part) ? found : undefined;
      } catch { return undefined; }
    };
    if (!path) return path;
    const folder = dirname(path);
    return spelled(path) ?? (folder === "." ? path : (spelled(folder) ?? folder) + "/" + basename(path));
  },
  fromGit: (path) => normalize(path),
  git: ["-c", "core.longpaths=true", "-c", "core.safecrlf=false"],
  gitExact: ["-c", "core.autocrlf=false"],
  async convertedByGit(root, paths) {
    // Git for Windows writes CRLF unless told otherwise; agents and many editors write LF.
    const ends = await Promise.all(paths.map(async (path) => { const bytes = await readFile(join(root, path)).catch(() => undefined); return bytes && !bytes.includes(0) && bytes.includes("\n") && !bytes.includes("\r\n"); }));
    return paths.filter((_, index) => ends[index]);
  },
  likeBefore: (before, text) => before.includes("\r\n") && !/(?:^|[^\r])\n/.test(before) ? text.replace(/\r?\n/g, "\r\n") : text,
  async replace(from, to) {
    // A virus scanner or an indexer may hold a file for a moment after it was written, and Windows then refuses.
    for (let wait = 10; ; wait *= 2) {
      try { return await rename(from, to); } catch (error) {
        if (!["EPERM", "EACCES", "EBUSY"].includes((error as NodeJS.ErrnoException).code ?? "") || wait > 1500) throw error;
        await delay(wait);
      }
    }
  },
  directChat: false,
  geminiStyle: true,
  separateCommentary: true,
  sessionFolders: true,
  turnReview: true,
  holdsFolders: true,
  removeFolder: (path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
  protectedFolder(path, home) {
    const root = parse(path).root, name = basename(path);
    return path === root || path.startsWith("\\\\") || (key(dirname(path)) === key(root) && key(root) === key(parse(systemRoot).root)) || inside(home, path)
      || [systemRoot, process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.ProgramData, join(home, "AppData")].some((folder) => folder && inside(path, folder))
      || ((key(dirname(path)) === key(home) || (key(dirname(dirname(path))) === key(home) && /^OneDrive/i.test(basename(dirname(path)))))
        && (/^(?:\.|OneDrive)/i.test(name) || ["desktop", "documents", "downloads", "videos", "music", "pictures", "contacts", "favorites", "links", "saved games", "searches", "3d objects"].includes(name.toLowerCase())));
  },

  open: (path) => explorer(`"${path}"`),
  reveal: (path) => explorer(`/select,"${path}"`),
  async openWith(program, path) { await run(app(), ["--open-with", program, path], quiet); },
  async appsFor(path) { return JSON.parse((await run(app(), ["--apps-for", path], quiet)).stdout) as { name: string; path: string }[]; },
  async trashFiles(paths) { await run(app(), ["--trash-files", ...paths], quiet); },
  async trashFolder(path) { await run(app(), ["--trash-project-folder", path], quiet); },

  async zip(folder, file) {
    // The paths go in as variables: nothing in a name can become part of the script.
    const script = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($env:RYMOUX_FROM, $env:RYMOUX_TO, [IO.Compression.CompressionLevel]::Optimal, $false, [Text.Encoding]::UTF8)";
    await run(systemPowerShell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], { ...quiet, env: { ...process.env, RYMOUX_FROM: folder, RYMOUX_TO: file } });
  },
  async printSvg(input, scratch) {
    const program = edge();
    if (!program) return undefined;
    const output = join(scratch, basename(input, extname(input)) + ".pdf"), page = input + ".html", profile = join(scratch, "edge");
    const [width, height] = svgSize(await readFile(input, "utf8"));
    await mkdir(profile, { recursive: true });
    await writeFile(page, `<!doctype html><meta charset="utf-8"><style>@page{size:${width}px ${height}px;margin:0}html,body{margin:0;overflow:hidden}img{display:block;width:${width}px;height:${height}px}</style><img src="${pathToFileURL(input).href}">`);
    try {
      await run(program, ["--headless", "--disable-gpu", "--no-first-run", "--user-data-dir=" + profile, "--no-pdf-header-footer", "--print-to-pdf=" + output, pathToFileURL(page).href], { ...quiet, timeout: 30_000 });
      // Edge can hand the job to a process that outlives the launcher.
      for (let i = 0; i < 50; i++) {
        const bytes = await readFile(output).catch(() => undefined);
        if (bytes?.subarray(-64).includes("%%EOF")) return { file: output, ext: ".pdf" };
        await delay(100);
      }
      return undefined;
    } catch { return undefined; }
  },
  async toPng(input, output) {
    const script = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName PresentationCore; $from=[IO.File]::OpenRead($env:RYMOUX_FROM); $picture=[Windows.Media.Imaging.BitmapFrame]::Create($from); $png=New-Object Windows.Media.Imaging.PngBitmapEncoder; $png.Frames.Add($picture); $to=[IO.File]::Create($env:RYMOUX_TO); $png.Save($to); $to.Close(); $from.Close()";
    return run(systemPowerShell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-Command", script], { ...quiet, timeout: 30_000, env: { ...process.env, RYMOUX_FROM: input, RYMOUX_TO: output } }).then(() => true, () => false);
  },
  chineseFont: "SimSun",
  temporaryPaths: /[A-Za-z]:[\\/]+Users[\\/]+[^\\/]+[\\/]+AppData[\\/]+Local[\\/]+Temp[\\/]+[^\s()"']+/gi,
};
