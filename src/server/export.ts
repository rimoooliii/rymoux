import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { RootContent } from "mdast";
import { accessibleFile, FileError } from "./files.js";
import type { Message, SessionMeta } from "./types.js";
import katex from "katex";
import { protectTableMathPipes } from "../web/protectTableMathPipes.js";
import { isolateDisplayMath, slashNotation } from "../web/displayMath.js";
import { inkMarkdown } from "../web/ink.js";
import { youngTableaux } from "../web/tableau.js";
import { plainLayers } from "../web/layers.js";
import { sayIn, type Language } from "../i18n/index.js";

export const exportFormats = ["md", "jsonl", "html", "pdf", "latex"] as const;
export type ExportFormat = typeof exportFormats[number];
type Extension = Exclude<ExportFormat, "latex"> | "zip";
const types: Record<Extension, string> = {
  md: "text/markdown; charset=utf-8", jsonl: "application/x-ndjson", html: "text/html; charset=utf-8",
  pdf: "application/pdf", zip: "application/zip",
};
const run = promisify(execFile);

interface ExportImage { name: string; mime: string; label: string; data: Buffer; path?: string }
interface Picture { label: string; image?: ExportImage }
type Fragment = string | Picture;

function within(root: string, target: string) {
  const path = relative(root, target);
  return path && !isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep) ? path : undefined;
}

function missingImage(error: unknown) {
  return error instanceof FileError || ["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "");
}

async function workspaceFile(root: string, path: string) {
  try { return await accessibleFile(root, path); }
  catch (error) { if (!missingImage(error)) throw error; }
}

function imagePath(source: string, cwd: string, root: string) {
  if (!source || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(source)) return;
  try {
    const path = decodeURIComponent(source.split(/[?#]/, 1)[0]);
    if (path.split("/").includes("..")) return;
    return isAbsolute(path) ? within(cwd, path) ?? within(root, path) : path;
  } catch (error) { if (!(error instanceof URIError)) throw error; }
}

const markdownLabel = (value: string) => value.replace(/[\r\n]+/g, " ").replace(/[\\[\]]/g, "\\$&");
const imageLabel = (path: string, to: Language) => basename(path.split(/[?#]/, 1)[0]) || sayIn(to, "图片");

export async function collectExportImages(messages: Message[], cwd?: string, ink: "span" | "plain" = "plain", to: Language = "zh") {
  const root = cwd ? await realpath(cwd).catch((error) => {
    if (!missingImage(error)) throw error;
    return undefined;
  }) : undefined;
  const images: ExportImage[] = [];
  const byFile = new Map<string, ExportImage>();
  function addImage(label: string, mime: string, ext: string, data: Buffer, path?: string) {
    const image = { name: "figure-" + (images.length + 1) + ext, mime, label, data, path };
    images.push(image);
    return image;
  }
  async function picture(source: string, label: string): Promise<Picture> {
    const path = cwd && root ? imagePath(source, cwd, root) : undefined;
    const file = root && path ? await workspaceFile(root, path) : undefined;
    let image: ExportImage | undefined;
    if (root && file?.type.image) {
      image = byFile.get(file.absolute);
      if (!image) {
        image = addImage(imageLabel(source, to), file.type.mime, file.type.ext, await readFile(file.absolute), relative(root, file.absolute));
        byFile.set(file.absolute, image);
      }
    }
    return { image, label: label || imageLabel(source, to) };
  }

  const entries: Fragment[][] = [];
  for (const message of messages) {
    const sender = message.origin === "delegation" ? sayIn(to, "后台任务报告") : message.role === "user" ? sayIn(to, "用户") : [message.runtimeId ?? sayIn(to, "助手"), message.model].filter(Boolean).join(" · ");
    // Same math clean-up as the chat view, so an export reads like the conversation did.
    const body = inkMarkdown(isolateDisplayMath(slashNotation(plainLayers(message.content))), ink);
    const nodes: RootContent[] = [];
    function visit(node: RootContent) {
      nodes.push(node);
      if ("children" in node) for (const child of node.children) visit(child);
    }
    for (const node of fromMarkdown(body).children) visit(node);
    const definitions = new Map<string, string>();
    const imageRefs = new Set<string>();
    const textRefs = new Set<string>();
    for (const node of nodes) if (node.type === "definition" && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
    for (const node of nodes) {
      if (node.type === "imageReference") imageRefs.add(node.identifier);
      if (node.type === "linkReference") textRefs.add(node.identifier);
    }

    const parts: Fragment[] = ["## " + sender + "\n\n"];
    const shown = new Set<ExportImage>();
    let offset = 0;
    for (const node of nodes) {
      const span = node.position;
      if (span?.start.offset === undefined || span.end.offset === undefined || span.start.offset < offset) continue;
      if (node.type === "definition" && imageRefs.has(node.identifier) && !textRefs.has(node.identifier)) {
        parts.push(body.slice(offset, span.start.offset));
        offset = span.end.offset;
        continue;
      }
      let item: Picture;
      if (node.type === "image" || node.type === "imageReference") {
        const url = node.type === "image" ? node.url : definitions.get(node.identifier);
        if (!url) continue;
        item = await picture(url, node.alt ?? "");
      } else if (node.type === "code" && node.lang?.toLowerCase() === "svg") {
        const label = sayIn(to, "内嵌 SVG");
        item = { label, image: addImage(label, "image/svg+xml", ".svg", Buffer.from(node.value)) };
      } else continue;
      parts.push(body.slice(offset, span.start.offset), item);
      offset = span.end.offset;
      if (item.image) shown.add(item.image);
    }
    parts.push(body.slice(offset));
    for (const source of message.figures ?? []) {
      const item = await picture(source, "");
      if (!item.image || !shown.has(item.image)) parts.push("\n\n", item);
      if (item.image) shown.add(item.image);
    }
    for (const file of message.attachments ?? []) {
      if (file.kind === "image") {
        const item = await picture(file.path, file.name);
        if (!item.image || !shown.has(item.image)) parts.push("\n\n", item);
        if (item.image) shown.add(item.image);
      } else {
        parts.push("\n\n- [" + markdownLabel(file.name) + "](<" + file.path.replace(/>/g, "%3E") + ">)");
      }
    }
    entries.push(parts);
  }
  return { entries, images, root };
}

function titleStem(title: string) {
  const stem = Buffer.from(title).toString("utf8").replace(/[\u0000-\u001f\u007f\\/:*?"<>|]+/g, " ").trim();
  return [...stem].slice(0, 60).join("") || "Rymoux";
}

function markdownDocument(title: string, entries: Fragment[][], references: Map<ExportImage, string>, warnings: string[], to: Language) {
  const blocks = entries.map((parts) => parts.map((part) => {
    if (typeof part === "string") return part;
    const link = part.image && references.get(part.image);
    const label = markdownLabel(part.label);
    return link ? "![" + label + "](<" + link + ">)" : sayIn(to, "〔图：{label}〕", { label });
  }).join(""));
  const notice = warnings.length ? [sayIn(to, "**导出提示**　以下图片无法转换，已保留占位文字：{names}。", { names: warnings.map(markdownLabel).join(sayIn(to, "、")) })] : [];
  return ["# " + title.replace(/[\r\n]+/g, " "), ...blocks, ...notice].join("\n\n") + "\n";
}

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

async function printImage(image: ExportImage, root: string | undefined, scratch: string) {
  if (image.mime === "image/png" || image.mime === "image/jpeg") return { data: image.data, ext: extname(image.name) };
  const name = image.name.slice(0, -extname(image.name).length);
  const input = join(scratch, image.name);
  await writeFile(input, image.data, { mode: 0o600 });
  const options = { shell: false, cwd: scratch };
  if (image.mime === "image/svg+xml") {
    if (root && image.path) {
      const sibling = await workspaceFile(root, image.path.replace(/\.svg$/i, ".pdf"));
      if (sibling?.type.mime === "application/pdf") return { data: await readFile(sibling.absolute), ext: ".pdf" };
    }
    const output = join(scratch, name + ".pdf");
    try {
      await run("rsvg-convert", ["--format=pdf", "--output", output, input], options);
      return { data: await readFile(output), ext: ".pdf" };
    } catch {
      if (process.platform !== "darwin") return;
    }
    if (process.env.RYMOUX_EXECUTABLE) {
      try {
        await run(process.env.RYMOUX_EXECUTABLE, ["--svg-to-pdf", input, output], options);
        return { data: await readFile(output), ext: ".pdf" };
      } catch { /* Quick Look is the remaining conversion path. */ }
    }
    try {
      await run("/usr/bin/qlmanage", ["-t", "-s", "2400", "-o", scratch, input], options);
      const thumbnail = input + ".png";
      await cropSvgThumbnail(input, thumbnail, scratch);
      return { data: await readFile(thumbnail), ext: ".png" };
    } catch { return; }
  }
  if (process.platform === "darwin") {
    const output = join(scratch, name + ".png");
    try {
      await run("/usr/bin/sips", ["-s", "format", "png", input, "--out", output], options);
      return { data: await readFile(output), ext: ".png" };
    } catch { return; }
  }
}

const htmlHeader = [
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; font-src data:; style-src \'unsafe-inline\'">',
  "<style>",
  "body { max-width: 48rem; margin: 2.5rem auto; padding: 0 1.25rem; font: 17px/1.7 Georgia, 'Songti SC', 'Noto Serif CJK SC', serif; color: #252525; }",
  "figure { text-align: center; margin: 1.4rem 0; } img { max-width: 100%; height: auto; }",
  "math { font-family: 'STIX Two Math', 'Latin Modern Math', math; } .katex-display { margin: 1rem 0; overflow-x: auto; overflow-y: hidden; padding: .2rem 0; }",
  ".katex-error { color: #8a6d3b; font-family: ui-monospace, Menlo, monospace; font-size: .9em; }",
  ".ink-key { color: #b4532e; font-weight: 500; } .ink-term { color: #2d5b8a; } .ink-ok { color: #3b7a52; } .ink-warn { color: #8f620a; }",
  "figcaption { color: #555; font-size: .9em; } table { width: 100%; border-collapse: collapse; }",
  "th, td { text-align: left; padding: .3rem .6rem; border-bottom: 1px solid #ddd; } pre { overflow-x: auto; }",
  "</style>",
].join("\n");

/** Formulas go through KaTeX, as in the chat view, rather than Pandoc's converter, which leaves anything it does
 * not know (\\slashed, …) as raw TeX. KaTeX's style and fonts are embedded so the file looks the same anywhere. */
const htmlMacros = { "\\slashed": "{\\mathrlap{\\,/}{#1}}" };
let katexStyle: Promise<string | undefined> | undefined;
function embeddedKatexStyle() {
  katexStyle ??= (async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    // Installed app: Resources/katex next to the server bundle. Development: the npm package.
    for (const directory of [join(here, "..", "..", "katex"), join(here, "..", "..", "node_modules", "katex", "dist")]) {
      const css = await readFile(join(directory, "katex.min.css"), "utf8").catch(() => undefined);
      if (!css) continue;
      const fonts = new Map<string, string>();
      for (const [, name] of css.matchAll(/url\((fonts\/[\w-]+\.woff2)\)/g)) {
        if (!fonts.has(name)) fonts.set(name, (await readFile(join(directory, name))).toString("base64"));
      }
      return css.replace(/src:url\((fonts\/[\w-]+\.woff2)\) format\("woff2"\)(?:,url\([^)]*\) format\("[\w-]+"\))*/g,
        (_, name: string) => `src:url(data:font/woff2;base64,${fonts.get(name)}) format("woff2")`);
    }
  })();
  return katexStyle;
}
async function renderHtmlMath(html: string) {
  const unescape = (text: string) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const style = html.includes("<rymoux-math") ? await embeddedKatexStyle() : undefined;
  const rendered = html.replace(/<rymoux-math display="(block|inline)">([^<]*)<\/rymoux-math>/g, (_, display: string, tex: string) =>
    katex.renderToString(youngTableaux(unescape(tex)), {
      displayMode: display === "block", output: style ? "htmlAndMathml" : "mathml", macros: { ...htmlMacros },
      throwOnError: false, strict: "ignore", trust: false,
    }));
  return style ? rendered.replace("</head>", "<style>" + style + "</style>\n</head>") : rendered;
}

// Keep Pandoc's richer Markdown extensions from resolving image URLs that the CommonMark pass did not collect.
const restrictImages = (to: Language) => [
  // Semantic text colours (see src/web/ink.ts), as in the light theme.
  'local inks = { ["ink-key"] = "B4532E", ["ink-term"] = "2D5B8A", ["ink-ok"] = "3B7A52", ["ink-warn"] = "8F620A" }',
  "function Span(span)",
  '  if FORMAT ~= "latex" then return nil end',
  "  for _, class in ipairs(span.classes) do",
  "    if inks[class] then",
  '      local out = { pandoc.RawInline("latex", "\\\\textcolor[HTML]{" .. inks[class] .. "}{") }',
  "      for _, item in ipairs(span.content) do table.insert(out, item) end",
  '      table.insert(out, pandoc.RawInline("latex", "}"))',
  "      return out",
  "    end",
  "  end",
  "end",
  "function Math(m)",
  // Pandoc also accepts display brackets, which bypass the dollar-delimiter normalization.
  '  if m.mathtype == "DisplayMath" and m.text:find("\\\\tag%*?%s*{") then',
  '    m.text = m.text:gsub("^%s*\\\\begin{aligned}(.*)\\\\end{aligned}%s*$", "\\\\begin{align*}%1\\\\end{align*}")',
  '  end',
  '  if FORMAT == "latex" and m.mathtype == "DisplayMath" and m.text:match("^%s*\\\\begin{align%*?}.*\\\\end{align%*?}%s*$") then',
  '    return pandoc.RawInline("latex", m.text)',
  "  end",
  '  if not FORMAT:match("^html") then return nil end',
  '  local tex = m.text:gsub("&", "&amp;"):gsub("<", "&lt;"):gsub(">", "&gt;")',
  '  local display = m.mathtype == "DisplayMath" and "block" or "inline"',
  '  return pandoc.RawInline("html", \'<rymoux-math display="\' .. display .. \'">\' .. tex .. "</rymoux-math>")',
  "end",
  "function Image(img)",
  '  if FORMAT:match("^html") and img.src:match("^data:image/[%w+.-]+;base64,") then return img end',
  '  if FORMAT == "latex" and img.src:match("^figures/figure%-%d+%.%a+$") then',
  '    if not img.attributes.width and not img.attributes.height then',
  '      img.attributes.width = "100%"',
  '      img.attributes.height = "48mm"',
  "    end",
  "    return img",
  "  end",
  `  return pandoc.Str(("${sayIn(to, "〔图：{label}〕", { label: "%s" })}"):format(pandoc.utils.stringify(img.caption)))`,
  "end",
].join("\n");

// Commands the chat renderer (KaTeX) understands but plain LaTeX does not. Defined only when still missing,
// after the project macros, so a project's own definitions win.
const mathCompatibility = [
  "\\makeatletter",
  "\\@ifpackageloaded{xcolor}{}{\\usepackage{xcolor}}",
  // Feynman slash: a "/" centred over the symbol, as KaTeX draws it (\\not sits too far right for this).
  "\\providecommand{\\rymoux@slash}[2]{\\ooalign{$\\m@th#1#2$\\cr\\hidewidth$\\m@th#1/$\\hidewidth\\cr}}",
  "\\providecommand{\\slashed}[1]{{\\mathpalette\\rymoux@slash{#1}}}",
  "\\providecommand{\\bra}[1]{\\left\\langle #1\\right|}",
  "\\providecommand{\\ket}[1]{\\left|#1\\right\\rangle}",
  "\\providecommand{\\braket}[2]{\\left\\langle #1\\middle|#2\\right\\rangle}",
  "\\providecommand{\\Tr}{\\operatorname{Tr}}",
  "\\providecommand{\\R}{\\mathbb{R}}", "\\providecommand{\\N}{\\mathbb{N}}", "\\providecommand{\\Z}{\\mathbb{Z}}",
  // bm.sty clashes with unicode-math (used by xelatex), so bold math goes through unicode-math there.
  "\\@ifundefined{bm}{\\@ifpackageloaded{unicode-math}{}{\\IfFileExists{bm.sty}{\\usepackage{bm}}{}}}{}",
  "\\@ifpackageloaded{unicode-math}{\\let\\rymoux@bold\\symbfit}{\\let\\rymoux@bold\\boldsymbol}",
  "\\providecommand{\\bm}[1]{\\rymoux@bold{#1}}",
  "\\@ifundefined{cancel}{\\IfFileExists{cancel.sty}{\\usepackage{cancel}}{}}{}",
  "\\providecommand{\\cancel}[1]{#1}",
  "\\@ifundefined{mathscr}{\\IfFileExists{mathrsfs.sty}{\\usepackage{mathrsfs}}{}}{}",
  "\\providecommand{\\mathscr}[1]{\\mathcal{#1}}",
  "\\makeatother",
].join("\n") + "\n";
// Keep each figure where it appears in the conversation instead of letting LaTeX float it elsewhere.
const figurePlacement = "\\IfFileExists{float.sty}{\\usepackage{float}\\floatplacement{figure}{H}}{}\n";

function pandocFailure(error: unknown, label: string, scratch: string, to: Language) {
  const diagnostic = error as { stderr?: string; stdout?: string; code?: string };
  if (diagnostic.code === "ENOENT") return new Error(label + " 导出失败：找不到 Pandoc 或 Quarto");
  const detail = diagnostic.stderr || diagnostic.stdout || "";
  const packageName = /File [^\w\r\n]*([\w.-]+)\.sty[^\r\n]*not found/i.exec(detail)?.[1];
  const cause = packageName ? "LaTeX 缺少宏包 " + packageName
    : /fontspec|font .* cannot be found/i.test(detail) ? "XeLaTeX 无法加载所需字体" : "Pandoc 转换失败";
  const tail = detail.trim().split(/\r?\n/)
    .filter((line) => !/^\s*(?:Command failed:|mktextfm:|running (?:xelatex|pandoc|quarto)\s)/i.test(line))
    .slice(-20).join("\n")
    .replaceAll(scratch, sayIn(to, "[临时目录]")).replaceAll(scratch.replace(/^\/private/, ""), sayIn(to, "[临时目录]"))
    .replace(/(?:\/private)?\/(?:var\/folders|tmp)\/[^\s()"']+/g, sayIn(to, "[临时文件]"));
  return new Error(label + " 导出失败：" + cause + (tail ? "\n" + tail : ""));
}

export async function exportSession(format: ExportFormat, session: SessionMeta, messages: Message[], macros: string, cwd = session.cwd, to: Language = "zh") {
  const title = session.title === "新会话" ? sayIn(to, "新会话") : session.title;
  function result(extension: Extension, body: string | Buffer) {
    return { body, contentType: types[extension], filename: titleStem(title) + "." + extension };
  }
  if (format === "jsonl") return result("jsonl", messages.map((message) => JSON.stringify(message)).join("\n") + (messages.length ? "\n" : ""));

  const { entries, images, root } = await collectExportImages(messages, cwd, format === "md" ? "plain" : "span", to);
  const references = new Map<ExportImage, string>();
  if (format === "md" && !images.length) return result("md", markdownDocument(title, entries, references, [], to));

  const scratch = await mkdtemp(join(tmpdir(), "rymoux-export-"));
  try {
    const bundle = join(scratch, "bundle");
    await mkdir(bundle, { mode: 0o700 });
    const warnings: string[] = [];
    if (format !== "html" && images.length) await mkdir(join(bundle, "figures"));
    for (const image of images) {
      if (format === "html") {
        references.set(image, "data:" + image.mime + ";base64," + image.data.toString("base64"));
        continue;
      }
      const print = format === "pdf" || format === "latex";
      const output = print ? await printImage(image, root, scratch) : { data: image.data, ext: extname(image.name) };
      if (!output) { warnings.push(image.label); continue; }
      const path = "figures/" + basename(image.name, extname(image.name)) + output.ext;
      await writeFile(join(bundle, path), output.data, { mode: 0o600 });
      references.set(image, path);
    }

    const markdown = markdownDocument(title, entries, references, warnings, to);
    const stem = titleStem(title);
    async function archive() {
      const zip = join(scratch, "export.zip");
      await run("/usr/bin/ditto", ["-c", "-k", bundle, zip], { shell: false });
      return result("zip", await readFile(zip));
    }
    if (format === "md") {
      await writeFile(join(bundle, stem + ".md"), markdown, { mode: 0o600 });
      return await archive();
    }

    const source = join(scratch, "conversation.md");
    const output = format === "latex" ? join(bundle, stem + ".tex") : join(scratch, "conversation." + format);
    const reader = "markdown+tex_math_single_backslash-raw_html-raw_attribute" + (format === "html" && macros ? "+raw_tex+latex_macros" : "-raw_tex");
    await writeFile(source, (format === "html" && macros ? macros + "\n\n" : "") + protectTableMathPipes(markdown), { mode: 0o600 });
    const filter = join(scratch, "images.lua");
    await writeFile(filter, restrictImages(to), { mode: 0o600 });
    const args = [source, "--from=" + reader, "--standalone", "--lua-filter", filter, "--output", output];
    if (format === "html") {
      const header = join(scratch, "header.html");
      await writeFile(header, htmlHeader, { mode: 0o600 });
      args.push("--to=html", "-H", header, "--metadata", "pagetitle=" + stem);
    } else {
      args.push("-V", "CJKmainfont=Songti SC", "-V", "geometry:margin=22mm");
      if (format === "latex") args.push("--to=latex");
      else args.push("--pdf-engine=xelatex", "--pdf-engine-opt=-no-shell-escape");
      {
        const header = join(scratch, "header.tex");
        if (format === "latex" && macros) {
          const directory = join(bundle, "macros");
          await mkdir(directory);
          await writeFile(join(directory, "project.tex"), macros, { mode: 0o600 });
        }
        const layout = references.size ? "\\AtBeginDocument{\\setkeys{Gin}{keepaspectratio}}\n" + figurePlacement : "";
        const definitions = format === "latex" && macros ? "\\input{macros/project.tex}\n" : macros;
        await writeFile(header, layout + definitions + "\n" + mathCompatibility, { mode: 0o600 });
        args.push("-H", header);
      }
    }
    const options = { shell: false, cwd: bundle, maxBuffer: 32 * 1024 * 1024 };
    try {
      try { await run("pandoc", args, options); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        await run("quarto", ["pandoc", ...args], options);
      }
    } catch (error) { throw pandocFailure(error, { html: "HTML", pdf: "PDF", latex: "LaTeX" }[format], scratch, to); }
    if (format === "html") return result("html", await renderHtmlMath(await readFile(output, "utf8")));
    return format === "latex" ? await archive() : result(format, await readFile(output));
  } finally { await rm(scratch, { force: true, recursive: true }); }
}
