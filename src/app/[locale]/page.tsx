import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTopCategories, getHomeFamilies, type HomeFamily } from "@/db/queries";
import { CategorySidebar } from "@/components/CategorySidebar";
import { CatalogImage } from "@/components/CatalogImage";
import { isLocale, getDict, pick, type Locale } from "@/lib/i18n";
import { categorySpine } from "@/lib/categoryColor";
import { formatInt } from "@/lib/money";
import { pageAlternates } from "@/lib/siteDomains";

/** Sales edits invalidate both cached homepages. */
export const revalidate = 3600;

/**
 * Here and not in the locale layout: a layout's `alternates` reach every page
 * under it, so each one without its own would claim to be the home page.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = getDict(locale);
  return {
    // Written out in full: the layout's title template reaches the pages below
    // it but not this one, which is in the layout's own segment, so a bare
    // title here drops the brand from the tab and from search results.
    title: { absolute: `${t.catalogTitle} | ${t.brand}` },
    alternates: pageAlternates(locale, ""),
  };
}

export default async function HomePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const l = locale as Locale;
  const t = getDict(l);

  const [tops, featured] = await Promise.all([
    getTopCategories(),
    getHomeFamilies(),
  ]);

  const byRoot = new Map<string, HomeFamily[]>();
  for (const f of featured) {
    if (!byRoot.has(f.rootPath)) byRoot.set(f.rootPath, []);
    byRoot.get(f.rootPath)!.push(f);
  }

  return (
    <div className="flex gap-4 px-3 pt-2">
      <CategorySidebar locale={l} />

      <main className="min-w-0 flex-1">
        <h1 className="mb-3 hidden border-b border-[var(--color-ink)] pb-1 text-[13px] font-bold lg:block">
          {t.allCategories}
        </h1>

        {tops.filter((top) => byRoot.has(top.path)).map((top) => {
          const families = byRoot.get(top.path)!;
          const tileCount = families[0].tileCount;

          return (
            <section key={top.id} className="mb-6 lg:mb-8">
              {/* baseline alignment, not centre: the heading and the link are
                  five sizes apart and centring leaves the link floating. */}
              <h2 className="mb-3 flex items-center justify-between gap-3 border-b border-[var(--color-rule)] pb-1">
                <Link
                  prefetch={false}
                  href={`/${l}/c/${top.path}`}
                  className="min-w-0 text-[19px] font-bold text-[var(--color-navy)] lg:text-[21px]"
                >
                  {pick(top, "name", l)}
                </Link>
                <Link
                  href={`/${l}/c/${top.path}`}
                  prefetch={false}
                  className="shrink-0 text-[12px] font-bold uppercase tracking-[0.06em] text-[var(--color-navy)]"
                >
                  {t.viewAll}
                  {/* The chevron points the way the page reads. */}
                  <span aria-hidden="true" className="ms-1 inline-block rtl:rotate-180">
                    ›
                  </span>
                </Link>
              </h2>

              <FamilyTiles locale={l} spinePath={top.path} items={families.slice(0, tileCount)} />
              {families.length > tileCount && (
                <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2 border-t border-[var(--color-rule-light)] pt-2 text-[13px]">
                  {families.slice(tileCount).map((family) => (
                    <li key={family.id}>
                      <Link href={`/${l}/f/${family.slug}`} prefetch={false}>
                        {pick(family, "name", l)}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </main>
    </div>
  );
}

function FamilyTiles({
  locale,
  spinePath,
  items,
}: {
  locale: Locale;
  spinePath: string;
  items: HomeFamily[];
}) {
  const t = getDict(locale);
  if (items.length === 0) return null;

  return (
    // Three across on a phone; on desktop a fixed tile width so a category with
    // two families does not stretch them into billboards.
    <ul className="grid grid-cols-3 gap-x-3 gap-y-4 sm:grid-cols-5 lg:[grid-template-columns:repeat(auto-fill,124px)]">
      {items.map((f) => (
        <li key={f.id}>
          <Link
            href={`/${locale}/f/${f.slug}`}
            prefetch={false}
            className="group block text-center hover:no-underline"
          >
            <span
              // The spine colour is the top-level category's, so a tile still
              // reads as belonging to the section it sits under.
              className="tile-face mx-auto flex aspect-square w-full items-center justify-center lg:h-[92px] lg:w-[92px]"
              style={{ "--spine": categorySpine(spinePath) } as React.CSSProperties}
            >
              <CatalogImage
                imageUrl={f.imageUrl}
                icon={f.icon}
                alt={pick(f, "name", locale)}
                size={66}
                className="h-3/5 w-3/5 object-contain lg:h-[66px] lg:w-[66px]"
              />
            </span>
            <span className="mt-1 block text-[11.5px] font-semibold leading-tight text-[var(--color-ink)] group-hover:text-[var(--color-navy)] group-hover:underline">
              {pick(f, "name", locale)}
            </span>
            <span className="mt-0.5 block text-[10.5px] leading-tight text-[var(--color-ink-faint)]">
              <span className="tech">{formatInt(f.productCount, locale)}</span>{" "}
              {t.productsLower}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
