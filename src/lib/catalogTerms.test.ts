import assert from "node:assert/strict";
import { test } from "node:test";
import { pick } from "./locale";

test("Persian fallback only fills known catalog terms with no distinct translation", () => {
  const row = { nameEn: "Air Pressure Regulator", nameFa: "Air Pressure Regulator" };
  assert.equal(pick(row, "name", "fa"), "رگولاتور فشار هوا");
  assert.equal(pick(row, "name", "en"), row.nameEn);
  assert.equal(pick({ ...row, nameFa: "رگلاتور هوا" }, "name", "fa"), "رگلاتور هوا");
  assert.equal(pick({ ...row, nameFa: "AIR PRESSURE REGULATOR" }, "name", "fa"), "AIR PRESSURE REGULATOR");
  assert.equal(pick({ labelEn: "Model Number" }, "label", "fa"), "شماره مدل");
  assert.equal(pick({ labelEn: "SS316" }, "label", "fa"), "SS316");
  assert.equal(pick({ descEn: "Industrial Pumps" }, "desc", "fa"), "Industrial Pumps");
});
