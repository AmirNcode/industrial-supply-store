"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { AdminTaxonomyNode } from "@/lib/adminTaxonomy";
import { getDict, type Locale } from "@/lib/i18n";
import { startProductsAction } from "./actions";
import { createErrorText } from "./taxonomyText";

/**
 * The one-step start for an empty subcategory: creates its product table under
 * the same name and opens it, ready to type or import products.
 *
 * It moves with the router rather than the workbench's own history writes. The
 * navigation brings the refreshed tree and the new address together, so the
 * page is never asked to select a family it has not heard of yet.
 */
export function AddProductsButton({
  category,
  locale,
  demo,
  className,
  errorClassName,
}: {
  category: AdminTaxonomyNode;
  locale: Locale;
  demo: boolean;
  className: string;
  errorClassName: string;
}) {
  const t = getDict(locale);
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function start() {
    if (pending) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await startProductsAction(category.id, locale);
        if (result.kind === "created") {
          router.push(`/${locale}/admin/products?cat=${result.createdKey}`);
        } else setError(createErrorText(result.message, t));
      } catch {
        setError(t.taxonomyStartProductsFailed);
      }
    });
  }

  return (
    <>
      <button type="button" className={className} disabled={demo || pending} onClick={start}>
        {t.taxonomyStartProducts}
      </button>
      {error && <p role="alert" className={errorClassName}>{error}</p>}
    </>
  );
}
