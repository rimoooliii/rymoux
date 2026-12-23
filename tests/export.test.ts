import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { collectExportImages } from "../src/server/export.js";
import { createApp } from "../src/server/index.js";
import { record, Store } from "../src/server/store.js";
import { remove, onWindows } from "./here.js";

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/wcAAgAB/aw2RBcAAAAASUVORK5CYII=", "base64");

test("collects workspace images, embedded SVG, turn figures and image attachments while rejecting escaped paths", async () => {
  const temp = await mkdtemp(join(tmpdir(), "rymoux-export-unit-"));
  const cwd = join(temp, "work");
  try {
    await mkdir(cwd);
    await writeFile(join(cwd, "local figure.svg"), svg);
    await writeFile(join(cwd, "generated.png"), png);
    await writeFile(join(cwd, "attach.png"), png);
    await writeFile(join(temp, "outside.svg"), svg);
    await symlink(join(temp, "outside.svg"), join(cwd, "escape.svg"));
    const text = [
      "![相对](local%20figure.svg)", "![绝对][within]", "![目录外][outside]", "![越界](../outside.svg)",
      "![链接越界](escape.svg)", "![外链](https://example.test/blocked.svg)",
      "\x60\x60\x60svg\n" + svg + "\n\x60\x60\x60",
      "[within]: <" + join(cwd, "local figure.svg") + ">\n[outside]: " + join(temp, "outside.svg"),
    ].join("\n\n");
    const reply = record("assistant", text, { figures: ["generated.png", "local figure.svg"], attachments: [
      { kind: "image", path: "attach.png", name: "附件图.png", mimeType: "image/png", size: png.length },
    ] });
    const { entries, images } = await collectExportImages([reply], cwd);
    expect(images.map(({ name, path }) => [name, path])).toEqual([
      ["figure-1.svg", "local figure.svg"], ["figure-2.svg", undefined], ["figure-3.png", "generated.png"], ["figure-4.png", "attach.png"],
    ]);
    expect(images[1].data.toString()).toBe(svg);
    const parts = entries[0].filter((part) => typeof part !== "string");
    expect(parts.map((part) => [part.label, part.image?.name])).toEqual([
      ["相对", "figure-1.svg"], ["绝对", "figure-1.svg"], ["目录外", undefined], ["越界", undefined],
      ["链接越界", undefined], ["外链", undefined], ["内嵌 SVG", "figure-2.svg"],
      ["generated.png", "figure-3.png"], ["附件图.png", "figure-4.png"],
    ]);
    expect(entries[0].filter((part) => typeof part === "string").join("")).not.toContain("[outside]:");
  } finally { await remove(temp); }
});

test("rewrites ZIP Markdown to bundled filenames and keeps selected messages in timeline order", async () => {
  const temp = await mkdtemp(join(tmpdir(), "rymoux-export-zip-"));
  const store = new Store(join(temp, "data"));
  const cwd = join(temp, "workspace");
  try {
    await mkdir(cwd);
    await writeFile(join(cwd, "plot.svg"), svg);
    const { app } = await createApp({ store, port: 4317, token: "export-fixture" });
    const session = await store.create({ cwd, title: "两幅图" }, "google");
    const first = record("user", "选择甲\n\n![图甲](" + join(cwd, "plot.svg") + ")");
    const skipped = record("user", "排除乙");
    const last = record("assistant", "选择丙\n\n![图丙](plot.svg)");
    for (const item of [first, skipped, last]) await store.append(session.id, item);
    const headers = { host: "127.0.0.1:4317", cookie: "rymoux=export-fixture" };
    const response = await app.request("/api/sessions/" + session.id + "/export?format=md&ids=" + last.id + "," + first.id, { headers });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/zip");
    expect(response.headers.get("content-disposition")).toContain("filename*=UTF-8''" + encodeURIComponent("两幅图.zip"));
    const archive = join(temp, "export.zip");
    await writeFile(archive, Buffer.from(await response.arrayBuffer()));
    const files = join(temp, "archive");
    await mkdir(files);
    // As the user would open it: with what the system has for ZIP files.
    if (onWindows) await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($env:RYMOUX_FROM, $env:RYMOUX_TO)"], { env: { ...process.env, RYMOUX_FROM: archive, RYMOUX_TO: files } });
    else await promisify(execFile)("/usr/bin/ditto", ["-x", "-k", archive, files]);
    const markdown = await readFile(join(files, "两幅图.md"), "utf8");
    expect(markdown).toContain("![图甲](<figures/figure-1.svg>)");
    expect(markdown).toContain("![图丙](<figures/figure-1.svg>)");
    expect(markdown.indexOf("选择甲")).toBeLessThan(markdown.indexOf("选择丙"));
    expect(markdown).not.toContain("排除乙");
    expect(markdown).not.toContain(cwd);
    expect(await readFile(join(files, "figures", "figure-1.svg"), "utf8")).toBe(svg);
  } finally { await remove(temp); }
});
