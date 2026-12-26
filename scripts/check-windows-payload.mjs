// Inspect both the staged web/service files and the native executable. Also usable
// on an extracted installer: node scripts/check-windows-payload.mjs <app> <Rymoux.exe>
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const files = process.argv.slice(2);
if (!files.length) throw new Error("Expected a Windows application directory or executable");
const forbidden = /rymoux:companion|watchCompanion|allow-companion|companion[\\/]desktop\.html|mya[-_](?:visible|floating|pass_through|move|scale|menu|place|height)|桌面伴随 Mya|Mya, your desktop companion|Show Mya|["'`]companion ["'`]/;
for (const path of files) {
  if (!statSync(path).isDirectory()) {
    const bytes = readFileSync(path);
    if (forbidden.test(bytes.toString()) || forbidden.test(bytes.toString("utf16le")) || forbidden.test(bytes.toString("utf16le", 1))) {
      throw new Error("Unexpected window commands in " + path);
    }
    continue;
  }
  for (const entry of readdirSync(path, { recursive: true, withFileTypes: true })) {
    const file = join(entry.parentPath, entry.name);
    if (/^(companion|mya)(\.|$)/i.test(entry.name) ||
        (entry.isFile() && /\.(?:html|m?js|css|json)$/i.test(entry.name) && forbidden.test(readFileSync(file, "utf8")))) {
      throw new Error("Unexpected desktop component in " + relative(path, file));
    }
  }
}
