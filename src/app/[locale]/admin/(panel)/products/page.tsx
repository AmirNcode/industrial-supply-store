import Link from "next/link";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/admin";
import { notFound } from "next/navigation";
import { DEMO_MODE } from "@/lib/demo";
import { getAdminTaxonomyNodes } from "@/db/familyQueries";
import { isLocale, getDict, type Locale } from "@/lib/i18n";
import { TaxonomyWorkbench } from "./TaxonomyWorkbench";

/**
 * One hierarchy-aware products workbench: taxonomy, content, order and import.
 *
 * Readable under DEMO_MODE like the rest of the panel, but every write control
 * is disabled — and `assertAdminWrite` refuses the action regardless, so a
 * hand-made POST gets the same answer as a disabled button. The sign-in gate
 * is `requireAdmin()` below, not the panel layout (see `lib/admin.ts`).
 */
export default async function AdminProductsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const l = locale as Locale;
  await requireAdmin(l);
  const t = getDict(l);

  const nodes = await getAdminTaxonomyNodes();

  return (
    <>
      {DEMO_MODE && (
        <p className="mb-3 border border-[var(--color-warn-line)] bg-[var(--color-warn-soft)] px-3 py-2 text-[12px]">
          {t.importReadOnly}
        </p>
      )}
      <Link prefetch={false} className="mb-3 inline-block text-sm font-bold underline" href={`/${l}/admin/products/home`}>
        {t.homeTiles}
      </Link>
      {/* Phones only, until the phone flow has replaced the hidden desktop
          card; globals.css hides it on desktop and once `.mtx` is up. */}
      <p className="taxonomy-mobile-wait">{t.taxonomyLoading}</p>
      <Suspense fallback={<div className="taxonomy-loading">{t.taxonomyLoading}</div>}>
        <TaxonomyWorkbench nodes={nodes} locale={l} demo={DEMO_MODE} />
      </Suspense>
    </>
  );
}
