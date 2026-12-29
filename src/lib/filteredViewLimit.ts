import "server-only";

import { cache } from "react";
import { headers as nextHeaders } from "next/headers";
import { parseFamilyWindow, FAMILY_INITIAL_ROWS } from "./familyWindow";
import { parseFilters, type RawSearchParams } from "./filters";
import {
  RATE_LIMITS,
  clientAddress,
  consumeRateLimit,
  rateLimitAddressKey,
  type RateLimitResult,
} from "./rateLimit";

/**
 * How many filtered family pages one address may open.
 *
 * Every family page is built from the database, and the filter combinations
 * never run out, so a crawler that ignores robots.txt spends the free plan's
 * monthly transfer in days: two addresses opened about 61,000 on 25-26
 * December 2026. Every wave that size came from one to three addresses that
 * had already passed the firewall's browser check, so the count is per address.
 * A crawler spread thinly over many addresses is not stopped here.
 *
 * Only views that differ from the bare page count. The bare page, `?pn=` links
 * from search and the cart, and parameters the page ignores never do, so a
 * visitor over the limit can still see every product and order it.
 */
export function isCountedFamilyView(sp: RawSearchParams): boolean {
  const window = parseFamilyWindow(sp);
  return (
    window.showAll || window.rows > FAMILY_INITIAL_ROWS || Object.keys(parseFilters(sp)).length > 0
  );
}

/**
 * Visitors this server instance has already refused, so a crawler that keeps
 * asking costs no database write per request. Only refusals are kept: the
 * counting stays in the shared table, where every instance sees it. When it is
 * full, a visitor is simply not remembered and the counter answers instead.
 */
export function createRefusalMemory(maxKeys = 5_000) {
  const until = new Map<string, number>();
  return {
    secondsLeft(key: string, nowMs = Date.now()): number {
      const end = until.get(key);
      if (end === undefined) return 0;
      if (end > nowMs) return Math.ceil((end - nowMs) / 1000);
      until.delete(key);
      return 0;
    },
    remember(key: string, seconds: number, nowMs = Date.now()): void {
      if (until.size >= maxKeys) {
        for (const [k, end] of until) if (end <= nowMs) until.delete(k);
        if (until.size >= maxKeys) return;
      }
      until.set(key, nowMs + seconds * 1000);
    },
  };
}

export function createFilteredViewLimit() {
  const refused = createRefusalMemory();
  return async function check(headers: Pick<Headers, "get">): Promise<RateLimitResult> {
    const key = rateLimitAddressKey(clientAddress(headers));
    const waiting = refused.secondsLeft(key);
    if (waiting > 0) return { allowed: false, retryAfter: waiting };

    const [hour, day] = await Promise.all([
      consumeRateLimit("family:filtered-hour", RATE_LIMITS.filteredViewHourly, { headers }),
      consumeRateLimit("family:filtered-day", RATE_LIMITS.filteredViewDaily, { headers }),
    ]);
    const denied = [hour, day].filter((result) => !result.allowed);
    if (denied.length === 0) return { allowed: true, retryAfter: 0 };
    const retryAfter = Math.max(...denied.map((result) => result.retryAfter));
    refused.remember(key, retryAfter);
    return { allowed: false, retryAfter };
  };
}

const checkFilteredView = createFilteredViewLimit();

/** Once per request: the page's title and its body both ask, and one visit is one view. */
export const filteredViewAllowance = cache(
  async (): Promise<RateLimitResult> => checkFilteredView(await nextHeaders()),
);
