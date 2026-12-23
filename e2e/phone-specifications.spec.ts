import { randomUUID } from "node:crypto";
import { test as base, expect } from "@playwright/test";
import { pick } from "../src/lib/i18n";
import { localSql } from "./shop";

/**
 * A phone shows a product as a card, without the table's columns. Opening the
 * card must give every specification a desktop shows, each once, and must keep
 * a hidden one hidden. Run on both projects: the same list is the desktop's
 * expectation (columns plus details) and the phone's (all of it in the card).
 */
const sql = localSql();
const VALUES = [
  // key, English, Persian, value, unit, kind, in the table, in the details
  { key: "name", labelEn: "Product Name", labelFa: "نام کالا", value: "Gate valve", unit: "", kind: "text", table: true, detail: false },
  { key: "size", labelEn: "Bore size", labelFa: "قطر", value: 12.5, unit: "mm", kind: "number", table: true, detail: false },
  { key: "model", labelEn: "Model Number", labelFa: "شماره مدل", value: "44-2263-241/B", unit: "", kind: "text", table: true, detail: true },
  { key: "maker", labelEn: "Manufacturer", labelFa: "سازنده", value: "Tescom", unit: "", kind: "text", table: false, detail: true },
  { key: "secret", labelEn: "Supplier note", labelFa: "یادداشت", value: "NOT-FOR-CUSTOMERS", unit: "", kind: "text", table: false, detail: false },
  { key: "blank", labelEn: "Coating", labelFa: "پوشش", value: "", unit: "", kind: "text", table: true, detail: false },
] as const;
const shown = VALUES.filter((v) => (v.table || v.detail) && v.value !== "");

const test = base.extend<{ slug: string }>({
  slug: async ({}, provide) => {
    const slug = `phone-specs-${randomUUID().slice(0, 8)}`;
    const [category] = await sql<{ id: number }[]>`
      INSERT INTO categories (slug, path, depth, name_en, name_fa, sort)
      VALUES (${slug}, ${slug}, 0, ${slug}, ${slug}, 1000002) RETURNING id`;
    try {
      const [family] = await sql<{ id: number }[]>`
        INSERT INTO product_families (slug, category_id, name_en, name_fa, product_count)
        VALUES (${slug}, ${category.id}, ${slug}, ${slug}, 1) RETURNING id`;
      for (const [sort, v] of VALUES.entries()) {
        await sql`
          INSERT INTO spec_defs (family_id, key, label_en, label_fa, unit, kind, in_table, in_detail, sort)
          VALUES (${family.id}, ${v.key}, ${v.labelEn}, ${v.labelFa}, ${v.unit}, ${v.kind}, ${v.table}, ${v.detail}, ${sort})`;
      }
      await sql`
        INSERT INTO products (family_id, part_number, price_cents, in_stock, specs, documents)
        VALUES (${family.id}, ${slug.slice(-8).toUpperCase()}, 1000, true,
                ${sql.json(Object.fromEntries(VALUES.map((v) => [v.key, v.value])))},
                ${sql.json([{ label: "Datasheet", url: "https://example.org/datasheet.pdf" }])})`;
      await provide(slug);
    } finally {
      await sql`DELETE FROM categories WHERE id = ${category.id}`; // its family goes with it
    }
  },
});
test.afterAll(() => sql.end());

for (const locale of ["en", "fa"] as const) {
  test(`${locale}: an opened product shows every specification once, at any width`, async ({ page, isMobile, slug }) => {
    await page.goto(`/${locale}/f/${slug}`);
    const table = page.locator(".catalog-table");
    const listed = table.locator(".detail-specs dl > div");
    await expect(listed.first()).toBeHidden(); // closed cards stay compact
    await table.locator("label.row-expand").first().click();

    const inDetails = shown.filter((v) => isMobile || v.detail);
    await expect(listed.filter({ visible: true })).toHaveText(
      inDetails.map((v) => `${pick(v, "label", locale)}${v.value}${v.unit}`),
    );
    if (!isMobile) {
      for (const v of shown.filter((spec) => spec.table)) {
        await expect(table.locator("thead")).toContainText(pick(v, "label", locale));
        await expect(table.locator("tr.product-row")).toContainText(`${v.value}${v.unit}`);
      }
    }
    await expect(page.locator("body")).not.toContainText("NOT-FOR-CUSTOMERS");
    if (!isMobile) return;

    // Picture, price and availability, then ordering, then the specifications,
    // then documents, however long the list is.
    const top = async (selector: string) => (await table.locator(selector).first().boundingBox())!.y;
    const order = [".order-price", ".order-stock", ".qty-step", ".order-add", ".detail-specs dl", ".detail-specs ul"];
    const tops = await Promise.all(order.map(top));
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
    expect(await top(".detail-photo")).toBeLessThan(tops[1]);

    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    }
  });
}
