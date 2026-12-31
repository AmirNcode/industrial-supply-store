import { test } from "node:test";
import assert from "node:assert/strict";
import { categoryTileHref } from "./categoryShortcut";

const gas = { id: 2, path: "filtering/gas", productCount: 3 };
const family = (slug: string, categoryId: number, productCount: number) => ({ slug, categoryId, productCount });

test("a subcategory with one family opens its table", () => {
  const families = [family("strainer", 1, 4), family("gas-filter", 2, 3)];
  assert.equal(categoryTileHref("fa", gas, families), "/fa/f/gas-filter");
});

test("a subcategory with several families still offers the choice", () => {
  const families = [family("gas-filter", 2, 1), family("air-filter", 2, 2)];
  assert.equal(categoryTileHref("en", gas, families), "/en/c/filtering/gas");
});

test("families deeper down are never skipped", () => {
  assert.equal(categoryTileHref("en", gas, [family("deeper", 9, 3)]), "/en/c/filtering/gas");
  const mixed = [family("gas-filter", 2, 1), family("deeper", 9, 2)];
  assert.equal(categoryTileHref("en", gas, mixed), "/en/c/filtering/gas");
});
