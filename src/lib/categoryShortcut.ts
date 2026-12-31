/**
 * Where a subcategory tile leads.
 *
 * Staff think of a subcategory with one product table as the table itself, and
 * its own page would hold a single card to click again. So when exactly one
 * family is on show, the tile goes straight to it; a second family brings the
 * choice back by itself.
 *
 * Only the link changes. The subcategory page still answers, because staff
 * write descriptions there, search engines list it, and the family page's
 * breadcrumb leads back to it. Redirecting it would lose the first two and send
 * that breadcrumb in a circle.
 */
export function categoryTileHref(
  locale: string,
  category: { id: number; path: string; productCount: number },
  /** Visible families with products, from the parent's whole subtree. */
  families: readonly { slug: string; categoryId: number; productCount: number }[],
): string {
  const own = families.filter((family) => family.categoryId === category.id);
  // The count covers everything below the category, so a match also proves
  // that nothing sits deeper, out of reach of the shortcut.
  return own.length === 1 && own[0].productCount === category.productCount
    ? `/${locale}/f/${own[0].slug}`
    : `/${locale}/c/${category.path}`;
}
