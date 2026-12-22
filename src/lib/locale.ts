/**
 * Which languages exist and how to move between them. No wording lives here:
 * that is `i18n.ts`, which browser code must not import (see `clientText.ts`).
 */
export const locales = ["en", "fa"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "fa";

export function isLocale(v: string): v is Locale {
  return (locales as readonly string[]).includes(v);
}

/**
 * Used by every action that redirects to a locale-prefixed path: the posted
 * `locale` value reaches `redirect()` unchanged, so a `locale` of `/evil.com`
 * would make that `//evil.com/admin` — a protocol-relative URL, and an open
 * redirect. Anything unrecognised falls back to the default language.
 */
export function safeLocale(formData: FormData): Locale {
  const raw = String(formData.get("locale") ?? "");
  return isLocale(raw) ? raw : defaultLocale;
}

export function dir(locale: Locale): "ltr" | "rtl" {
  return locale === "fa" ? "rtl" : "ltr";
}

/**
 * The same page in the other language.
 *
 * Every route is `/[locale]/…`, so switching language is swapping one segment.
 * The header used to link at `/fa` outright, which threw away whatever the
 * reader was looking at and dropped them back on the catalog — worst on the
 * pages where the switch is most useful, like a filtered family listing or an
 * invoice.
 *
 * A path with no recognised locale segment has nowhere better to go than that
 * language's home.
 */
export function swapLocale(pathname: string, to: Locale): string {
  const segments = pathname.split("/");
  if (segments.length > 1 && isLocale(segments[1])) {
    segments[1] = to;
    return segments.join("/");
  }
  return `/${to}`;
}

// Imported tables sometimes repeat English in both columns. Preserve any
// distinct translation entered by sales, including model codes and units.
// Search applies the same rule in SQL (`shownNameFa` in db/queries.ts), so a
// buyer can find a family by the name its page shows.
export const persianNames: ReadonlyMap<string, string> = new Map([
  ["industrial pumps", "پمپ‌های صنعتی"],
  ["air pressure regulator", "رگولاتور فشار هوا"],
  ["air pressure regulators", "رگولاتورهای فشار هوا"],
  ["hydraulic pressure regulator", "رگولاتور فشار هیدرولیک"],
  ["air driven hydraulic pump", "پمپ هیدرولیک پنوماتیکی"],
  ["manual hydraulic hand pump", "پمپ هیدرولیک دستی"],
  ["gas filter", "فیلتر گاز"],
  ["strainer", "صافی صنعتی"],
]);
const persianLabels: ReadonlyMap<string, string> = new Map([
  ["product name", "نام کالا"], ["type", "نوع"], ["model number", "شماره مدل"],
  ["manufacturer", "سازنده"], ["body material", "جنس بدنه"], ["material", "جنس"],
  ["max working pressure", "حداکثر فشار کاری"], ["pressure unit", "واحد فشار"],
  ["filtration rating", "دقت فیلتراسیون"], ["port size", "اندازه اتصال"],
  ["max out pressure", "حداکثر فشار خروجی"], ["drive pressure", "فشار محرک"],
  ["actual ratio", "نسبت واقعی"], ["displacement per cycle", "حجم جابه‌جایی در هر چرخه"],
  ["displacement unit", "واحد حجم جابه‌جایی"], ["max flow", "حداکثر دبی"],
  ["flow unit", "واحد دبی"], ["valve size", "اندازه شیر"], ["end connection", "نوع اتصال"],
  ["design standard", "استاندارد طراحی"], ["country of origin", "کشور سازنده"],
  ["class", "کلاس"], ["size", "اندازه"], ["pipe size", "اندازه لوله"],
]);

/** Picks the locale-appropriate field off a row carrying `<field>En` / `<field>Fa`. */
export function pick<T extends Record<string, unknown>>(
  row: T,
  base: string,
  locale: Locale,
): string {
  const key = locale === "fa" ? `${base}Fa` : `${base}En`;
  const val = row[key];
  const fallback = row[`${base}En`];
  const english = typeof fallback === "string" ? fallback : "";
  const value = typeof val === "string" && val.trim() ? val : english;
  if (locale !== "fa" || value.trim() !== english.trim()) return value;
  const terms = base === "label" ? persianLabels : base === "name" ? persianNames : undefined;
  return terms?.get(english.trim().toLowerCase()) ?? value;
}

/** A family's name on a line that carries it as `familyEn` / `familyFa`: cart, search, lists, orders. */
export function familyLabel(line: { familyEn: string; familyFa: string }, locale: Locale): string {
  return pick({ nameEn: line.familyEn, nameFa: line.familyFa }, "name", locale);
}
