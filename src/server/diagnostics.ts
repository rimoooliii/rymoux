// The error log (<data>/logs/errors.log) and the exported diagnostics: versions, the state of the CLIs and recent
// errors, for reporting a problem. Never conversation text: of an error only its first line is kept.
import { execFile } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { system } from "../system/index.js";
import { inLanguage, sayIn, type Label, type Language } from "../i18n/index.js";

const kept = 200;

/** Without the user's name, home folder, or anything that looks like a key. */
export function anonymous(text: string, home = homedir(), user = userInfo().username) {
  const name = user.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]").replaceAll(home, "~").replace(system.homeFolders, "~")
    .replace(new RegExp(`(?<![A-Za-z0-9])${name}(?![A-Za-z0-9])`, "gi"), "~")
    .replace(/\bBearer +[A-Za-z0-9._+-]+|\b(?:sk|ghp|gho|github_pat|AIza|xox[a-z])[-_A-Za-z0-9]{12,}/gi, "[redacted]");
}

export class ErrorLog {
  private file: string;
  constructor(private root: string) { this.file = join(root, "logs", "errors.log"); }
  async lines() { return (await readFile(this.file, "utf8").catch(() => "")).split("\n").filter(Boolean).slice(-kept); }
  /** At startup: keep the last entries only. */
  async trim() {
    const lines = await this.lines();
    if (lines.length === kept) await writeFile(this.file, lines.join("\n") + "\n", { mode: 0o600 });
  }
  add(source: string, message: string) {
    const line = [new Date().toISOString(), source, anonymous(message.trim().split("\n")[0]).slice(0, 300)].join("  ");
    try {
      mkdirSync(join(this.root, "logs"), { recursive: true, mode: 0o700 });
      appendFileSync(this.file, line + "\n", { mode: 0o600 });
    } catch { /* the log is only for reports */ }
  }
}

const firstLine = async (command: string, args: string[]) => {
  const { file, args: all } = system.launch(command, args);
  return (await promisify(execFile)(file, all, { shell: false, timeout: 5000 })).stdout.trim().split("\n")[0];
};

export async function diagnostics(errors: ErrorLog, runtimes: { label: string; state: string; commands: string[] }[], to: Language = "zh") {
  const states: Record<string, Label> = { connected: "已连接", "signed-out": "未登录", missing: "未安装", unknown: "无法确认" };
  const list = await Promise.all(runtimes.map(async ({ label, state, commands }) => {
    const versions = await Promise.all(commands.map(async (command) => `${command} ${await firstLine(command, ["--version"]).catch(() => sayIn(to, "（没有版本信息）"))}`));
    return `- ${label}${sayIn(to, "：")}${[states[state] ? sayIn(to, states[state]) : state, ...versions].join(sayIn(to, "；"))}`;
  }));
  const { name, version } = await system.describe();
  // Each line: time, where it happened, what was said.
  const recent = (await errors.lines()).map((line) => line.split("  ").map((part) => ["服务", "回合", "崩溃"].includes(part) ? sayIn(to, part as "服务") : inLanguage(part, to)).join("  "));
  return anonymous([sayIn(to, "Rymoux 诊断信息（不含对话内容）"), "",
    sayIn(to, "导出时间：{time}", { time: new Date().toISOString() }),
    sayIn(to, "版本：{version}", { version: process.env.RYMOUX_VERSION || sayIn(to, "开发版") }),
    sayIn(to, "基于：{base}", { base: process.env.RYMOUX_BASE || sayIn(to, "未记录") }),
    sayIn(to, "系统：{name} {version}，{machine}", { name, version: version ?? sayIn(to, "未知"), machine: process.arch }),
    "Node" + sayIn(to, "：") + process.version, "",
    sayIn(to, "各 CLI 的状态："), ...list, "",
    sayIn(to, "最近的错误（{count} 条）：", { count: recent.length }), ...recent].join("\n") + "\n");
}
