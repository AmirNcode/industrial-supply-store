import { test } from "node:test";
import assert from "node:assert/strict";
import { getDict, safeLocale, swapLocale } from "./i18n";

function fd(value: string | null): FormData {
  const f = new FormData();
  if (value !== null) f.set("locale", value);
  return f;
}

test("a known locale passes through", () => {
  assert.equal(safeLocale(fd("en")), "en");
  assert.equal(safeLocale(fd("fa")), "fa");
});

test("a missing locale falls back to Persian", () => {
  assert.equal(safeLocale(fd(null)), "fa");
  assert.equal(safeLocale(fd("")), "fa");
});

test("a value that would escape the site is refused", () => {
  // "/evil.com" would make redirect(`/${locale}/admin`) produce
  // "//evil.com/admin" — a protocol-relative URL, and an open redirect.
  assert.equal(safeLocale(fd("/evil.com")), "fa");
  assert.equal(safeLocale(fd("//evil.com")), "fa");
  assert.equal(safeLocale(fd("https://evil.com")), "fa");
  assert.equal(safeLocale(fd("../../etc")), "fa");
});

test("an unknown but harmless locale still falls back", () => {
  assert.equal(safeLocale(fd("de")), "fa");
});

test("swapLocale keeps the reader on the same page", () => {
  assert.equal(swapLocale("/en", "fa"), "/fa");
  assert.equal(swapLocale("/en/c/sealing", "fa"), "/fa/c/sealing");
  assert.equal(swapLocale("/fa/f/oil-resistant-buna-n-o-rings", "en"), "/en/f/oil-resistant-buna-n-o-rings");
  assert.equal(swapLocale("/en/account/orders/ORD-7647RZ", "fa"), "/fa/account/orders/ORD-7647RZ");
  assert.equal(swapLocale("/fa/admin/orders", "en"), "/en/admin/orders");
});

test("swapLocale falls back to the language home when there is no locale segment", () => {
  assert.equal(swapLocale("/", "fa"), "/fa");
  assert.equal(swapLocale("/not-a-locale/thing", "fa"), "/fa");
  assert.equal(swapLocale("", "en"), "/en");
});

/** Interface words that are the same in both languages on purpose. */
const SAME_IN_BOTH = ["brand", "quickOrderPlaceholder"];

test("no interface text is left in English on Persian pages", () => {
  // The site's own words only. What staff enter in the catalog may stay English
  // (`pick` in locale.ts) and is deliberately not checked anywhere.
  const inLatin = Object.entries(getDict("fa"))
    .filter(([, text]) => typeof text === "string" && /\p{L}/u.test(text) && !/\p{Script=Arabic}/u.test(text))
    .map(([key]) => key);
  assert.deepEqual(inLatin.sort(), SAME_IN_BOTH);
});
