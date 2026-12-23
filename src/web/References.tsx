import { useEffect, useState } from "react";
import type { Root, Element, ElementContent } from "hast";
import type { ReferenceResult } from "../server/references.js";
import { api } from "./api.js";
import { ContextMenu, MenuItem, MenuLabel } from "./ui.js";
import { say, sayKnown } from "../i18n/index.js";

const identifiers = /\barxiv\s*[:：]?\s*((?:\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})(?:v\d+)?)\b|\b(10\.\d{4,9}\/[-._;()/:a-z0-9+]+)/gi;
function label(node: ElementContent): string {
  return node.type === "text" ? node.value : node.type === "element" ? node.children.map(label).join("") : "";
}

export function claimedTitle(anchor: string, before: string) {
  const named = anchor.trim();
  if (named && !/^(?:https?:|www\.|(?:arxiv|doi)(?:\b|:)|10\.\d{4,9}\/|[\d\s\[\].]+$|(?:原文|链接|来源|论文|全文|查看原文|阅读原文|link|pdf|source|here|paper)$)/i.test(named)) return named;
  const previous = before.trim().split(/\n/).at(-1)!.trim().replace(/(?:doi\s*[:：]?\s*)?[(（\s,，.。:：;；-]*$/i, "");
  const title = [...previous.matchAll(/[“《"]([^”》"]+)[”》"]/g)].at(-1)?.[1];
  if (title) return title;
  const tail = previous.split(/[。.]\s+/).at(-1)?.trim().replace(/^\[\d+\]\s*/, "");
  return tail && !/https?:|arxiv|10\.\d{4,9}\//i.test(tail) && (tail.split(/\s+/).length > 1 || /[\u4e00-\u9fff]{5}/.test(tail)) ? tail : "";
}

// Work on the parsed Markdown tree. Do not rewrite code, math, existing link targets or user prompts.
export function referenceLinks() {
  return (root: Root) => {
    function visit(parent: Element | Root) {
      let before = "";
      const result: ElementContent[] = [];
      // The directive plugin can leave ":" and the identifier in adjacent text nodes.
      const children: ElementContent[] = [];
      for (const child of parent.children) {
        if (child.type === "doctype") continue;
        const last = children.at(-1);
        if (child.type === "text" && last?.type === "text") last.value += child.value;
        else children.push(child);
      }
      for (const child of children) {
        if (child.type === "element") {
          if (child.tagName === "a") {
            if (/^https?:\/\//i.test(String(child.properties.href))) child.properties["data-reference"] = claimedTitle(label(child), before);
          } else if (["code", "pre", "math", "svg"].includes(child.tagName) || String(child.properties.className).includes("katex")) {
            result.push(child);
            before = "";
            continue;
          } else visit(child);
          result.push(child);
          if (["em", "strong"].includes(child.tagName)) before += "《" + label(child) + "》";
          else if (["a", "p", "li", "tr", "br"].includes(child.tagName)) before = "";
          else if (child.tagName === "span") before += label(child);
        } else if (child.type === "text") {
          let offset = 0;
          for (const match of child.value.matchAll(identifiers)) {
            const start = match.index!;
            let text = match[0].replace(/[.;:]+$/, "");
            if (!text.includes("(")) text = text.replace(/\)+$/, "");
            const id = match[1] || text;
            const href = match[1] ? "https://arxiv.org/abs/" + id : "https://doi.org/" + id;
            if (start > offset) result.push({ type: "text", value: child.value.slice(offset, start) });
            result.push({ type: "element", tagName: "a", properties: { href, "data-reference": claimedTitle("", before + child.value.slice(0, start)) },
              children: [{ type: "text", value: text }] });
            offset = start + text.length;
          }
          if (!offset) result.push(child);
          else if (offset < child.value.length) result.push({ type: "text", value: child.value.slice(offset) });
          before += child.value;
        } else result.push(child);
      }
      parent.children = result;
    }
    visit(root);
  };
}

function atomResult(id: string, xml: string): ReferenceResult {
  const feed = new DOMParser().parseFromString(xml, "application/xml").documentElement;
  if (feed.localName !== "feed" || feed.namespaceURI !== "http://www.w3.org/2005/Atom") return { kind: "unknown" };
  const entry = feed.getElementsByTagNameNS(feed.namespaceURI, "entry")[0];
  if (!entry) return { kind: feed.getElementsByTagNameNS("*", "totalResults")[0]?.textContent === "0" ? "missing" : "unknown" };
  const value = (key: string) => entry.getElementsByTagNameNS(feed.namespaceURI, key)[0]?.textContent?.trim() || "";
  const returned = value("id").replace(/^https?:\/\/arxiv\.org\/abs\//, "");
  if ((/v\d+$/i.test(id) ? returned : returned.replace(/v\d+$/i, "")).toLowerCase() !== id.toLowerCase()) return { kind: "unknown" };
  return { kind: "found", title: value("title").replace(/\s+/g, " ") };
}

export function verdict(claim: string, result: ReferenceResult, paper = true) {
  if (result.kind === "blocked") return ["待核验", "自动访问受限，未判断链接是否有效"];
  if (result.kind === "missing") return ["不通过", "未找到文献或链接已失效"];
  if (result.kind !== "found") return ["待核验", "暂时无法核实，未判断链接是否有效"];
  const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]/gu, "");
  const named = normalize(claim), actual = normalize(result.title);
  // Page labels are often descriptions. A matching site suffix is harmless, an arbitrary substring is not a title.
  const parts = result.title.split(/\s+[|·–—-]\s+|[|｜]/);
  if (named && (named === actual || (named.length >= 6 && parts.some(part => normalize(part) === named))))
    return ["通过", "链接可访问，标题一致", result.title];
  if (!paper) return ["可访问", "网页可访问，链接文字可与网页标题不同", result.title];
  if (!named || !actual) return ["待核验", "链接可访问，缺少可比对的标题", result.title];
  // A link caption can be a surname, an abbreviation, a translated title or a citation.
  // Flag conflicting titles only when comparable phrases share substantial wording.
  const words = (s: string) => s.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const left = words(claim), right = new Set(words(parts[0]));
  const shared = new Set(left.filter(word => right.has(word)));
  const abbreviated = /(?:\bet\s+al\b|\b(?:19|20)\d{2}\b|…|\.{3}|\b\p{Lu}\.\s|等人?著?$)/iu.test(claim)
    || actual.includes(named) || named.includes(actual);
  if (!abbreviated && shared.size >= 2 && shared.size * 2 >= Math.max(left.length, right.size)
      && left.some(word => !right.has(word)) && right.size > shared.size)
    return ["不通过", "文献存在，两个相近标题有不同用词，请核对原文", result.title, "文中引用 · " + claim];
  return ["待核验", "文献存在，链接文字可能是作者、简称或译名", result.title, "文中引用 · " + claim];
}

const checks = new Map<string, Promise<ReferenceResult>>();
// Leave browser connections available for messages, permissions and the event stream.
const queue: (() => void)[] = [];
let running = 0;
async function loadReference(href: string) {
  if (running >= 3) await new Promise<void>(resolve => queue.push(resolve));
  else running++;
  try {
    const result = await api<ReferenceResult>("/references/verify", "POST", { href });
    return result.kind === "atom" ? atomResult(result.id, result.xml) : result;
  } finally {
    const next = queue.shift();
    if (next) next();
    else running--;
  }
}
function check(href: string) {
  let pending = checks.get(href);
  if (!pending) {
    pending = loadReference(href)
      .catch((): ReferenceResult => ({ kind: "unknown" }));
    if (checks.size >= 256) checks.delete(checks.keys().next().value!);
    checks.set(href, pending);
  }
  return pending;
}

export function ReferenceMark({ href, claim }: { href: string; claim: string }) {
  const [result, setResult] = useState<ReferenceResult>();
  const [point, setPoint] = useState<{ x: number; y: number }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setResult(undefined);
    void check(href).then(value => { if (current) setResult(value); });
    return () => { current = false; };
  }, [href, attempt]);
  const paper = /^https?:\/\/(?:(?:www|export)\.)?(?:arxiv\.org\/(?:abs|pdf|html)\/|(?:dx\.)?doi\.org\/10\.)/i.test(href);
  const [status, ...details] = result ? verdict(claim, result, paper) : ["核验中"];
  const quoted = "文中引用 · ", lines = details.map((line) => line?.startsWith(quoted) ? say("文中引用 · {claim}", { claim: line.slice(quoted.length) }) : sayKnown(line));
  const mark = status === "不通过" ? (result?.kind === "missing" ? say("失效") : say("核对@@引用"))
    : status === "通过" ? "✓" : status === "可访问" ? "↗" : result ? "?" : "…";
  return <>
    <button type="button" className="reference-mark" aria-label={say("链接核验 · {status}", { status: sayKnown(status) })} data-status={status} title={lines.join("\n")} disabled={!result}
      onClick={e => setPoint({ x: e.clientX, y: e.clientY })}>{mark}</button>
    {point && <ContextMenu {...point} close={() => setPoint(undefined)}>
      <MenuLabel>{sayKnown(status)} · {lines[0]}</MenuLabel>
      {lines.slice(1).filter(Boolean).map((line, i) => <div className="reference-detail" key={i}>{line}</div>)}
      <MenuItem icon="retry" label={say("重新核验")} onSelect={() => { checks.delete(href); setAttempt(n => n + 1); }} />
    </ContextMenu>}
  </>;
}
