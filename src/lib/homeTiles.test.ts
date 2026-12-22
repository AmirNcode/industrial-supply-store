import { test } from "node:test";
import assert from "node:assert/strict";
import { illustratedIds, moveTile, savedSelection, validSelection } from "./homeTiles";

test("homepage choices are bounded and cannot duplicate or overflow slots", () => {
  assert.ok(validSelection(1, { count: 5, pins: [] }));
  assert.ok(validSelection(2, { count: 2, pins: [7, 3] }));
  for (const count of [0, 11, 1.2, NaN]) assert.ok(!validSelection(1, { count, pins: [] }));
  for (const pins of [[1, 1], [0], [-1], [1, 2, 3], [Infinity]]) {
    assert.ok(!validSelection(1, { count: 2, pins }));
  }
});

test("checked families include automatic slots in the same order as the storefront", () => {
  const ids = [7, 9, 3, 6];
  assert.deepEqual(illustratedIds(ids, { count: 3, pins: [] }), [7, 9, 3]);
  assert.deepEqual(illustratedIds(ids, { count: 3, pins: [6, 9] }), [6, 9, 7]);
  assert.deepEqual(illustratedIds(ids, { count: 5, pins: [6] }), [6, 7, 9, 3]);
  // Lowering the limit and raising it again must not forget the chosen order.
  assert.deepEqual(illustratedIds(ids, { count: 1, pins: [6, 9] }), [6]);
  assert.deepEqual(savedSelection({ count: 1, pins: [6, 9] }), { count: 1, pins: [6] });
  assert.deepEqual(moveTile(ids, 3, 0), [6, 7, 9, 3]);
  assert.deepEqual(moveTile(ids, 0, 2), [9, 3, 7, 6]);
  assert.deepEqual(moveTile(ids, 0, -1), [7, 9, 3, 6]);
});
