import assert from "node:assert/strict";
import { test } from "node:test";
import { createRefusalMemory, isCountedFamilyView } from "./filteredViewLimit";

test("a filter, more rows and the whole family are counted", () => {
  assert.equal(isCountedFamilyView({ f_size: "2" }), true);
  assert.equal(isCountedFamilyView({ f_size: ["2", "3"], pn: "1009A013" }), true);
  assert.equal(isCountedFamilyView({ rows: "200" }), true);
  assert.equal(isCountedFamilyView({ view: "all" }), true);
});

test("the bare page, a part-number link and a tagged link are never counted", () => {
  assert.equal(isCountedFamilyView({}), false);
  assert.equal(isCountedFamilyView({ pn: "1009A013" }), false);
  assert.equal(isCountedFamilyView({ utm_source: "telegram" }), false);
  // These draw the bare page, so they are the bare page.
  assert.equal(isCountedFamilyView({ rows: "x", f_size: "" }), false);
});

test("a refused visitor is remembered until their wait ends, and nobody else is", () => {
  const memory = createRefusalMemory();
  assert.equal(memory.secondsLeft("a", 0), 0);
  memory.remember("a", 60, 0);
  assert.equal(memory.secondsLeft("a", 1_500), 59);
  assert.equal(memory.secondsLeft("b", 1_500), 0);
  assert.equal(memory.secondsLeft("a", 60_000), 0);
});

test("a full memory drops lapsed visitors first and never refuses a new one by itself", () => {
  const memory = createRefusalMemory(2);
  memory.remember("lapsed", 1, 0);
  memory.remember("waiting", 60, 0);
  memory.remember("next", 60, 2_000);
  assert.equal(memory.secondsLeft("waiting", 2_000), 58);
  assert.equal(memory.secondsLeft("next", 2_000), 60);
  // Still full: the newcomer is left to the shared counter.
  memory.remember("extra", 60, 2_000);
  assert.equal(memory.secondsLeft("extra", 2_000), 0);
});
