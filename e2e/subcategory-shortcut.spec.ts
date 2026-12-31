import { randomUUID } from "node:crypto";
import { test as base, expect, type Page } from "@playwright/test";
import { getDict, type Locale } from "../src/lib/i18n";
import { expectNoAccessibilityViolations } from "./accessibility";
import { adminSignIn, freshAddressHeader, localSql } from "./shop";

/**
 * A subcategory with one product table: buyers reach the table in one click,
 * and staff start it in one step.
 *
 * Against a real build, because category pages are cached: a link that only
 * moved in the database would look right in development and stay wrong for
 * buyers for an hour. Each test brings a top category of its own.
 */
const sql = localSql();
type Category = { id: number; path: string; name: string; nameFa: string };

async function addCategory(name: string, nameFa: string, parent?: Category): Promise<Category> {
  const slug = name.toLowerCase().replaceAll(" ", "-");
  const path = parent ? `${parent.path}/${slug}` : slug;
  // Sorted last, so no other test's "first category" is ever this one.
  const [{ id }] = await sql<{ id: number }[]>`
    INSERT INTO categories (slug, parent_id, path, depth, name_en, name_fa, sort)
    VALUES (${slug}, ${parent?.id ?? null}, ${path}, ${parent ? 1 : 0}, ${name}, ${nameFa}, 1000000)
    RETURNING id`;
  return { id, path, name, nameFa };
}

const addFamily = (category: Category, slug: string) => sql`
  INSERT INTO product_families (slug, category_id, name_en, name_fa, product_count)
  VALUES (${slug}, ${category.id}, ${slug}, '', 1)`;

const test = base.extend<{ root: Category; tag: string }>({
  tag: async ({}, provide) => provide(randomUUID().slice(0, 8)),
  root: async ({ tag }, provide) => {
    const root = await addCategory(`Shortcut ${tag}`, `میان‌بر ${tag}`);
    try {
      await provide(root);
    } finally {
      const numbers = await sql<{ n: number }[]>`
        SELECT f.family_number AS n FROM product_families f JOIN categories c ON c.id = f.category_id
        WHERE c.parent_id = ${root.id} AND f.family_number IS NOT NULL`;
      await sql`DELETE FROM categories WHERE id = ${root.id}`; // everything below goes with it
      for (const { n } of numbers) {
        await sql`DELETE FROM part_number_registry WHERE family_number = ${n}`;
        await sql`DELETE FROM retired_part_numbers WHERE part_number LIKE ${`${n}%`}`;
      }
    }
  },
});
test.afterAll(() => sql.end());

/** The subcategory's picture on its parent's page. */
async function tile(page: Page, locale: Locale, root: Category, category: Category) {
  await page.goto(`/${locale}/c/${root.path}`);
  const name = locale === "fa" ? category.nameFa : category.name;
  return page.locator("main a:has(.tile-face)").filter({ hasText: name });
}

for (const locale of ["en", "fa"] as Locale[]) {
  test(`${locale}: only a subcategory with one family skips to its table`, async ({ page, root, tag }) => {
    const single = await addCategory(`Single ${tag}`, `تکی ${tag}`, root);
    const several = await addCategory(`Several ${tag}`, `چندتایی ${tag}`, root);
    await addFamily(single, `only-${tag}`);
    for (const n of [1, 2]) await addFamily(several, `one-of-${n}-${tag}`);

    await expect(await tile(page, locale, root, several)).toHaveAttribute("href", `/${locale}/c/${several.path}`);
    await (await tile(page, locale, root, single)).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/f/only-${tag}$`));

    // The subcategory's own page is still there, one step back up the trail.
    await page.getByRole("navigation").getByRole("link", { name: locale === "fa" ? single.nameFa : single.name }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/c/${single.path}$`));
    await expect(page.locator(`main a[href="/${locale}/f/only-${tag}"]`)).toBeVisible();
  });

  test(`${locale}: staff add products straight into a subcategory`, async ({ page, root, tag, isMobile }, testInfo) => {
    const t = getDict(locale);
    const empty = await addCategory(`Empty ${tag}`, `خالی ${tag}`, root);
    await page.setExtraHTTPHeaders(freshAddressHeader());
    await adminSignIn(page, locale);
    await page.goto(`/${locale}/admin/products?cat=c:${empty.id}`);
    const start = page.getByRole("button", { name: t.taxonomyStartProducts, exact: true });
    await expect(start).toBeVisible();
    await expectNoAccessibilityViolations(page, testInfo, isMobile ? ".mtx" : ".taxonomy-card");
    await page.screenshot({ path: testInfo.outputPath(`${locale}-empty-subcategory.png`), fullPage: true });
    if (!isMobile) {
      const actions = page.locator(".taxonomy-title-actions");
      for (const name of [t.taxonomyEditImageText, t.taxonomyAddFamily]) {
        await actions.getByRole("button", { name, exact: true }).click();
        await expect(start).toBeDisabled();
        await page.getByRole("button", { name: t.fxCancel, exact: true }).click();
        await expect(start).toBeEnabled();
      }
    }
    await start.click();

    // It opens the new table itself, ready for products.
    await expect(page.getByRole("heading", { name: t.taxonomyCatalogImport })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`${locale}-new-table.png`), fullPage: true });
    const families = await sql<{ id: number; slug: string; nameEn: string; nameFa: string }[]>`
      SELECT id, slug, name_en AS "nameEn", name_fa AS "nameFa" FROM product_families WHERE category_id = ${empty.id}`;
    expect(families).toHaveLength(1);
    await expect(page).toHaveURL((url) => url.searchParams.get("cat") === `f:${families[0].id}`);
    expect(families[0]).toMatchObject({ nameEn: empty.name, nameFa: empty.nameFa });

    // A buyer has already seen the parent page without it, so it is cached.
    await expect(await tile(page, locale, root, empty)).toHaveCount(0);
    await page.goto(`/${locale}/admin/products/${families[0].id}/new`);
    await page.getByLabel(t.price, { exact: true }).fill("12.34");
    await page.getByRole("button", { name: t.newProduct, exact: true }).click();
    await expect.poll(async () => {
      const [{ n }] = await sql`SELECT count(*)::int AS n FROM products WHERE family_id = ${families[0].id}`;
      return n;
    }).toBe(1);
    const [{ part }] = await sql`SELECT part_number AS part FROM products WHERE family_id = ${families[0].id}`;
    await expect(page.getByText(t.newProductCreated.replace("{part}", part), { exact: true })).toBeVisible();
    await (await tile(page, locale, root, empty)).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/f/${families[0].slug}$`));
  });
}

test("a slow answer does not take staff away from what they started meanwhile", async ({ page, root, tag, isMobile }) => {
  const t = getDict("en");
  const empty = await addCategory(`Slow ${tag}`, "", root);
  const address = `/en/admin/products?cat=c:${empty.id}`;
  await page.setExtraHTTPHeaders(freshAddressHeader());
  await adminSignIn(page, "en");
  await page.goto(address);

  let answer = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await page.route("**/admin/products**", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  await page.getByRole("button", { name: t.taxonomyStartProducts, exact: true }).click();
  await page.getByRole("button", { name: `+ ${t.taxonomyProductFamily}`, exact: true }).click();
  const name = isMobile
    ? page.getByRole("dialog").getByLabel(t.catalogEditNameEn)
    : page.locator(".taxonomy-create-form input");
  await name.fill("Half-typed name");
  answer();

  // The refreshed tree is the sign that the answer has been handled.
  await expect(page.getByRole("button", { name: t.taxonomyStartProducts, exact: true })).toHaveCount(0);
  await expect(name).toHaveValue("Half-typed name");
  expect(new URL(page.url()).searchParams.get("cat")).toBe(`c:${empty.id}`);
});
