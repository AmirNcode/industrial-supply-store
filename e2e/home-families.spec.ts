import { randomUUID } from "node:crypto";
import { test as base, expect, type Browser, type Page } from "@playwright/test";
import { getDict } from "../src/lib/i18n";
import { expectNoAccessibilityViolations } from "./accessibility";
import { adminSignIn, freshAddressHeader, localSql } from "./shop";

/**
 * Admin > Products > Homepage families, and the retired family address.
 *
 * Both only prove themselves against a real build: the home page is cached, so
 * a saved order that never purges it looks right in the database and in
 * development while buyers keep the old page for an hour.
 *
 * The desktop and phone projects share one database and may run at once, so
 * every test brings a top category of its own and never edits one it found.
 * These tests alone also take turns, whichever worker they run in: they share
 * the cached home pages, and Next dates a page by when its render finished, so
 * one test's visit overlapping another's save would keep the older page.
 *
 * Setting up and clearing away live in fixtures: Playwright runs a fixture's
 * teardown, with time of its own, even when the test failed or timed out.
 */
const sql = localSql();
type Root = { id: number; path: string; name: string; key: string; families: { slug: string; name: string }[] };

const RETIRED = { old: "air-pressure-regulators", current: "air-pressure-regulator" };
/** Any number, as long as every worker takes the same lock. A killed worker lets go of it. */
const TURN = 20261222;

const test = base.extend<{ root: Root; retired: void }>({
  root: async ({ browser }, provide) => {
    const tag = randomUUID().slice(0, 8);
    const slug = `home-order-${tag}`;
    const name = `Home order ${tag}`;
    await sql`SELECT pg_advisory_lock(${TURN})`;
    // Sorted last, so no other test's "first category" is ever this one.
    const [{ id }] = await sql<{ id: number }[]>`
      INSERT INTO categories (slug, path, depth, name_en, name_fa, sort)
      VALUES (${slug}, ${slug}, 0, ${name}, ${`ترتیب ${tag}`}, 1000000) RETURNING id`;
    try {
      const families = Array.from({ length: 6 }, (_, i) => ({ slug: `${slug}-${i + 1}`, name: `${name} family ${i + 1}` }));
      for (const [i, family] of families.entries()) {
        await sql`INSERT INTO product_families (slug, category_id, name_en, name_fa, sort, product_count)
          VALUES (${family.slug}, ${id}, ${family.name}, ${`خانواده ${tag} ${i + 1}`}, ${i}, 1)`;
      }
      await provide({ id, path: slug, name, key: `home-tiles:${id}`, families });
      await clearHomePages(browser, id, name);
    } finally {
      await sql`DELETE FROM app_settings WHERE key = ${`home-tiles:${id}`}`;
      await sql`DELETE FROM categories WHERE id = ${id}`; // its families go with it
      await sql`SELECT pg_advisory_unlock(${TURN})`;
    }
  },
  /**
   * The two regulator addresses, free to use. They are fixed in the code, so
   * they cannot be made unique like the rest: `root` makes tests take turns,
   * and a family already there is moved to another address, not hidden, so
   * nothing about its visibility has to be remembered.
   */
  retired: async ({ root }, provide) => {
    const slugs = [RETIRED.old, RETIRED.current];
    const putBack = () => sql`
      UPDATE product_families SET slug = split_part(slug, '--aside', 1)
      WHERE slug = ANY(${slugs.map((slug) => `${slug}--aside`)})`;
    try {
      await putBack(); // left by a run that was killed: it is nobody else's turn
      await sql`UPDATE product_families SET slug = slug || '--aside' WHERE slug = ANY(${slugs})`;
      await provide();
    } finally {
      await sql`DELETE FROM product_families WHERE slug = ANY(${slugs}) AND category_id = ${root.id}`;
      await putBack();
    }
  },
});

test.afterAll(() => sql.end());

/**
 * The cached home pages outlive the rows they were drawn from, and later tests
 * open them. Only a save purges them, so empty the category and save it once.
 */
async function clearHomePages(browser: Browser, id: number, name: string) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const t = getDict("en");
    await page.setExtraHTTPHeaders(freshAddressHeader());
    await adminSignIn(page, "en");
    const editor = await openEditor(page, name);
    await sql`UPDATE product_families SET is_visible = false WHERE category_id = ${id}`;
    await editor.getByRole("button", { name: t.tileAutomatic }).click();
    await editor.getByRole("button", { name: t.tileSave }).click();
    // A save that is accepted redraws this page too, now without the category.
    await expect(editor).toHaveCount(0);
  } finally {
    await context.close();
  }
}

async function openEditor(page: Page, name: string) {
  await page.goto("/en/admin/products/home");
  const editor = page.locator("details").filter({ has: page.locator("summary", { hasText: name }) });
  await editor.locator("summary").click();
  return editor;
}

/** The families shown with a picture on a home page, in order. */
async function pictured(page: Page, locale: "en" | "fa", path: string): Promise<string[]> {
  await page.goto(`/${locale}`);
  const section = page.locator("main section").filter({ has: page.locator(`h2 a[href="/${locale}/c/${path}"]`) });
  const hrefs = await section.locator(`a[href^="/${locale}/f/"]:has(.tile-face)`)
    .evaluateAll((links) => links.map((a) => a.getAttribute("href")!.split("/").pop()!));
  return hrefs;
}

test("a saved family order shows at once on both home pages", async ({ page, root }, testInfo) => {
  const t = getDict("en");
  const slugOf = (name: string) => root.families.find((family) => family.name === name)?.slug;
  // Both home pages are cached before the save, as they are for buyers.
  for (const locale of ["en", "fa"] as const) await page.goto(`/${locale}`);
  await page.setExtraHTTPHeaders(freshAddressHeader());
  await adminSignIn(page, "en");
  const editor = await openEditor(page, root.name);
  const rows = editor.locator("ol li");
  const names = () => rows.locator("bdi").allTextContents();
  await expectNoAccessibilityViolations(page, testInfo, "details[open]");

  // Every pictured family is ticked, including the ones filled in automatically.
  const before = await names();
  const ticked = await editor.locator("label:has(input:checked) bdi").allTextContents();
  expect([...ticked].sort()).toEqual([...before].sort());

  // Moving a row to the top keeps the keyboard where it was.
  await rows.nth(1).getByRole("button").first().focus();
  await page.keyboard.press("Enter");
  const moved = [before[1], before[0], ...before.slice(2)];
  expect(await names()).toEqual(moved);
  await expect(rows.first().getByRole("button").first()).toBeFocused();

  // Trying a smaller limit does not throw the order away.
  await editor.locator("select").selectOption("1");
  expect(await names()).toEqual(moved.slice(0, 1));
  await editor.locator("select").selectOption("5");
  expect((await names()).slice(0, 2)).toEqual(moved.slice(0, 2));

  await editor.getByRole("button", { name: t.tileSave }).click();
  await expect(editor.getByText(t.tileSaved, { exact: true })).toBeVisible();
  for (const locale of ["en", "fa"] as const) {
    expect(await pictured(page, locale, root.path)).toEqual(moved.map(slugOf));
  }
});

test("a second tab opened earlier cannot overwrite a newer order", async ({ page, root }) => {
  const t = getDict("en");
  await page.setExtraHTTPHeaders(freshAddressHeader());
  await adminSignIn(page, "en");
  const editor = await openEditor(page, root.name);
  const stale = await page.context().newPage();
  const staleEditor = await openEditor(stale, root.name);

  // Twice from the same page: a person's own saves never count as stale.
  for (const limit of ["3", "4"]) {
    await editor.locator("select").selectOption(limit);
    await editor.getByRole("button", { name: t.tileSave }).click();
    await expect(editor.getByText(t.tileSaved, { exact: true })).toBeVisible();
  }
  await staleEditor.locator("select").selectOption("2");
  await staleEditor.getByRole("button", { name: t.tileSave }).click();
  await expect(staleEditor.getByRole("alert")).toHaveText(t.tileError);
  const [row] = await sql<{ value: string }[]>`SELECT value FROM app_settings WHERE key = ${root.key}`;
  expect(JSON.parse(row.value).count).toBe(4);
});

test("the retired regulator address moves permanently, filters included", async ({ request, root, retired }) => {
  void retired;
  const { old, current } = RETIRED;
  const publish = (slug: string, visible: boolean) => sql`
    INSERT INTO product_families (slug, category_id, name_en, name_fa, is_visible, product_count)
    VALUES (${slug}, ${root.id}, 'Air Pressure Regulator', 'Air Pressure Regulator', ${visible}, 1)
    ON CONFLICT (slug) DO UPDATE SET is_visible = excluded.is_visible`;
  const visit = (path: string) => request.get(path, { maxRedirects: 0 });

  await publish(current, true);
  for (const locale of ["en", "fa"]) {
    const moved = await visit(`/${locale}/f/${old}?f_class=a&f_class=b%26c&utm_source=x`);
    expect(moved.status()).toBe(308);
    expect(moved.headers().location).toBe(`/${locale}/f/${current}?f_class=a&f_class=b%26c&utm_source=x`);
  }
  // No redirect to a page that is not there.
  await publish(current, false);
  expect((await visit(`/en/f/${old}`)).status()).toBe(404);
  // A published family at the old address keeps it.
  await publish(current, true);
  await publish(old, true);
  expect((await visit(`/en/f/${old}`)).status()).toBe(200);
});
