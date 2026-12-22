"use client";

import { useEffect, useState } from "react";
import { getDict, type Locale } from "@/lib/i18n";

const key = "umami.disabled";

export function BrowserStatsSetting({ locale }: { locale: Locale }) {
  const t = getDict(locale);
  const [excluded, setExcluded] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    function read() {
      try {
        setExcluded(Boolean(localStorage.getItem(key)));
      } catch {
        setFailed(true);
      }
    }
    read();
    window.addEventListener("storage", read);
    return () => window.removeEventListener("storage", read);
  }, []);

  return (
    <section className="mb-4 border border-[var(--color-rule)] p-3">
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input
          type="checkbox"
          checked={excluded ?? false}
          disabled={excluded === null || failed}
          onChange={(event) => {
            try {
              if (event.target.checked) localStorage.setItem(key, "1");
              else localStorage.removeItem(key);
              setExcluded(event.target.checked);
            } catch {
              setFailed(true);
            }
          }}
        />
        {t.statsExclude}
      </label>
      <p className="mt-1 text-xs">{t.statsHint}</p>
      {failed && <p role="alert">{t.statsUnavailable}</p>}
    </section>
  );
}
