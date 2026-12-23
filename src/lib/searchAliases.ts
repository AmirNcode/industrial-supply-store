/**
 * Persian words a buyer may type for a family or category whose Persian name
 * was left in English. For searching only: they are never shown, saved or
 * copied into an order (see `pick` in locale.ts for what a page shows).
 *
 * A Persian name sales typed replaces the alias, so it is searched as typed.
 */
export const persianNameAliases: ReadonlyMap<string, string> = new Map([
  ["industrial pumps", "پمپ‌های صنعتی"],
  ["air pressure regulator", "رگولاتور فشار هوا"],
  ["air pressure regulators", "رگولاتورهای فشار هوا"],
  ["hydraulic pressure regulator", "رگولاتور فشار هیدرولیک"],
  ["air driven hydraulic pump", "پمپ هیدرولیک پنوماتیکی"],
  ["manual hydraulic hand pump", "پمپ هیدرولیک دستی"],
  ["gas filter", "فیلتر گاز"],
  ["strainer", "صافی صنعتی"],
]);
