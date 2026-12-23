// Decide whether a permission request is plain figure work that can be approved without asking:
// writing files under <cwd>/figures/, or running a plotting / TeX tool on files under figures/.
// Anything with shell control characters, inline code (python -c / -m) or paths outside figures/ still asks.
import { isAbsolute, relative, resolve, sep } from "node:path";
import { system } from "../system/index.js";
import type { Permission } from "./types.js";

const tools = new Set(["python", "python3", "lualatex", "xelatex", "pdflatex", "latexmk", "pdftocairo", "dvisvgm", "mmdc", "gnuplot", "asy", "rsvg-convert"]);
const figureFile = /\.(?:svg|png|pdf|py|tex|tikz|mmd|json|csv|dat|txt|gp|asy)$/i;

function insideFigures(cwd: string, path: string) {
  const absolute = isAbsolute(path) ? resolve(path) : resolve(cwd, path);
  const inside = relative(resolve(cwd, "figures"), absolute);
  return inside !== "" && !inside.startsWith("..") && !isAbsolute(inside) && !inside.split(sep).includes("..");
}

function words(command: string) {
  const result: string[] = [];
  for (const match of command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) result.push(match[1] ?? match[2] ?? match[3]);
  return result;
}

export function figureCommand(cwd: string, raw: string) {
  let command = raw.trim();
  const wrapped = /^(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(command);
  if (wrapped) command = wrapped[2].trim();
  if (system.shellMeaning.test(command)) return false;
  const [program, ...args] = words(command);
  const file = program?.split("/").at(-1) ?? "";
  const name = /^python3(?:\.\d+)?$/.test(file) ? "python3" : file;
  if (!tools.has(name)) return false;
  if (/^python/.test(name) && args.some((arg) => arg === "-c" || arg === "-m" || arg.startsWith("-c") || arg.startsWith("-m"))) return false;
  let touchesFigures = false;
  for (const arg of args) {
    const value = arg.startsWith("-") ? arg.split("=").slice(1).join("=") : arg;
    if (!value) continue;
    const looksLikePath = value.includes("/") || figureFile.test(value);
    if (!looksLikePath) continue;
    if (!insideFigures(cwd, value)) return false;
    touchesFigures = true;
  }
  return touchesFigures;
}

export function isFigureWork(cwd: string | undefined, permission: Permission) {
  if (!cwd) return false;
  if (permission.command) return figureCommand(cwd, permission.command);
  const paths = permission.paths ?? [];
  if (!paths.length || !["edit", undefined].includes(permission.kind)) return false;
  return paths.every((path) => figureFile.test(path) && insideFigures(cwd, path));
}

export function allowOnce(permission: Permission) {
  // Only a one-time allowance: "always allow" would outlive this figure and widen the agent's permissions.
  return permission.options.find(({ kind }) => kind === "allow_once");
}
