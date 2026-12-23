/** True when the value should render in a forced-LTR cell (dimensions, codes). */
export function isTechnicalValue(v: string | number | null): boolean {
  if (typeof v === "number") return true;
  if (typeof v !== "string") return false;
  // Anything containing Latin digits or an inch mark is a measurement or code.
  return /[0-9]/.test(v) && !/[؀-ۿ]/.test(v);
}
