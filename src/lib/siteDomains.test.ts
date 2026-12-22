import assert from "node:assert/strict";
import { test } from "node:test";
import { localeUrl, pageAlternates, sitemapEntries, sitemapXml } from "./siteDomains";

test("both languages live on temex.ir", () => {
  assert.equal(localeUrl("fa"), "https://www.temex.ir/fa");
  assert.equal(localeUrl("en"), "https://www.temex.ir/en");
  assert.equal(localeUrl("fa", "f/gate-valve"), "https://www.temex.ir/fa/f/gate-valve");
  assert.equal(localeUrl("en", "/c/fasteners/bolts"), "https://www.temex.ir/en/c/fasteners/bolts");
});

test("a language's sitemap lists its own pages, each linked to its twin", () => {
  const entries = sitemapEntries("en", { categoryPaths: ["fasteners/bolts"], familySlugs: ["gate-valve"] });
  assert.deepEqual(
    entries.map((e) => e.url),
    [
      "https://www.temex.ir/en",
      "https://www.temex.ir/en/c/fasteners/bolts",
      "https://www.temex.ir/en/f/gate-valve",
    ],
  );
  assert.deepEqual(entries[2].alternates.languages, {
    en: "https://www.temex.ir/en/f/gate-valve",
    fa: "https://www.temex.ir/fa/f/gate-valve",
    "x-default": "https://www.temex.ir/fa/f/gate-valve",
  });
});

test("an empty catalog still lists the home page", () => {
  assert.deepEqual(
    sitemapEntries("fa", { categoryPaths: [], familySlugs: [] }).map((e) => e.url),
    ["https://www.temex.ir/fa"],
  );
});

test("the sitemap document carries each page and its language links", () => {
  const xml = sitemapXml(sitemapEntries("fa", { categoryPaths: [], familySlugs: ["a&b"] }));
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset /);
  assert.match(xml, /<loc>https:\/\/www\.temex\.ir\/fa\/f\/a&amp;b<\/loc>/);
  assert.match(xml, /<xhtml:link rel="alternate" hreflang="en" href="https:\/\/www\.temex\.ir\/en\/f\/a&amp;b" \/>/);
  assert.equal(xml.match(/<url>/g)?.length, 2);
  assert.ok(xml.trimEnd().endsWith("</urlset>"));
});

test("a page's canonical is its bare address, linked to its twins", () => {
  assert.deepEqual(pageAlternates("en", "f/gate-valve"), {
    canonical: "https://www.temex.ir/en/f/gate-valve",
    languages: {
      fa: "https://www.temex.ir/fa/f/gate-valve",
      en: "https://www.temex.ir/en/f/gate-valve",
      "x-default": "https://www.temex.ir/fa/f/gate-valve",
    },
  });
  assert.equal(pageAlternates("fa", "").canonical, "https://www.temex.ir/fa");
});

test("retired family paths have a single, stable target", async () => {
  const { retiredFamilySlugs } = await import("./siteDomains");
  assert.equal(retiredFamilySlugs.get("air-pressure-regulators"), "air-pressure-regulator");
  for (const [from, to] of retiredFamilySlugs) {
    assert.match(from, /^[a-z0-9-]+$/);
    assert.match(to, /^[a-z0-9-]+$/);
    assert.equal(retiredFamilySlugs.has(to), false);
  }
});
