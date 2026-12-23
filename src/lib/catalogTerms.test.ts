import assert from "node:assert/strict";
import { test } from "node:test";
import { familyLabel, pick } from "./locale";
import { persianNameAliases } from "./searchAliases";

test("Persian content is shown exactly as staff entered it", () => {
  const nameEn = "Air Pressure Regulator";
  for (const nameFa of ["رگلاتور هوا", "  رگلاتور   هوا ", "رگولاتور Tescom 44-2263", "AIR PRESSURE REGULATOR", nameEn]) {
    assert.equal(pick({ nameEn, nameFa }, "name", "fa"), nameFa);
    assert.equal(pick({ nameEn, nameFa }, "name", "en"), nameEn);
  }
});

test("an empty Persian field shows the current English, corrections included", () => {
  for (const labelFa of ["", "   ", undefined, null]) {
    assert.equal(pick({ labelEn: "Pressue Unit", labelFa }, "label", "fa"), "Pressue Unit");
    assert.equal(pick({ labelEn: "Pressure Unit", labelFa }, "label", "fa"), "Pressure Unit");
  }
  assert.equal(pick({ aboutEn: "", aboutFa: "" }, "about", "fa"), "");
  assert.equal(pick({ aboutEn: "", aboutFa: "فقط فارسی" }, "about", "en"), "");
});

test("a word the search knows in Persian is never substituted on a page or an order", () => {
  for (const [english, alias] of persianNameAliases) {
    for (const stored of ["", english]) {
      assert.equal(pick({ nameEn: english, nameFa: stored }, "name", "fa"), english);
      assert.equal(familyLabel({ familyEn: english, familyFa: stored }, "fa"), english);
    }
    assert.notEqual(alias, english);
  }
  assert.equal(pick({ labelEn: "Model Number", labelFa: "Model Number" }, "label", "fa"), "Model Number");
});

test("a cart, search or order line names its family as the family's own page does", () => {
  const line = { familyEn: "Strainer", familyFa: "فیلتر ویژه" };
  assert.equal(familyLabel(line, "fa"), "فیلتر ویژه");
  assert.equal(familyLabel(line, "en"), "Strainer");
});
