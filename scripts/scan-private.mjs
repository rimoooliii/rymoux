// Scan files and folders for traces of the person who built them: user name, home folder, git e-mail, host names,
// and strings shaped like API keys. Usage: node scripts/scan-private.mjs <path>…  Exits 1 when anything is found.
import { execFileSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { homedir, hostname, userInfo } from "node:os";
import { basename, join } from "node:path";
import { inflateSync } from "node:zlib";

const ask = (command, args) => { try { return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };
// The configured address and every one in this repository's history (git makes one up when none is configured).
const mails = [...new Set([ask("git", ["config", "user.email"]), ...ask("git", ["log", "--format=%ae%n%ce"]).split("\n")])].filter(Boolean);
if (!mails.length) { console.error("没有读到 git 邮箱，请在仓库目录里运行"); process.exit(1); }
const wanted = [
  ["用户名", userInfo().username], ["主目录", homedir()],
  // GitHub's noreply addresses are made to be public.
  ...mails.filter((mail) => !/noreply/i.test(mail)).map((mail) => ["git 邮箱", mail]),
  ...[hostname(), hostname().replace(/\.local$/, ""), ask("scutil", ["--get", "LocalHostName"]), ask("scutil", ["--get", "ComputerName"])].map((name) => ["主机名", name]),
].filter(([, value]) => value);

const quote = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Files are searched as bytes (latin1), as UTF-8 and as UTF-16; a name counts only as a whole word.
const rules = [...new Map(wanted.map(([kind, value]) => [value.toLowerCase(), [kind, value]])).values()].flatMap(([kind, value]) => {
  const bytes = Buffer.from(value, "utf8").toString("latin1"), wide = Buffer.from(value, "utf16le").toString("latin1");
  // A one-letter host is also a JS variable, a drive letter and an arbitrary byte.
  // Match these names in UNC paths, URLs, machine metadata and as entire values.
  if (kind === "主机名" && value.length === 1) {
    const host = (name, gap) => {
      const prefix = ["://", "computername=", "hostname=", "host=", "host: ", "machine: "]
        .map(part => quote([...part].join(gap) + gap)).join("|");
      const slash = quote("\\" + gap);
      const unc = "(?:^|[\\s=:\"']" + gap + ")" + slash + slash + quote(name) + slash + "(?!\\\\)";
      return new RegExp("^" + quote(name) + "$|" + unc + "|(?:" + prefix + ")" + quote(name) + "(?![a-z0-9])", "i");
    };
    return [[kind, host(bytes, "")], [kind, host(wide, "\0")]];
  }
  return [[kind, new RegExp(`(?<![A-Za-z0-9])${quote(bytes)}(?![A-Za-z0-9])`, "i")], [kind, new RegExp(`(?<![A-Za-z0-9]\0)${quote(wide)}(?![A-Za-z0-9])`, "i")]];
});
rules.push(["形似密钥", /(?<![A-Za-z0-9_-])(?:sk-(?:ant|proj|svcacct|admin)-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[0-9A-Z]{16}|AIza[A-Za-z0-9_-]{35}|xox[abprs]-[A-Za-z0-9-]{20,})(?![A-Za-z0-9])/],
  ["私钥", /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----\s+[A-Za-z0-9+/=]{40}/]);

let found = 0, files = 0;
function search(text, where) {
  for (const [kind, pattern] of rules) {
    const match = pattern.exec(text);
    if (!match) continue;
    found++;
    console.error("发现" + kind + "：" + where + "（位置 " + match.index + "）");
  }
}
function visit(path) {
  search(Buffer.from(basename(path), "utf8").toString("latin1"), path + "（文件名）");
  const info = lstatSync(path);
  if (info.isSymbolicLink()) return search(Buffer.from(readlinkSync(path), "utf8").toString("latin1"), path + "（链接目标）");
  if (info.isDirectory()) { for (const name of readdirSync(path)) visit(join(path, name)); return; }
  if (!info.isFile()) return;
  files++;
  const text = readFileSync(path).toString("latin1");
  search(text, path);
  // Compressed parts of a PDF (its metadata and object streams).
  if (text.startsWith("%PDF")) for (const [, body] of text.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    try { search(inflateSync(Buffer.from(body, "latin1")).toString("latin1"), path + "（PDF 压缩内容）"); } catch { /* not Flate */ }
  }
}
const paths = process.argv.slice(2);
if (!paths.length) { console.error("用法：node scripts/scan-private.mjs <路径>…"); process.exit(2); }
paths.forEach(visit);
if (found) { console.error(`隐私扫描未通过：${found} 处。`); process.exit(1); }
console.log(`隐私扫描通过：${files} 个文件。`);
