// Builds Rymoux for Windows. Usage: node scripts/build-windows.mjs [stage]
//   stage: only lays out what the shell runs with, in desktop/windows/stage, with this computer's Node (for trying the
//   shell on a Mac, see docs/windows.md); without it: the installer as well, on Windows, in dist/windows.
// No agent CLI is included: users install them, and the runtime check shows the commands.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);
const version = JSON.parse(readFileSync("desktop/windows/tauri.conf.json", "utf8")).version;
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
if ([JSON.parse(readFileSync("package.json", "utf8")).version, lock.version, lock.packages[""].version].some(value => value !== version)) {
  throw new Error("Windows version mismatch");
}
const onWindows = process.platform === "win32", stageOnly = process.argv[2] === "stage";
if (!onWindows && !stageOnly) { console.error("安装包要在 Windows 上构建；在这里只能用：node scripts/build-windows.mjs stage"); process.exit(1); }
const shell = join(root, "desktop", "windows"), stage = join(shell, "stage"), app = join(stage, "app"), pages = join(stage, "pages");
const run = (file, args, options = {}) => execFileSync(file, args, { stdio: "inherit", ...options });
const node = (...args) => run(process.execPath, args);

rmSync(stage, { recursive: true, force: true });
for (const folder of [join(app, "bin"), pages]) mkdirSync(folder, { recursive: true });
node("node_modules/vite/bin/vite.js", "build", "--mode", "windows", "--outDir", join(app, "dist"), "--emptyOutDir");
node("scripts/bundle-server.mjs", join(app, "src", "server"));
cpSync(join(root, "LICENSE"), join(app, "LICENSE.txt"));

// Keep the variable fonts and their OFL notices together in the offline installer.
for (const file of readdirSync(join(shell, "fonts"))) {
  if (file.endsWith(".txt")) cpSync(join(shell, "fonts", file), join(app, file));
}

// Source Han Serif for the page: Windows has no typeface like the Mac's Songti. The official file, by commit and checksum.
const font = { from: "https://raw.githubusercontent.com/adobe-fonts/source-han-serif/7889f11bf31170b5d092a083b357c8c8130f89e0/", cache: join(root, "dist", "windows-font-cache"),
  files: [["Variable/WOFF2/OTF/Subset/SourceHanSerifCN-VF.otf.woff2", "808cb3203bb9cdd6b166a8a656a0c7608a7dc2a31c41c2cd0374550cae445471", join(app, "dist", "assets", "source-han-serif.woff2")],
    ["LICENSE.txt", "9ff5bb567e1b92c801fc1069e5fbf992ff8efccacb9db94e5959a5b3ba9bb903", join(app, "SourceHanSerif-LICENSE.txt")]] };
mkdirSync(font.cache, { recursive: true });
for (const [path, sum, to] of font.files) {
  const kept = join(font.cache, sum);
  const bytes = existsSync(kept) ? readFileSync(kept) : Buffer.from(await (await fetch(font.from + path)).arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== sum) throw new Error("not the expected file: " + path);
  writeFileSync(kept, bytes);
  writeFileSync(to, bytes);
}

const program = (name) => onWindows ? name + ".exe" : name;
cpSync(process.execPath, join(app, "bin", program("node")));
if (!onWindows) chmodSync(join(app, "bin", "node"), 0o755);
cpSync(join(shell, "parent-lifetime.mjs"), join(app, "parent-lifetime.mjs"));
// KaTeX's style and fonts for HTML export: the server bundle carries no node_modules.
mkdirSync(join(app, "katex", "fonts"), { recursive: true });
cpSync("node_modules/katex/dist/katex.min.css", join(app, "katex", "katex.min.css"));
for (const file of readdirSync("node_modules/katex/dist/fonts").filter((name) => name.endsWith(".woff2"))) cpSync("node_modules/katex/dist/fonts/" + file, join(app, "katex", "fonts", file));
// The terminal's native part, without its debugging symbols.
const native = `${process.platform}-${process.arch}`, pty = join(app, "node-pty");
for (const part of ["package.json", "LICENSE", "lib", "prebuilds/" + native]) cpSync(join("node_modules/node-pty", part), join(pty, part), { recursive: true, filter: (path) => !/\.(?:map|pdb|test\.js)$/.test(path) });
if (!onWindows) chmodSync(join(pty, "prebuilds", native, "spawn-helper"), 0o755);
cpSync(join(shell, "shell", "start.html"), join(pages, "start.html"));

// Tauri embeds these pages into the executable. They do not show up as installed files.
const embedded = readdirSync(pages);
if (embedded.length !== 1 || embedded[0] !== "start.html") throw new Error("Unexpected embedded window: " + embedded.join(", "));
node("scripts/check-windows-payload.mjs", app);

const cargo = (...args) => run("cargo", args, { cwd: shell });
cargo("build", "--release", "-p", "rx");
const target = JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1", "--no-deps"], { cwd: shell, encoding: "utf8" })).target_directory;
cpSync(join(target, "release", program("rx")), join(app, "bin", program("rx")));
if (stageOnly) { console.log("staged: " + app); process.exit(0); }

const notices = execFileSync(process.execPath, ["scripts/third-party-notices.mjs", "Rymoux", "x86_64-pc-windows-msvc"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
writeFileSync(join(app, "THIRD-PARTY-NOTICES.txt"), notices);
// Nothing but the app itself: no source maps, notes, tests or logs.
const extra = readdirSync(stage, { recursive: true }).filter((path) => /\.(?:map|md|ndjson|jsonl|pdb)$|(?:^|[\\/])(?:docs|tasks|tests|fixtures|\.git)(?:[\\/]|$)/.test(path));
if (extra.length) { console.error("包里有不该带的文件：\n" + extra.join("\n")); process.exit(1); }

const base = process.env.RYMOUX_BASE ?? execFileSync("git", ["describe", "--always", "--dirty"], { encoding: "utf8" }).trim();
// The builder's folders stay out of the program's messages.
const flags = [process.env.USERPROFILE, root].filter(Boolean).map((folder) => `--remap-path-prefix=${folder.replace(/[\\/]$/, "")}=.`).join(" ");
// Faster lossless packing for local iterations. Keep the standard compression for distribution.
const local = process.argv[2] === "local";
const packing = local ? ["--config", JSON.stringify({ bundle: { windows: { nsis: { compression: "zlib" } } } })] : [];
run(process.execPath, [join(root, "node_modules/@tauri-apps/cli/tauri.js"), "build", ...packing], { cwd: shell, env: { ...process.env, RYMOUX_BASE: base, RUSTFLAGS: flags } });
node("scripts/check-windows-payload.mjs", join(target, "release", "Rymoux.exe"));
const made = join(target, "release", "bundle", "nsis");
const installer = readdirSync(made).find(name => name.startsWith(`Rymoux_${version}_`) && name.endsWith("-setup.exe"));
if (!installer) throw new Error(`Missing Rymoux ${version} installer`);
const out = local ? join(root, "dist", "windows-dev", version) : join(root, "dist", "windows");
mkdirSync(out, { recursive: true });
cpSync(join(made, installer), join(out, installer));
node("scripts/scan-private.mjs", stage, join(target, "release", "Rymoux.exe"), join(out, installer));
const sum = createHash("sha256").update(readFileSync(join(out, installer))).digest("hex");
writeFileSync(join(out, basename(installer) + ".sha256"), `${sum}  ${installer}\n`);
console.log(`${installer}（基于 ${base}）\nSHA256 ${sum}`);
