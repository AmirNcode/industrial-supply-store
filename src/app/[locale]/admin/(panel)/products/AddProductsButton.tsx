"use client";

import { useRef, useState, useTransition } from "react";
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
  const button = useRef<HTMLButtonElement>(null);

  function start() {
    if (disabled || pending) return;
    const address = window.location.href;
    // Staff who press or type anything else before the answer comes have moved
    // on: a form, a sheet, another tab. Then the new table only appears in the
    // tree. A second click on this button is not moving on, nor is a held key.
    // "click", not "pointerdown": scrolling the page by touch is not either.
    let movedOn = false;
    const noticeInput = (event: Event) => {
      if (button.current?.contains(event.target as Node)) return;
      if (event instanceof KeyboardEvent && event.repeat) return;
      movedOn = true;
    };
    window.addEventListener("click", noticeInput, true);
    window.addEventListener("keydown", noticeInput, true);
    setError(null);
    startTransition(async () => {
      try {
        const result = await startProductsAction(category.id, locale);
        if (result.kind === "error") setError(createErrorText(result.message, t));
        else if (!movedOn && window.location.href === address) {
          router.push(`/${locale}/admin/products?cat=${result.createdKey}`);
        }
      } catch {
        setError(t.taxonomyStartProductsFailed);
      } finally {
        window.removeEventListener("click", noticeInput, true);
        window.removeEventListener("keydown", noticeInput, true);
      }
    });
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        className={className}
        disabled={disabled || pending}
        onClick={start}
      >
        {t.taxonomyStartProducts}
      </button>
      {error && <p role="alert" className={errorClassName}>{error}</p>}
    </>
  );
}
