import { randomUUID } from "node:crypto";
import { test as base, expect } from "@playwright/test";
import { getDict } from "../src/lib/i18n";
import { addToCart, adminSignIn, freshAddressHeader, localSql } from "./shop";

/**
 * The Persian content rule, from the admin form to the storefront: text staff
 * entered is shown as entered, an empty Persian field shows the current
 * English, and nothing is translated from a word list.
 *
 * "Strainer", "Pressure Unit" and "Lever" are the words the site used to
 * replace by itself, so they are what must now come through untouched.
 */
const sql = localSql();
type Family = { categoryId: number; id: number; slug: string; tag: string };

const test = base.extend<{ family: Family }>({
  family: async ({}, provide) => {
    const tag = randomUUID().slice(0, 8);
    const slug = `persian-content-${tag}`;
    // Sorted last, so no other test's "first category" is ever this one.
    const [category] = await sql<{ id: number }[]>`
      INSERT INTO categories (slug, path, depth, name_en, name_fa, sort)
      VALUES (${slug}, ${slug}, 0, ${`Content ${tag}`}, ${`محتوا ${tag}`}, 1000001) RETURNING id`;
    try {
      const [family] = await sql<{ id: number }[]>`
        INSERT INTO product_families (slug, category_id, name_en, name_fa, product_count)
        VALUES (${slug}, ${category.id}, 'Strainer', 'صافی دستی', 1) RETURNING id`;
      await sql`
        INSERT INTO spec_defs (family_id, key, label_en, label_fa, kind, in_table, sort) VALUES
          (${family.id}, 'unit', 'Pressure Unit', 'یکای فشار', 'text', true, 1),
          (${family.id}, 'handle', 'Handle Type', '', 'text', true, 2)`;
      await sql`
        INSERT INTO products (family_id, part_number, price_cents, specs)
        VALUES (${family.id}, ${`PC${tag}`.toUpperCase()}, 1000, ${sql.json({ unit: "bar", handle: "Lever" })})`;
      await provide({ categoryId: category.id, id: family.id, slug, tag });
    } finally {
      await sql`DELETE FROM categories WHERE id = ${category.id}`; // its family goes with it
    }
  },
});
test.afterAll(() => sql.end());

const stored = async (id: number) => {
  const [row] = await sql<{ en: string; fa: string }[]>`
    SELECT name_en AS en, name_fa AS fa FROM product_families WHERE id = ${id}`;
  return { ...row };
};

test("Persian text can be cleared, and the storefront follows the current English", async ({ page, isMobile, family }) => {
  const t = getDict("fa");
  const title = page.getByRole("heading", { level: 1 });
  const storefront = () => page.goto(`/fa/f/${family.slug}`);

  await storefront();
  await expect(title).toHaveText("صافی دستی");
  // Neither the English value nor the heading left empty is translated.
  await expect(page.locator("main")).toContainText("Lever");
  await expect(page.locator("main")).not.toContainText("اهرمی");

  await page.setExtraHTTPHeaders(freshAddressHeader());
  await adminSignIn(page, "fa");

  if (isMobile) {
    await page.goto(`/fa/admin/products?cat=f:${family.id}&edit=details`);
    await page.locator("#mtx-name-fa").fill("");
    await page.locator(".mtx-pending-save").click();
  } else {
    await page.goto(`/fa/admin/products/categories/${family.categoryId}`);
    await page.locator(`input[name="card-nameFa-family-${family.id}"]`).fill("");
    await page.getByRole("button", { name: t.catalogEditSave, exact: true }).click();
  }
  await expect.poll(() => stored(family.id)).toEqual({ en: "Strainer", fa: "" });
  await storefront();
  await expect(title).toHaveText("Strainer");
  await expect(page).toHaveTitle(/^Strainer/);

  await sql`UPDATE product_families SET name_en = 'Y Strainer' WHERE id = ${family.id}`;
  await storefront();
  await expect(title).toHaveText("Y Strainer");
});

test("empty Persian names leave no blank anywhere a buyer meets them", async ({ page, family }) => {
  const part = `PC${family.tag}`.toUpperCase();
  const english = `Content ${family.tag}`;
  await sql`UPDATE categories SET name_fa = '' WHERE id = ${family.categoryId}`;
  await sql`UPDATE product_families SET name_fa = '', desc_en = 'Keeps lines clean.' WHERE id = ${family.id}`;

  await page.goto(`/fa/c/${family.slug}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(english);
  await expect(page).toHaveTitle(new RegExp(`^${english}`));
  await expect(page.locator(`main a[href="/fa/f/${family.slug}"]`).filter({ hasText: "Strainer" }).first()).toBeVisible();

  await page.goto(`/fa/f/${family.slug}`);
  await expect(page.locator("main").getByRole("link", { name: english }).first()).toBeAttached();
  await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /^Keeps lines clean\. ۱ /);

  await page.goto(`/fa/search?q=${part}`);
  await expect(page.locator("main")).toContainText(part);
  await expect(page.locator("main")).toContainText("Strainer");

  await page.setExtraHTTPHeaders(freshAddressHeader());
  await addToCart(page, "fa", family.slug);
  await page.goto("/fa/cart");
  await expect(page.locator("main")).toContainText("Strainer");
});

test("a Persian column heading can be cleared, and the table shows the English one", async ({ page, isMobile, family }) => {
  test.skip(isMobile, "The column editor and the table's headings are desktop controls.");
  const t = getDict("fa");
  const headings = page.locator(".spec-table thead");
  await page.goto(`/fa/f/${family.slug}`);
  await expect(headings).toContainText("یکای فشار");
  await expect(headings).toContainText("Handle Type");

  await page.setExtraHTTPHeaders(freshAddressHeader());
  await adminSignIn(page, "fa");
  await page.goto(`/fa/admin/products/${family.id}/columns`);
  // Found by its value: the box is identified by its table column alone.
  const boxes = page.locator('form input[dir="rtl"]');
  const values = await boxes.evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
  await boxes.nth(values.indexOf("یکای فشار")).fill("");
  await page.getByRole("button", { name: t.columnsSave, exact: true }).click();
  await expect.poll(async () => {
    const rows = await sql<{ fa: string }[]>`
      SELECT label_fa AS fa FROM spec_defs WHERE family_id = ${family.id} ORDER BY sort`;
    return rows.map((row) => row.fa);
  }).toEqual(["", ""]);

  await page.goto(`/fa/f/${family.slug}`);
  await expect(headings).toContainText("Pressure Unit");
  await expect(headings).not.toContainText("یکای فشار");
});

test("English labels on a Persian phone card keep each number beside its own label", async ({ page, isMobile, family }) => {
  test.skip(!isMobile, "The card title exists on phones only.");
  await sql`
    INSERT INTO spec_defs (family_id, key, label_en, label_fa, kind, in_table, sort) VALUES
      (${family.id}, 'ratio', 'Ratio', '', 'number', true, 3), (${family.id}, 'flow', 'Flow', '', 'number', true, 4)`;
  await sql`UPDATE products SET specs = ${sql.json({ ratio: 72, flow: 3.3 })} WHERE family_id = ${family.id}`;

  await page.goto(`/fa/f/${family.slug}`);
  // Read left to right on screen. Without isolation the two pairs join into one
  // English run, and it shows "3.3 Ratio 72 · Flow".
  const read = await page.locator(".card-summary").first().evaluate((title) => {
    const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
    const words: { text: string; left: number }[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!/[a-z0-9]/i.test(node.textContent ?? "")) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      words.push({ text: node.textContent!.trim(), left: range.getBoundingClientRect().left });
    }
    return words.sort((a, b) => a.left - b.left).map((word) => word.text);
  });
  expect(read).toEqual(["Flow", "3.3", "Ratio", "72"]);
});
