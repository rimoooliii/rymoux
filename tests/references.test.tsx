import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { RenderMarkdown } from "../src/web/Message.js";
import { claimedTitle, verdict } from "../src/web/References.js";
import { pageTitle, publicAddress, publicLink, referenceTarget } from "../src/server/references.js";

test("annotates identifiers and external sources only on completed assistant replies", () => {
  const text = "- 《Attention Is All You Need》 arXiv:1706.03762\n- DOI:10.1038/nature14539.\n- [论文标题](https://example.org/)\n- `arXiv:1234.12345`";
  const html = renderToStaticMarkup(<RenderMarkdown verify text={text} />);
  expect(html).toContain('href="https://arxiv.org/abs/1706.03762"');
  expect(html).toContain('href="https://doi.org/10.1038/nature14539"');
  expect(html.match(/class="reference-mark"/g)).toHaveLength(3);
  expect(renderToStaticMarkup(<RenderMarkdown text={text} />)).not.toContain("reference-mark");
  expect(renderToStaticMarkup(<RenderMarkdown verify streaming text={text} />)).not.toContain("reference-mark");
});

test("prefers structured metadata and avoids false positives for unavailable titles", () => {
  expect(referenceTarget(new URL("https://arxiv.org/pdf/hep-th/9901001v2.pdf"))).toMatchObject({kind:"atom",id:"hep-th/9901001v2"});
  expect(referenceTarget(new URL("https://doi.org/10.1038/nature14539"))).toMatchObject({kind:"doi",accept:"application/vnd.citationstyles.csl+json"});
  expect(pageTitle('<title>site</title><meta property="og:title" content="generic"><meta name="citation_title" content="A &amp; B">')).toBe("A & B");
  expect(claimedTitle("论文标题","")).toBe("论文标题");
  expect(claimedTitle("原文","《粒子物理》")).toBe("粒子物理");
  const work = {kind:"found" as const, title:"Attention Is All You Need"};
  expect(verdict("attention is all you need.", work)[0]).toBe("通过");
  expect(verdict("Attention Is All You Want", work)[0]).toBe("不通过");
  expect(verdict("", work)[0]).toBe("待核验");
  expect(verdict("Title", {kind:"missing"})[0]).toBe("不通过");
  expect(verdict("Title", {kind:"unknown"})[0]).toBe("待核验");
});
test("limits outbound checks to public destinations, without credentials", () => {
  for (const url of ["file:///tmp/secret","http://127.1","https://[::1]", "https://host.local","https://user:pass@example.com", "https://example.net/?token=x","https://example.org:445/"])
    expect(publicLink(new URL(url))).toBe(false);
  for (const ip of ["::1","::ffff:127.0.0.1","192.168.0.10","169.254.169.254","10.0.0.1","172.19.1.1","fd01::1","198.18.0.7"])
    expect(publicAddress(ip)).toBe(false);
  expect(publicAddress("8.8.8.8")).toBe(true);
});
