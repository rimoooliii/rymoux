import { lookup } from "node:dns/promises";
import { get as getHttp, type IncomingMessage } from "node:http";
import { get as getHttps } from "node:https";
import { BlockList, isIP } from "node:net";
import { networkInterfaces } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { parse, type DefaultTreeAdapterTypes } from "parse5";

export type ReferenceResult =
  | { kind: "found"; title: string }
  | { kind: "atom"; id: string; xml: string }
  | { kind: "missing" | "unknown" | "blocked" };

const blocked = new BlockList();
for (const range of ["0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16",
  "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16",
  "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/3"]) {
  const [address, bits] = range.split("/");
  blocked.addSubnet(address, Number(bits));
}
const unicast = new BlockList();
unicast.addSubnet("2000::", 3, "ipv6");
blocked.addSubnet("2001::", 23, "ipv6");
blocked.addSubnet("2001:db8::", 32, "ipv6");
blocked.addSubnet("2002::", 16, "ipv6");
export function publicAddress(ip: string) {
  if (isIP(ip) === 4) return !blocked.check(ip);
  return isIP(ip) === 6 && unicast.check(ip, "ipv6") && !blocked.check(ip, "ipv6");
}

// Apply the same policy to every redirect. Never forward cookies, referrers or user headers.
export function publicLink(url: URL) {
  const host = url.hostname;
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port || url.href.length > 2048 ||
      !host.includes(".") || isIP(host) || host.includes(":") || /\.(local|internal|localhost|lan|home|onion|invalid|test)\.?$/i.test(host)) return false;
  const path = decodeURIComponent(url.pathname);
  if (/\/(?:logout|unsubscribe|reset[-_]?password|oauth|token|secret|invite|login)(?:\/|$)|(?:api[_-]?key|token|password|signature)=|(?:sk-|ghp_|github_pat_|xox[baprs]-)[a-z\d_-]{8,}|[a-z\d_-]{48,}/i.test(path)) return false;
  return !url.search || (url.hostname === "export.arxiv.org" && url.pathname === "/api/query" && /^\?id_list=[\w.%/-]+$/.test(url.search));
}

export function referenceTarget(url: URL) {
  const path = decodeURIComponent(url.pathname);
  if (/^(?:www\.|export\.)?arxiv\.org$/.test(url.hostname)) {
    const id = path.match(/^\/(?:abs|pdf|html)\/((?:\d{4}\.\d{4,5}|[a-z.-]+\/\d{7})(?:v\d+)?)(?:\.pdf)?\/?$/i)?.[1];
    if (id) return { kind: "atom", id, url: new URL("https://export.arxiv.org/api/query?id_list=" + encodeURIComponent(id)), accept: "application/atom+xml" } as const;
  }
  if (/^(?:dx\.|www\.)?doi\.org$/.test(url.hostname)) {
    const id = path.slice(1);
    if (!/^10\.\d{4,9}\/\S+$/i.test(id)) return;
    return { kind: "doi", id, url: new URL("https://doi.org" + url.pathname), accept: "application/vnd.citationstyles.csl+json" } as const;
  }
  return { kind: "page", url, accept: "text/html,application/xhtml+xml" } as const;
}

export function pageTitle(html: string) {
  const child = (parent: DefaultTreeAdapterTypes.ParentNode, tag: string) =>
    parent.childNodes.find((n): n is DefaultTreeAdapterTypes.Element => "tagName" in n && n.tagName === tag);
  const root = child(parse(html), "html");
  const head = root && child(root, "head");
  if (!head) return "";
  const titles = new Map<string, string>();
  for (const node of head.childNodes) {
    if (!("tagName" in node) || node.tagName !== "meta") continue;
    const attr = Object.fromEntries(node.attrs.map(({ name, value }) => [name, value]));
    if (attr.content) titles.set((attr.name || attr.property || "").toLowerCase(), attr.content.trim());
  }
  return titles.get("citation_title") || titles.get("dc.title") || titles.get("og:title") ||
    child(head, "title")?.childNodes.map(n => "value" in n ? n.value : "").join("").trim() || "";
}

// Resolve once, then use the vetted address for the connection, including HTTPS SNI for the original host.
async function request(url: URL, accept: string, signal: AbortSignal) {
  const addresses = await lookup(url.hostname, { all: true, order: "ipv4first" });
  // A macOS TUN proxy can resolve all names to synthetic addresses. Only allow its DNS pool
  // over authenticated TLS, never a literal address, a gateway or an HTTP downgrade.
  const synthetic = process.platform === "darwin" && url.protocol === "https:" &&
    Object.entries(networkInterfaces()).some(([name, entries]) => name.startsWith("utun") &&
      entries?.some(entry => entry.address === "198.18.0.1"));
  if (!addresses.length || !addresses.every(({ address }) => publicAddress(address) ||
      (synthetic && address.startsWith("198.18.") && !/^198\.18\.0\.[0-3]$/.test(address)))) return;
  return new Promise<IncomingMessage>((resolve, reject) => {
    const get = url.protocol === "https:" ? getHttps : getHttp;
    get({ hostname: addresses[0].address, servername: url.hostname, agent: false, signal,
      path: url.pathname + url.search, headers: { Host: url.hostname, Accept: accept, "User-Agent": "Rymoux/0.4.9 (reference check)" } },
    resolve).on("error", reject);
  });
}

let arxivReady = Promise.resolve();
export async function verifyReference(href: string): Promise<ReferenceResult> {
  let release: (() => void) | undefined;
  try {
    const original = new URL(href);
    if (!publicLink(original)) return { kind: "blocked" };
    const target = referenceTarget(original);
    if (!target) return { kind: "unknown" };
    if (target.kind === "atom") {
      // arXiv requires serial requests spaced by at least three seconds.
      const previous = arxivReady;
      arxivReady = new Promise<void>(resolve => { release = resolve; });
      await previous;
    }
    const signal = AbortSignal.timeout(12000);
    let url = target.url;
    for (let hop = 0; hop <= 4; hop++) {
      if (!publicLink(url)) return { kind: "blocked" };
      const response = await request(url, target.accept, signal);
      if (!response) return { kind: "blocked" };
      try {
        const status = response.statusCode;
        if (status === 404 || status === 410) return { kind: "missing" };
        if (status && [301, 302, 303, 307, 308].includes(status) && response.headers.location) {
          const next = new URL(response.headers.location, url);
          if (url.protocol === "https:" && next.protocol !== "https:") return { kind: "blocked" };
          url = next;
          continue;
        }
        if (status !== 200) return { kind: "unknown" };
        const mime = response.headers["content-type"] || "";
        if (target.kind === "page" && !/^(?:text\/html|application\/xhtml\+xml)/i.test(mime)) return { kind: "found", title: "" };
        const parts: Buffer[] = [];
        let size = 0;
        for await (const chunk of response) {
          parts.push(chunk);
          size += chunk.length;
          if (size >= 512 * 1024) break;
        }
        const data = Buffer.concat(parts).toString("utf8");
        if (target.kind === "atom") return /xml/i.test(mime) && !/<!DOCTYPE/i.test(data)
          ? { kind: "atom", id: target.id, xml: data } : { kind: "unknown" };
        if (target.kind === "doi") {
          const work = JSON.parse(data);
          if (typeof work.DOI !== "string" || work.DOI.toLowerCase() !== target.id.toLowerCase()) return { kind: "unknown" };
          return { kind: "found", title: typeof work.title === "string" ? work.title : "" };
        }
        return { kind: "found", title: pageTitle(data).slice(0, 1024) };
      } finally { response.destroy(); }
    }
  } catch { /* Unreachable or unreadable is not evidence of a fabricated reference. */ }
  finally { if (release) void delay(3100).then(release); }
  return { kind: "unknown" };
}

/** The visible text of a public web page, for checking a worker's quote against it. Same address policy and
 * redirect handling as reference checks; anything unreachable or not HTML gives undefined. */
export async function pageText(href: string): Promise<string | undefined> {
  try {
    let url = new URL(href);
    const signal = AbortSignal.timeout(12000);
    for (let hop = 0; hop <= 4; hop++) {
      if (!publicLink(url)) return;
      const response = await request(url, "text/html,application/xhtml+xml", signal);
      if (!response) return;
      try {
        const status = response.statusCode;
        if (status && [301, 302, 303, 307, 308].includes(status) && response.headers.location) {
          const next = new URL(response.headers.location, url);
          if (url.protocol === "https:" && next.protocol !== "https:") return;
          url = next;
          continue;
        }
        if (status !== 200 || !/^(?:text\/html|application\/xhtml\+xml|text\/plain)/i.test(response.headers["content-type"] || "")) return;
        const parts: Buffer[] = [];
        let size = 0;
        for await (const chunk of response) {
          parts.push(chunk);
          size += chunk.length;
          if (size >= 2 * 1024 * 1024) break;
        }
        const data = Buffer.concat(parts).toString("utf8");
        if (/^text\/plain/i.test(response.headers["content-type"] || "")) return data;
        const text: string[] = [];
        const visit = (node: DefaultTreeAdapterTypes.ChildNode | DefaultTreeAdapterTypes.Document) => {
          if ("tagName" in node && ["script", "style", "noscript", "template"].includes(node.tagName)) return;
          if (node.nodeName === "#text" && "value" in node) text.push(node.value);
          if ("childNodes" in node) for (const child of node.childNodes) visit(child);
        };
        visit(parse(data));
        return text.join(" ");
      } finally { response.destroy(); }
    }
  } catch { /* unreachable or unreadable: the quote stays unverified */ }
}
