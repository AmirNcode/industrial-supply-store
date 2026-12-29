import { test, expect } from "@playwright/test";
import { getDict, type Locale } from "../src/lib/i18n";
import { freshAddressHeader } from "./shop";

/**
 * Crawlers opened tens of thousands of filtered family pages a day from one or
 * two addresses, each one built from the database. An address over its hourly
 * allowance gets a short notice instead (src/lib/filteredViewLimit.ts). Every
 * context brings its own address, so no other spec shares the count.
 */
const family = "oil-resistant-buna-n-o-rings";
const filtered = "?f_no_such_column=1";

test("over the hourly allowance only filtered views stop, for that visitor alone", async ({ browser, isMobile }) => {
  const heavy = await browser.newContext({ extraHTTPHeaders: freshAddressHeader() });
  const other = await browser.newContext({ extraHTTPHeaders: freshAddressHeader() });
  try {
    for (let done = 0; done < 100; done += 10) {
      const batch = await Promise.all(
        Array.from({ length: 10 }, () => heavy.request.get(`/en/f/${family}${filtered}`)),
      );
      for (const response of batch) {
        expect(response.status()).toBe(200);
        expect(await response.text()).not.toContain(getDict("en").filtersPaused);
      }
    }

    const page = await heavy.newPage();
    for (const locale of ["en", "fa"] as Locale[]) {
      const t = getDict(locale);
      await page.goto(`/${locale}/f/${family}${filtered}`);
      await expect(page.getByRole("heading", { level: 1, name: t.filtersPaused })).toBeVisible();
      await expect(page.getByText(t.filtersPausedHour)).toBeVisible();
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
      await expect(page.locator("label.row-expand")).toHaveCount(0);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
        "the notice must not scroll sideways",
      ).toBe(true);

      // The way on is the whole family, which is never limited.
      await page.getByRole("link", { name: t.filtersPausedShowAll }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/f/${family}$`));
      await expect(page.locator("label.row-expand").first()).toBeVisible();
      const partNumber = (await page.locator("label.row-expand").first().innerText()).trim();
      await page.goto(`/${locale}/f/${family}?pn=${encodeURIComponent(partNumber)}`);
      await expect(page.locator("label.row-expand").first()).toBeVisible();
    }

    if (!isMobile) {
      // Clicking a filter inside the site shows the notice too, not an error.
      await page.goto(`/en/f/${family}`);
      await page.locator('aside a[href*="?f_"]').first().click();
      await expect(page.getByRole("heading", { level: 1, name: getDict("en").filtersPaused })).toBeVisible();
    }

    const visitor = await other.newPage();
    await visitor.goto(`/en/f/${family}`);
    await expect(visitor.locator("label.row-expand").first()).toBeVisible();
    const shared = await visitor.locator('a[href*="?f_"]').first().getAttribute("href");
    await visitor.goto(shared!);
    await expect(visitor.locator("label.row-expand").first()).toBeVisible();
  } finally {
    await heavy.close();
    await other.close();
  }
});
