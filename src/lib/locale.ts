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

/**
 * Picks the locale's field off a row carrying `<field>En` / `<field>Fa`.
 *
 * The permanent rule for everything sales enters: Persian text is shown exactly
 * as typed, an empty Persian field shows the current English, and nothing is
 * ever translated from a word list. Persian identical to the English is a
 * choice, not a gap. Words that only help a search live in `searchAliases.ts`.
 */
export function pick<T extends Record<string, unknown>>(
  row: T,
  base: string,
  locale: Locale,
): string {
  const english = row[`${base}En`];
  const value = locale === "fa" ? row[`${base}Fa`] : english;
  if (typeof value === "string" && value.trim()) return value;
  return typeof english === "string" ? english : "";
}

/** A family's name on a line that carries it as `familyEn` / `familyFa`: cart, search, lists, orders. */
export function familyLabel(line: { familyEn: string; familyFa: string }, locale: Locale): string {
  return pick({ nameEn: line.familyEn, nameFa: line.familyFa }, "name", locale);
}
