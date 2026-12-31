"use client";

import { useLayoutEffect, useRef, useState, useTransition } from "react";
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
  disabled,
  className,
  errorClassName,
}: {
  category: AdminTaxonomyNode;
  locale: Locale;
  disabled: boolean;
  className: string;
  errorClassName: string;
}) {
  const t = getDict(locale);
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const blocked = useRef(disabled);

  // Staff can start a draft while the request is in flight. Unmounting is not
  // a sign that they left: the refreshed tree has a family here, so it can
  // take this button away before the answer is read. The address is that sign.
  useLayoutEffect(() => {
    blocked.current = disabled;
  }, [disabled]);

  function start() {
    if (disabled || pending) return;
    const address = window.location.href;
    setError(null);
    startTransition(async () => {
      try {
        const result = await startProductsAction(category.id, locale);
        if (blocked.current || window.location.href !== address) return;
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
      <button type="button" className={className} disabled={disabled || pending} onClick={start}>
        {t.taxonomyStartProducts}
      </button>
      {error && <p role="alert" className={errorClassName}>{error}</p>}
    </>
  );
}
