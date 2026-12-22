import test from "node:test";
import assert from "node:assert/strict";
import { STORED_FOLD, foldSearch, persianTsQuery } from "./searchText";

const HALF = "\u200c";

test("every way of typing a Persian name folds to one spelling", () => {
  for (const typed of [
    `پمپ${HALF}های صنعتی`,
    "پمپ های صنعتی",
    "  پمپ   های\u00a0صنعتی ",
    `پمپ ${HALF} های صنعتی`,
    `پمپ${HALF}هاي صنعتي`,
    "\u200fپمپ های صنعتی\u200e",
    "پمپ\u200bهای صنعتی",
    "پُمپ های صنعـتی",
  ]) {
    assert.equal(foldSearch(typed), "پمپ های صنعتی", JSON.stringify(typed));
  }
  assert.equal(foldSearch("كلاس ۱۵۰"), "کلاس 150");
  assert.equal(foldSearch("كلاس ١٥٠"), "کلاس 150");
  // آ is a letter of its own, not a spelling of ا.
  assert.equal(foldSearch("آب"), "آب");
  for (const blank of ["", "   ", HALF, "\u200f"]) assert.equal(foldSearch(blank), "");
});

test("English words, part numbers, sizes and standards are searched as typed", () => {
  for (const typed of [
    "Oil-Resistant O-Rings", "1000A12", "91290A115", "M8 x 1.25", "1/4\"-20", "3/8 NPT",
    "ASTM A105", "API 6A", "-20 to 250 °F", "AS568-004", "0.07", "2½ in", "50%", "A_1", "Ø 12",
  ]) {
    assert.equal(foldSearch(typed), typed);
    assert.equal(persianTsQuery(typed), null, "keeps the ordinary full-text path");
  }
  assert.equal(foldSearch("  gate   valve "), "gate valve");
  // A part number typed on a Persian keyboard, or pasted with a direction mark.
  assert.equal(foldSearch("۱۰۰۰A۱۲"), "1000A12");
  assert.equal(foldSearch("\u200e1000A12"), "1000A12");
});

test("stored names fold to the spelling a search folds to", () => {
  // PostgreSQL's translate, whose surplus characters are deleted.
  const from = Array.from(STORED_FOLD.from);
  const to = Array.from(STORED_FOLD.to);
  assert.equal(new Set(from).size, from.length);
  const translate = (text: string) =>
    Array.from(text).map((char) => (from.includes(char) ? to[from.indexOf(char)] ?? "" : char)).join("");
  for (const stored of [`پمپ${HALF}هاي صنعتي`, "َشیر دروازه ای", "پیچ گرید ۸", "کلاس ٣٠٠", "درجهٔ يك", "Class 150"]) {
    assert.equal(translate(stored), foldSearch(stored), stored);
  }
});

test("a Persian full-text query does not depend on how the words were spaced or typed", () => {
  const query = persianTsQuery("پیچ شش گوش");
  assert.equal(persianTsQuery(`پیچ شش${HALF}گوش`), query);
  assert.equal(persianTsQuery(`پيچ  شش${HALF}گوش `), query);
  assert.ok(query?.includes(`'شش${HALF}گوش':*`), "finds the joined word the index holds");
  // Digits match in either script, as imported tables use both.
  assert.equal(persianTsQuery("گرید ۸"), "('گرید':* | 'گريد':*) & ('8':* | 'گرید\u200c8':* | 'گرید8':* | 'گريد\u200c8':* | 'گريد8':* | '۸':*)");
});

test("a Persian query cannot carry full-text operators, and stays small", () => {
  assert.equal(persianTsQuery("پمپ') | ('x':* & !\\ <->"), persianTsQuery("پمپ x"));
  assert.equal(persianTsQuery("؟ ،"), null);
  const longest = persianTsQuery(Array(80).fill("ی").join(" "));
  assert.ok(longest && longest.length < 3_000, `${longest?.length} characters`);
});
