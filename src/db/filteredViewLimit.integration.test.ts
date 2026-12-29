import { after, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "./index";
import { createFilteredViewLimit } from "@/lib/filteredViewLimit";
import { rateLimitIdentityHash } from "@/lib/rateLimit";

function assertLocalDatabase(): void {
  const { hostname } = new URL(process.env.DATABASE_URL ?? "postgres://missing.invalid/none");
  if (hostname !== "localhost" && hostname !== "127.0.0.1") {
    throw new Error(`Refusing to run the filtered-view limit test against non-local host: ${hostname}`);
  }
}

const crawler = "198.51.100.71";
const buyer = "198.51.100.72";
const from = (address: string) => new Headers({ "x-forwarded-for": address });
const hashes = [crawler, buyer].map((address) => rateLimitIdentityHash("ip", address));
const clear = () => sql`DELETE FROM request_rate_limits WHERE identity_hash = ANY(${hashes})`;

const counts = async (address: string) =>
  Object.fromEntries(
    (
      await sql<{ scope: string; count: number }[]>`
        SELECT scope, request_count::int AS count FROM request_rate_limits
        WHERE identity_hash = ${rateLimitIdentityHash("ip", address)}`
    ).map((row) => [row.scope, row.count]),
  );

/** Opens `views` filtered pages and returns how many were allowed. */
async function open(limit: ReturnType<typeof createFilteredViewLimit>, address: string, views: number) {
  const results = await Promise.all(Array.from({ length: views }, () => limit(from(address))));
  return results.filter((result) => result.allowed).length;
}

after(async () => {
  await sql.end({ timeout: 5 });
});

test("one connection opens 100 filtered views an hour and 300 a day; another is unaffected", async () => {
  assertLocalDatabase();
  await clear();
  try {
    // A new limiter per step is a new server instance: only the database is shared.
    assert.equal(await open(createFilteredViewLimit(), crawler, 100), 100);
    const refused = await createFilteredViewLimit()(from(crawler));
    assert.equal(refused.allowed, false);
    assert.ok(refused.retryAfter >= 1 && refused.retryAfter <= 3_600, `hourly wait: ${refused.retryAfter}`);
    assert.equal(await open(createFilteredViewLimit(), buyer, 1), 1);

    // Two more hours of the same leave the day's allowance spent.
    const nextHour = () => sql`
      UPDATE request_rate_limits SET window_started_at = now() - interval '61 minutes'
      WHERE scope = 'family:filtered-hour' AND identity_hash = ${hashes[0]}`;
    await nextHour();
    assert.equal(await open(createFilteredViewLimit(), crawler, 100), 100);
    await nextHour();
    // 99, not 100: the refused view above was counted too.
    assert.equal(await open(createFilteredViewLimit(), crawler, 100), 99);
    await nextHour();
    const spent = await createFilteredViewLimit()(from(crawler));
    assert.equal(spent.allowed, false);
    assert.ok(spent.retryAfter > 3_600 && spent.retryAfter <= 86_400, `daily wait: ${spent.retryAfter}`);
  } finally {
    await clear();
  }
});

test("once refused, a repeat visit costs the database nothing", async () => {
  assertLocalDatabase();
  await clear();
  try {
    const limit = createFilteredViewLimit();
    await open(limit, crawler, 100);
    assert.equal((await limit(from(crawler))).allowed, false);
    const before = await counts(crawler);
    assert.equal(await open(limit, crawler, 50), 0);
    assert.deepEqual(await counts(crawler), before);
  } finally {
    await clear();
  }
});
