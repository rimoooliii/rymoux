// macOS. The behaviour of Rymoux for Mac, moved here unchanged.
import { execFile } from "node:child_process";
import { accessSync, chmodSync, constants, cpSync, existsSync, mkdirSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir, networkInterfaces } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import type * as Pty from "node-pty";
import { review } from "./bash.js";
import type { System } from "./types.js";

const run = promisify(execFile);
const require = createRequire(import.meta.url);
const app = () => process.env.RYMOUX_EXECUTABLE!;
const desktopDsh = "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh";
const inside = (file: string, root: string) => file === root || file.startsWith(root + "/");

const find = (command: string) => {
  const candidates = isAbsolute(command) ? [command] : (process.env.PATH ?? "").split(delimiter).map((path) => join(path, command));
  return candidates.find((path) => { try { accessSync(path, constants.X_OK); return true; } catch { return false; } });
};

async function cropSvgThumbnail(input: string, thumbnail: string, cwd: string) {
  const options = { shell: false, cwd };
  // Quick Look pads its square thumbnail on the right and bottom.
  const xpath = 'concat(/*[local-name()="svg"]/@width, "|", /*[local-name()="svg"]/@height, "|", /*[local-name()="svg"]/@viewBox)';
  try {
    const { stdout: dimensions } = await run("/usr/bin/xmllint", ["--nonet", "--xpath", xpath, input], options);
    const [svgWidth, svgHeight, box] = dimensions.trim().split("|");
    const lengths = /^(\d+(?:\.\d+)?)(px|pt|pc|cm|mm|in)?$/;
    const units = { px: 1, pt: 96 / 72, pc: 16, cm: 96 / 2.54, mm: 96 / 25.4, in: 96 };
    const pixels = (length: string) => {
      const match = lengths.exec(length.trim());
      return match ? Number(match[1]) * units[(match[2] ?? "px") as keyof typeof units] : 0;
    };
    const [, , viewWidth, viewHeight] = box.trim().split(/[\s,]+/).map(Number);
    const widthInPixels = pixels(svgWidth);
    const heightInPixels = pixels(svgHeight);
    const ratio = widthInPixels && heightInPixels ? widthInPixels / heightInPixels : viewWidth / viewHeight;
    if (!Number.isFinite(ratio) || ratio <= 0 || ratio === 1) return;
    await run("/usr/bin/osascript", ["-l", "JavaScript", "-e", cropPng, thumbnail, String(ratio)], options);
  } catch { /* The original Quick Look thumbnail remains usable. */ }
}

const cropPng = [
  'ObjC.import("AppKit"); ObjC.import("CoreGraphics");',
  "function run(args) {",
  "  const source = $.NSBitmapImageRep.imageRepWithContentsOfFile(args[0]);",
  "  const size = source.pixelsWide;",
  "  if (!size || size !== source.pixelsHigh) return;",
  "  const ratio = Number(args[1]);",
  "  const width = Math.max(1, Math.min(size, Math.round(size * ratio)));",
  "  const height = Math.max(1, Math.min(size, Math.round(size / ratio)));",
  "  const crop = $.CGImageCreateWithImageInRect(source.CGImage, $.CGRectMake(0, 0, width, height));",
  "  const png = $.NSBitmapImageRep.alloc.initWithCGImage(crop).representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $());",
  "  if (!png.writeToFileAtomically(args[0], true)) throw new Error('PNG write failed');",
  "}",
].join("\n");

export const mac: System = {
  async describe() {
    return { name: "macOS", version: (await run("/usr/bin/sw_vers", ["-productVersion"], { shell: false, timeout: 5000 }).catch(() => undefined))?.stdout.trim().split("\n")[0] };
  },
  dataFolder: () => join(homedir(), ".local-ai-client"),
  homeFolders: /\/Users\/[^/\s"':]+/g,
  proxiesNames: () => Object.entries(networkInterfaces()).some(([name, entries]) => name.startsWith("utun") &&
    Boolean(entries?.some((entry) => entry.address === "198.18.0.1"))),

  environment: () => ({ ...process.env }),
  find,
  launch: (file, args) => ({ file, args }),
  end: (child) => { child.kill("SIGKILL"); },
  dsh: () => existsSync(desktopDsh) ? desktopDsh : "dsh",
  // The Claude Code adapter goes into ~/.local, which needs no administrator password and is always on Rymoux's PATH.
  perModelEffort: false, googleCheckMs: 5000,
  installGuide: {
    claude: { install: [{ command: "claude", run: "curl -fsSL https://claude.ai/install.sh | bash" },
      { command: "claude-agent-acp", run: "npm install -g --prefix ~/.local @agentclientprotocol/claude-agent-acp@0.116.0" }],
      login: ["claude", "auth", "login"], note: "在终端依次运行下面的命令，再点“重新检测”。npm 随 Node.js 安装（nodejs.org）。" },
    codex: { install: [{ command: "codex", run: "curl -fsSL https://chatgpt.com/codex/install.sh | sh" }],
      login: ["codex", "login"], note: "在终端依次运行下面的命令，再点“重新检测”。" },
    google: { install: [{ command: "agy", run: "curl -fsSL https://antigravity.google/cli/install.sh | bash" }],
      login: ["agy", "login"], note: "在终端依次运行下面的命令，再点“重新检测”。" },
  },
  signIn: (command, args) => [(find(command) ?? join(homedir(), ".local/bin", command)).replace(homedir() + "/", "~/"), ...args].join(" "),
  onPath: (folder) => folder.replace(/\/$/, ""),
  rxHook: (folder) => ({ matcher: "Bash", hooks: [{ type: "command", command: JSON.stringify(join(folder, "rx")) + " --claude-hook", timeout: 30 }] }),
  shellTools: ["Bash"],
  projectCommand: null,
  review,
  workerNote: "",
  shellMeaning: /[;&|`$<>\n\\]|\(|\)/,
  unsandboxed: [],
  startingTiers: (tiers) => tiers,

  // A login shell, for the PATH of the user's terminal. A process group of its own, so that stopping reaches what it started.
  run: (line) => ({ file: process.env.SHELL ?? "/bin/zsh", args: ["-lc", line], options: { detached: true }, env: {} }),
  stopRun(child, again) {
    // Asked a second time: a program that ignored the first request is ended.
    if (child.pid) try { process.kill(-child.pid, again ? "SIGKILL" : "SIGTERM"); } catch { /* it just ended */ }
  },
  unwrap(line) {
    const wrapped = /^(?:\/\S+\/)?(?:ba|z)?sh -l?i?c (['"])([\s\S]*)\1$/.exec(line);
    return wrapped && !wrapped[2].includes(wrapped[1]) ? wrapped[2].trim() : line;
  },
  quote: (path) => /^[\w@%+=:,./-]+$/.test(path) ? path : "'" + path.replaceAll("'", "'\\''") + "'",
  runners: { js: "node", mjs: "node", cjs: "node", sh: "bash", bash: "bash", zsh: "zsh", jl: "julia", r: "Rscript", rb: "ruby", pl: "perl", lua: "lua", php: "php", go: "go run", swift: "swift", m: "octave", wl: "wolframscript -file", gp: "gnuplot" },
  python: (root) => ["env", ".venv", "venv"].map((folder) => folder + "/bin/python").find((python) => existsSync(join(root, python))) ?? "python3",
  /** The Mac app carries the few files of node-pty it needs. In development they are copied from the package, whose
   * helper program is published without the permission to run. */
  loadPty(packaged, data) {
    if (existsSync(packaged)) return require(packaged) as typeof Pty;
    const source = dirname(require.resolve("node-pty/package.json")), copy = join(data, "node-pty"), native = join("prebuilds", process.platform + "-" + process.arch);
    if (!existsSync(copy)) {
      mkdirSync(join(copy, "prebuilds"), { recursive: true, mode: 0o700 });
      for (const part of ["package.json", "lib", native]) cpSync(join(source, part), join(copy, part), { recursive: true });
      chmodSync(join(copy, native, "spawn-helper"), 0o755);
    }
    return require(copy) as typeof Pty;
  },
  // Without macOS's "Restored session" lines, which belong to the Terminal app's windows.
  terminal: () => ({ file: process.env.SHELL ?? "/bin/zsh", args: ["-l"], env: { SHELL_SESSIONS_DISABLE: "1" } }),

  key: (path) => path,
  plain: () => true,
  trueName: (_root, inside) => inside,
  fromGit: (path) => path,
  git: [],
  gitExact: [],
  convertedByGit: async () => [],
  likeBefore: (_before, text) => text,
  replace: (from, to) => rename(from, to),
  directChat: true,
  geminiStyle: false,
  separateCommentary: false,
  sessionFolders: false,
  turnReview: false,
  holdsFolders: false,
  removeFolder: (path) => rm(path, { recursive: true, force: true }),
  protectedFolder: (path, home) => dirname(path) === "/" || inside(home, path)
    || ["/System", "/Library", "/Applications", "/usr", "/bin", "/sbin", "/private/etc", "/private/var/db", join(home, "Library"), join(home, ".Trash")].some((root) => inside(path, root))
    || (dirname(path) === home && (basename(path).startsWith(".") || ["Desktop", "Documents", "Downloads", "Movies", "Music", "Pictures", "Public", "Applications"].includes(basename(path)))),

  async open(path) { await run("open", [path], { shell: false }); },
  async reveal(path) { await run("open", ["-R", path], { shell: false }); },
  async openWith(program, path) { await run("open", ["-a", program, path], { shell: false }); },
  async appsFor(path) { return JSON.parse((await run(app(), ["--apps-for", path], { shell: false })).stdout) as { name: string; path: string }[]; },
  async trashFiles(paths) { await run(app(), ["--trash-files", ...paths], { shell: false }); },
  async trashFolder(path) { await run(app(), ["--trash-project-folder", path], { shell: false }); },

  async zip(folder, file) { await run("/usr/bin/ditto", ["-c", "-k", folder, file], { shell: false }); },
  async printSvg(input, scratch) {
    const options = { shell: false, cwd: scratch };
    const output = join(scratch, basename(input).replace(/\.[^.]*$/, "") + ".pdf");
    if (process.env.RYMOUX_EXECUTABLE) {
      try {
        await run(app(), ["--svg-to-pdf", input, output], options);
        return { file: output, ext: ".pdf" };
      } catch { /* Quick Look is the remaining conversion path. */ }
    }
    try {
      await run("/usr/bin/qlmanage", ["-t", "-s", "2400", "-o", scratch, input], options);
      const thumbnail = input + ".png";
      await cropSvgThumbnail(input, thumbnail, scratch);
      accessSync(thumbnail);
      return { file: thumbnail, ext: ".png" };
    } catch { return undefined; }
  },
  async toPng(input, output) {
    return run("/usr/bin/sips", ["-s", "format", "png", input, "--out", output], { shell: false, cwd: dirname(output) }).then(() => true, () => false);
  },
  chineseFont: "Songti SC",
  temporaryPaths: /(?:\/private)?\/(?:var\/folders|tmp)\/[^\s()"']+/g,
};
