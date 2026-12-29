import "server-only";

import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { headers as nextHeaders } from "next/headers";
import { sql } from "@/db";
import { AUTH_SECRET } from "./authSecret";

export type RateLimitPolicy = Readonly<{
  limit: number;
  windowSeconds: number;
}>;

/** Deliberately named policies make call sites reviewable at a glance. */
export const RATE_LIMITS = {
  adminLogin: { limit: 8, windowSeconds: 15 * 60 },
  // Failed admin sign-ins from every address together (lib/signInGuard.ts).
  // The admin password is shared and has no account to key on, so a guesser
  // spread over many addresses meets only this ceiling. Failures only, and
  // only attempts the per-address limit let through: counting every attempt
  // let one address lock every admin out by sending junk (fix review,
  // 2026-09-30). A browser that has signed in as admin before is let through.
  adminLoginFailures: { limit: 60, windowSeconds: 15 * 60 },
  accountSignIn: { limit: 10, windowSeconds: 15 * 60 },
  // Failed sign-ins against one account (customer or rep), from any address.
  // Counted on failure only, and a device that has signed in to the account
  // before is let through (lib/signInGuard.ts), so strangers cannot lock the
  // owner out by failing on purpose.
  signInFailures: { limit: 10, windowSeconds: 15 * 60 },
  accountSignUp: { limit: 5, windowSeconds: 60 * 60 },
  // Emailed sign-in codes. Sending is the scarce one: each is an email to an
  // address the requester may not own, so it is capped per address and per
  // account. Checking is capped per address; the per-code attempt limit
  // (lib/loginCode.ts) is what bounds guessing against one account.
  loginCodeSend: { limit: 5, windowSeconds: 15 * 60 },
  loginCodeCheck: { limit: 20, windowSeconds: 15 * 60 },
  accountWrite: { limit: 30, windowSeconds: 10 * 60 },
  cartWrite: { limit: 120, windowSeconds: 60 },
  quickOrder: { limit: 12, windowSeconds: 60 },
  quoteSubmit: { limit: 5, windowSeconds: 10 * 60 },
  // Guest checkouts naming one email, from any address (review R-5). A guest
  // types the address, and each order emails it a pish-factor, emails every
  // staff address and lands on that address's account — so without a count
  // per email, a stranger spread over many addresses could flood one inbox
  // and spend the day's sending allowance. Signed-in checkout is not counted:
  // the owner of a flooded address can still order by signing in.
  guestOrdersPerEmail: { limit: 6, windowSeconds: 60 * 60 },
  suggest: { limit: 180, windowSeconds: 60 },
  // Full search runs a relevance pass over every family plus three passes
  // over the products; "all products" renders up to 1,000 uncached rows.
  // Both were free to request in a loop (review M-4).
  search: { limit: 60, windowSeconds: 60 },
  catalogViewAll: { limit: 20, windowSeconds: 10 * 60 },
  // Filtered family pages per address (lib/filteredViewLimit.ts). The day is
  // what protects the database allowance: at roughly 27 KB a page, 300 is about
  // 8 MB of the 150 MB a day the free plan leaves. The hour ends a burst early.
  filteredViewHourly: { limit: 100, windowSeconds: 60 * 60 },
  filteredViewDaily: { limit: 300, windowSeconds: 24 * 60 * 60 },
  guestTracking: { limit: 30, windowSeconds: 10 * 60 },
  importPrepare: { limit: 10, windowSeconds: 60 * 60 },
  importProcess: { limit: 30, windowSeconds: 60 * 60 },
  repSignIn: { limit: 10, windowSeconds: 15 * 60 },
  repWrite: { limit: 60, windowSeconds: 10 * 60 },
  repOrderSubmit: { limit: 30, windowSeconds: 10 * 60 },
  // A rep's search beyond their own list shows unassigned customers' names
  // and phones, twenty at a time. 60 a minute with no ceiling let a departing rep
  // copy the whole unassigned book in minutes (review R-19); a working day of
  // real lookups fits well inside both of these.
  repCustomerSearch: { limit: 20, windowSeconds: 60 },
  repCustomerSearchDaily: { limit: 300, windowSeconds: 24 * 60 * 60 },
  // Per pay link and per address: the link alone authorises an upload, so it
  // is what bounds how much anyone holding one can store.
  proofUpload: { limit: 20, windowSeconds: 60 * 60 },
  // Per address, across every pay link, per day (review R-6). The hourly
  // limit above still let one visitor with guest orders of their own store
  // about 80 MB an hour — the free plan's whole 1 GB of file storage in half a
  // day, after which real receipts fail. 30 files is at most 120 MB a day,
  // and far more than a customer paying a few orders sends.
  proofUploadDaily: { limit: 30, windowSeconds: 24 * 60 * 60 },
} as const satisfies Record<string, RateLimitPolicy>;

type HeaderSource = Pick<Headers, "get">;

/**
 * The one request header the client address is read from — never a list.
 *
 * Reading the first of several forwarding headers let a client choose its own
 * address on any server where the platform does not overwrite them: Next only
 * fills `x-forwarded-for` when it is absent and nothing strips
 * `x-vercel-forwarded-for`, so on the self-hosted server a random header per
 * request voided every limit, the admin sign-in included (review H-5).
 *
 *   - `TRUSTED_PROXY_HEADER`, when set: the header the deployment's own reverse
 *     proxy *overwrites* (the compose stack's nginx sets `x-real-ip`).
 *   - on Vercel: `x-vercel-forwarded-for`, which the platform sets.
 *   - in development: `x-forwarded-for`, which Next fills for local requests.
 *   - a production server with neither is refused (`clientAddress` throws),
 *     because there is no header it could trust.
 */
export function trustedAddressHeader(env: NodeJS.ProcessEnv = process.env): string | null {
  const configured = env.TRUSTED_PROXY_HEADER?.trim().toLowerCase();
  if (configured) {
    if (!/^[a-z0-9-]{1,64}$/.test(configured)) throw new Error("TRUSTED_PROXY_HEADER is not a header name");
    return configured;
  }
  if (env.VERCEL) return "x-vercel-forwarded-for";
  if (env.NODE_ENV !== "production") return "x-forwarded-for";
  return null;
}

export function clientAddress(source: HeaderSource, header = trustedAddressHeader()): string {
  if (header === null) {
    throw new Error(
      "Set TRUSTED_PROXY_HEADER to the header your reverse proxy overwrites with the client address (e.g. x-real-ip)",
    );
  }
  const candidate = source.get(header)?.split(",", 1)[0]?.trim();
  return candidate && isIP(candidate) ? candidate : "unknown";
}

/**
 * What a per-address limit counts by. An IPv4 address is itself. An IPv6
 * address is its /64: one home or mobile connection is handed a whole /64, so
 * counting each address apart gave a single client 2^64 fresh counters and
 * every per-address limit — sign-in, sign-up, checkout, uploads — could be
 * walked around by changing address per request (review R-4). An IPv4-mapped
 * address (`::ffff:192.0.2.1`) counts as that IPv4 address, so a client is one
 * visitor whichever way the proxy writes it.
 */
export function rateLimitAddressKey(address: string): string {
  if (isIP(address) !== 6) return address;
  let [bare] = address.toLowerCase().split("%", 1);
  // A dotted IPv4 tail is two groups; write it as such so every address
  // expands to eight.
  const dotted = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(bare);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(2).map(Number);
    bare = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = bare.split("::", 2);
  const left = head === "" ? [] : head.split(":");
  const right = tail === undefined || tail === "" ? [] : tail.split(":");
  const zeros = tail === undefined ? 0 : 8 - left.length - right.length;
  if (zeros < 0) return address;
  const groups = [...left, ...Array<string>(zeros).fill("0"), ...right].map((group) => parseInt(group, 16));
  if (groups.length !== 8 || groups.some((group) => !Number.isInteger(group))) return address;
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return `${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`;
  }
  return `${groups.slice(0, 4).map((group) => group.toString(16)).join(":")}::/64`;
}

export function rateLimitIdentityHash(kind: "ip" | "account", value: string): string {
  return createHmac("sha256", AUTH_SECRET)
    .update(`isupply-rate-limit-v1\0${kind}\0${value}`)
    .digest("hex");
}

type CounterRow = { count: number; retryAfter: number };

async function consumeCounter(
  scope: string,
  identityHash: string,
  policy: RateLimitPolicy,
): Promise<CounterRow> {
  if (!/^[a-z0-9:_-]{1,80}$/.test(scope)) throw new Error("Invalid rate-limit scope");
  if (!Number.isSafeInteger(policy.limit) || policy.limit < 1) {
    throw new Error("Invalid rate-limit count");
  }
  if (!Number.isSafeInteger(policy.windowSeconds) || policy.windowSeconds < 1) {
    throw new Error("Invalid rate-limit window");
  }

  const [row] = await sql<CounterRow[]>`
    INSERT INTO request_rate_limits
      (scope, identity_hash, window_started_at, request_count, expires_at)
    VALUES
      (${scope}, ${identityHash}, now(), 1, now() + interval '30 days')
    ON CONFLICT (scope, identity_hash) DO UPDATE
    SET request_count = CASE
          WHEN request_rate_limits.window_started_at
                 <= now() - make_interval(secs => ${policy.windowSeconds})
            THEN 1
          ELSE request_rate_limits.request_count + 1
        END,
        window_started_at = CASE
          WHEN request_rate_limits.window_started_at
                 <= now() - make_interval(secs => ${policy.windowSeconds})
            THEN now()
          ELSE request_rate_limits.window_started_at
        END,
        expires_at = now() + interval '30 days'
    RETURNING request_count::int AS count,
      greatest(
        1,
        least(
          -- A window's remaining time cannot exceed the window itself, and
          -- without this clamp it can read as more. now() is the transaction's
          -- start time, so two callers racing for one counter each subtract a
          -- different instant: the one whose transaction began earlier reads a
          -- window_started_at written fractionally after it, which is enough
          -- for the ceil below to answer 61 on a 60-second window. Promising a
          -- wait longer than the window is wrong on its own terms, and it is
          -- what made the rate-limit integration test fail at random.
          ${policy.windowSeconds}::int,
          ceil(extract(epoch FROM (
            window_started_at + make_interval(secs => ${policy.windowSeconds}) - now()
          )))::int
        )
      ) AS "retryAfter"
  `;

  // Roughly one percent of caller identities perform indexed expiry cleanup.
  // The HMAC makes this selection unpredictable to callers, and awaiting it is
  // intentional: serverless runtimes may stop as soon as the response leaves.
  if (Number.parseInt(identityHash.slice(0, 2), 16) < 3) {
    await sql`DELETE FROM request_rate_limits WHERE expires_at < now()`;
  }

  return row;
}

export type RateLimitResult = { allowed: boolean; retryAfter: number };

/** Count one event against an account alone, whatever the caller's address. */
export async function consumeAccountCounter(
  scope: string,
  policy: RateLimitPolicy,
  accountKey: string,
): Promise<number> {
  const row = await consumeCounter(scope, rateLimitIdentityHash("account", accountKey), policy);
  return row.count;
}

/**
 * May this rep run one more search beyond their own list? Both limits are
 * counted per rep, not per address: reps in one office share an address, and
 * the daily ceiling is one person's allowance.
 */
export async function repCustomerSearchAllowed(repId: string): Promise<boolean> {
  const [minute, day] = await Promise.all([
    consumeAccountCounter("rep:customer-search", RATE_LIMITS.repCustomerSearch, repId),
    consumeAccountCounter("rep:customer-search-day", RATE_LIMITS.repCustomerSearchDaily, repId),
  ]);
  return minute <= RATE_LIMITS.repCustomerSearch.limit && day <= RATE_LIMITS.repCustomerSearchDaily.limit;
}

/** How many events an account has in its current window, without adding one. */
export async function peekAccountCounter(
  scope: string,
  policy: RateLimitPolicy,
  accountKey: string,
): Promise<number> {
  const [row] = await sql<{ count: number }[]>`
    SELECT request_count::int AS count FROM request_rate_limits
    WHERE scope = ${scope}
      AND identity_hash = ${rateLimitIdentityHash("account", accountKey)}
      AND window_started_at > now() - make_interval(secs => ${policy.windowSeconds})
  `;
  return row?.count ?? 0;
}

/**
 * Consume the IP counter and, when known, a second account counter. Both are
 * checked so signing in does not let a caller exchange IP abuse for account
 * abuse or vice versa.
 */
export async function consumeRateLimit(
  scope: string,
  policy: RateLimitPolicy,
  options: { headers?: HeaderSource; accountId?: string | null } = {},
): Promise<RateLimitResult> {
  const source = options.headers ?? (await nextHeaders());
  const identities = [rateLimitIdentityHash("ip", rateLimitAddressKey(clientAddress(source)))];
  if (options.accountId) {
    identities.push(rateLimitIdentityHash("account", options.accountId));
  }

  const rows = await Promise.all(
    identities.map((identityHash) => consumeCounter(scope, identityHash, policy)),
  );
  const denied = rows.filter((row) => row.count > policy.limit);
  return {
    allowed: denied.length === 0,
    retryAfter: Math.max(1, ...(denied.length > 0 ? denied : rows).map((row) => row.retryAfter)),
  };
}
