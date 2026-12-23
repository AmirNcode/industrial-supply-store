/**
 * Local demo data for the sales-rep feature: two reps, fifteen customers of
 * every origin, sixty orders across the last fourteen Persian months in every
 * status, notes, follow-ups, payouts and targets — so the dashboards have
 * something to show without walking sixty orders through the admin by hand.
 * Two more accounts show the commission-split screens: one shared 75/25
 * between the two reps with a delivered order, and one with no rep at all
 * ("Demo Walk-in Trading") for a rep to find by search.
 *
 * Every account and order is written both ways: `customer_reps` /
 * `order_rep_shares` (what the code reads) and the legacy `rep_id` columns
 * (kept equal to the lead, as every real writer does). Writing only the legacy
 * columns leaves the demo reps seeing nothing.
 *
 * Local databases only. Re-running replaces this script's own rows (customers
 * with demo.*@example.invalid emails, their orders, the demo reps' payouts and
 * targets) and touches nothing else. The reps named demo.* are reset in place,
 * not deleted: a customer created through the UI for one of them keeps its rep,
 * and the RESTRICT foreign keys would otherwise stop the re-run (review L-21). Stock counts for every product those orders used are
 * then re-derived from the order ledger — the same repair db:reconcile:apply
 * makes — so the integrity checks stay green.
 *
 * Demo sign-in, local database only:
 *   reps       demo.sara · demo.reza    password Demo-Rep-1405!
 *   customers  the IDs printed at the end  password Demo-Customer-1405!
 */
import "dotenv/config";
import { isLocalTarget, sql, targetHost } from "../src/db/script-client";
import { reconcileInventoryForProducts } from "../src/db/dataIntegrity";
import { hashPassword } from "../src/lib/password";
import { normalizeRepPassword } from "../src/lib/repPassword";
import { codeFromPhone } from "../src/lib/customerCode";
import { randomReferralCode } from "../src/lib/repAccount";
import { persianYearMonth } from "../src/lib/persianCalendar";

if (!isLocalTarget()) {
  console.error(`✗ Refusing to seed demo sales reps into non-local host "${targetHost()}".`);
  process.exit(1);
}

const REP_PASSWORD = "Demo-Rep-1405!";
const CUSTOMER_PASSWORD = "Demo-Customer-1405!";
const DAY = 24 * 60 * 60 * 1000;
const COMPANIES = [
  "Pars Hydraulic", "Kaveh Valves", "Tabriz Pumps", "Sepahan Steel", "Arya Seals",
  "Alborz Pipe", "Khazar Marine", "Zagros Mining", "Shiraz Petro", "Mashhad Gears",
  "Yazd Textiles", "Qom Fittings", "Ahvaz Drilling", "Rasht Foods", "Kerman Copper",
];
const OPEN_STATUSES = ["received", "invoiced", "preparing", "shipped", "cancelled"] as const;

// Deterministic, so every run produces the same shape of data.
let state = 1405;
function random(): number {
  state = (state * 16807) % 2147483647;
  return (state - 1) / 2147483646;
}
function pick<T>(items: readonly T[]): T {
  return items[Math.floor(random() * items.length)];
}

const [repHash, customerHash] = await Promise.all([
  hashPassword(normalizeRepPassword(REP_PASSWORD)),
  hashPassword(CUSTOMER_PASSWORD),
]);

const printed = await sql.begin(async (tx) => {
  // Orders of the demo customers only: an order a UI-created customer placed
  // through a demo rep is not this script's to delete.
  const demoOrders = tx`
    SELECT o.id FROM orders o
    WHERE o.user_id IN (SELECT id FROM users WHERE email LIKE 'demo.%@example.invalid')`;
  const touched = await tx<{ productId: number }[]>`
    SELECT DISTINCT product_id AS "productId" FROM order_items
    WHERE product_id IS NOT NULL AND order_id IN (${demoOrders})`;
  await tx`DELETE FROM orders WHERE id IN (${demoOrders})`;
  await tx`DELETE FROM users WHERE email LIKE 'demo.%@example.invalid'`;
  await tx`DELETE FROM rep_payouts WHERE rep_id IN (SELECT id FROM sales_reps WHERE username LIKE 'demo.%')`;
  await tx`DELETE FROM rep_targets WHERE rep_id IN (SELECT id FROM sales_reps WHERE username LIKE 'demo.%')`;

  const reps: { id: string; username: string; rateBp: number }[] = [];
  for (const [username, name, rateBp, phone] of [
    ["demo.sara", "Sara Ahmadi", 250, "0912 410 2233"],
    ["demo.reza", "Reza Karimi", 400, "0935 118 4455"],
  ] as const) {
    const [rep] = await tx<{ id: string }[]>`
      INSERT INTO sales_reps (username, password_hash, name, phone, commission_rate_bp,
                              referral_code, must_change_password)
      VALUES (${username}, ${repHash}, ${name}, ${phone}, ${rateBp}, ${randomReferralCode()}, false)
      ON CONFLICT (username) DO UPDATE SET
        password_hash = EXCLUDED.password_hash, name = EXCLUDED.name, phone = EXCLUDED.phone,
        commission_rate_bp = EXCLUDED.commission_rate_bp, active = true,
        must_change_password = false, session_version = sales_reps.session_version + 1
      RETURNING id`;
    reps.push({ id: rep.id, username, rateBp });
  }

  const customers: { id: string; code: string; company: string; rep: (typeof reps)[number]; earns: boolean }[] = [];
  // The two accounts made for the split and search screens; kept out of `customers` so the sixty orders above never land on them.
  const extras: { code: string; company: string; note: string }[] = [];
  for (let i = 0; i < COMPANIES.length; i++) {
    const rep = reps[i % reps.length];
    const origin = i < 8 ? "rep" : i < 12 ? "referral" : "self";
    // Self sign-ups start without commission; the last one has had it switched on.
    const earns = origin !== "self" || i === COMPANIES.length - 1;
    const phone = `0912${String(4_100_000 + i * 7919)}`;
    const followUp = i % 4 === 0 ? -1 : i % 4 === 1 ? 3 : null;
    const [customer] = await tx<{ id: string; code: string }[]>`
      INSERT INTO users (email, password_hash, company, contact_name, phone, locale, customer_code,
                         rep_id, origin, origin_rep_id, rep_earns_commission, next_follow_up_on)
      VALUES (${`demo.c${i}@example.invalid`}, ${customerHash}, ${COMPANIES[i]}, ${`Buyer ${i + 1}`},
              ${phone}, 'fa', ${codeFromPhone(phone)!}, ${rep.id}, ${origin},
              ${origin === "self" ? null : rep.id}, ${earns},
              ${followUp === null ? null : new Date(Date.now() + followUp * DAY).toISOString().slice(0, 10)})
      RETURNING id, customer_code AS code`;
    await tx`INSERT INTO customer_reps (user_id, rep_id, share_bp) VALUES (${customer.id}, ${rep.id}, NULL)`;
    // A rep customer who earns nothing is a 0% account rate, as the migration backfills it.
    if (!earns) await tx`UPDATE users SET commission_rate_bp = 0 WHERE id = ${customer.id}`;
    customers.push({ id: customer.id, code: customer.code, company: COMPANIES[i], rep, earns });
    if (i < 5) {
      await tx`
        INSERT INTO customer_notes (user_id, author_rep_id, body)
        VALUES (${customer.id}, ${rep.id}, 'Called — interested in O-rings and gate valves.'),
               (${customer.id}, ${rep.id}, 'Sent the catalog link; follow up next week.')`;
    }
  }

  const products = await tx<{ id: number; partNumber: string; priceCents: number; familyName: string }[]>`
    SELECT p.id, p.part_number AS "partNumber", p.price_cents AS "priceCents", COALESCE(NULLIF(btrim(f.name_fa), ''), f.name_en) AS "familyName"
    FROM products p JOIN product_families f ON f.id = p.family_id
    WHERE p.price_cents > 0 ORDER BY p.id LIMIT 40`;
  if (products.length === 0) throw new Error("No priced products — run npm run db:seed first.");

  const now = Date.now();
  for (let n = 0; n < 60; n++) {
    const customer = pick(customers);
    const created = new Date(now - (10 + Math.floor(random() * 410)) * DAY);
    // ISO text, not Date: the script client passes values through untouched
    // (drizzle replaces postgres-js's date serializers), and a Date is refused.
    const at = (days: number) => new Date(created.getTime() + days * DAY).toISOString();
    const status = n < 44 ? "delivered" : pick(OPEN_STATUSES);
    const invoiced = !["received", "cancelled"].includes(status);
    const paid = ["preparing", "shipped", "delivered"].includes(status);
    const shipped = ["shipped", "delivered"].includes(status);
    const lines = Array.from({ length: 1 + Math.floor(random() * 3) }, () => ({
      product: pick(products),
      qty: 1 + Math.floor(random() * 20),
    }));
    const total = lines.reduce((sum, line) => sum + line.product.priceCents * line.qty, 0);
    const [order] = await tx<{ id: number }[]>`
      INSERT INTO orders (ref, company, contact_name, email, phone, locale, currency, total_cents,
                          requested_total_cents, status, user_id, rep_id, commission_rate_bp,
                          placed_by_rep, invoice_number, fx_rate_to_rial,
                          created_at, invoiced_at, paid_at, shipped_at, delivered_at)
      VALUES (${`ORD-DEMO${String(n).padStart(3, "0")}`}, ${customer.company}, 'Buyer',
              ${`demo.c-order@example.invalid`}, '', 'fa', 'IRR', ${total}, ${total}, ${status},
              ${customer.id}, ${customer.rep.id}, ${customer.earns ? customer.rep.rateBp : 0},
              ${n % 3 === 0},
              ${invoiced ? tx`(SELECT 'INV-' || to_char(${at(1)}::timestamptz, 'YYYY') || '-' || lpad(s.n::text, greatest(4, length(s.n::text)), '0') FROM (SELECT nextval('invoice_seq') AS n) s)` : null},
              ${invoiced ? 1_000_000 + Math.floor(random() * 100_000) : null},
              ${created.toISOString()}::timestamptz, ${invoiced ? at(1) : null}::timestamptz,
              ${paid ? at(3) : null}::timestamptz, ${shipped ? at(5) : null}::timestamptz,
              ${status === "delivered" ? at(9) : null}::timestamptz)
      RETURNING id`;
    await tx`INSERT INTO order_rep_shares (order_id, rep_id, share_bp) VALUES (${order.id}, ${customer.rep.id}, 10000)`;
    for (const line of lines) {
      await tx`
        INSERT INTO order_items (order_id, product_id, part_number, family_name, qty,
                                 unit_price_cents, requested_unit_price_cents)
        VALUES (${order.id}, ${line.product.id}, ${line.product.partNumber}, ${line.product.familyName},
                ${line.qty}, ${line.product.priceCents}, ${line.product.priceCents})`;
    }
  }

  // One account shared 75/25, with a delivered order the split was copied onto;
  // sara is added first and holds the bigger share, so she is the lead (and
  // users.rep_id). The rate is the lead's, as the account has no override.
  const [sara, reza] = reps;
  const sharedPhone = "09124109001";
  const [shared] = await tx<{ id: string; code: string }[]>`
    INSERT INTO users (email, password_hash, company, contact_name, phone, locale, customer_code,
                       rep_id, origin, origin_rep_id, rep_earns_commission)
    VALUES ('demo.shared@example.invalid', ${customerHash}, 'Demo Shared Account', 'Buyer Shared',
            ${sharedPhone}, 'fa', ${codeFromPhone(sharedPhone)!}, ${sara.id}, 'rep', ${sara.id}, true)
    RETURNING id, customer_code AS code`;
  await tx`
    INSERT INTO customer_reps (user_id, rep_id, share_bp, added_at)
    VALUES (${shared.id}, ${sara.id}, 7500, now() - interval '2 seconds'),
           (${shared.id}, ${reza.id}, 2500, now() - interval '1 second')`;
  const [sharedProduct] = await tx<{ id: number; partNumber: string; priceCents: number; familyName: string }[]>`
    SELECT p.id, p.part_number AS "partNumber", p.price_cents AS "priceCents", COALESCE(NULLIF(btrim(f.name_fa), ''), f.name_en) AS "familyName"
    FROM products p JOIN product_families f ON f.id = p.family_id
    WHERE p.price_cents > 0 ORDER BY p.id LIMIT 1`;
  const sharedQty = 40;
  const sharedTotal = sharedProduct.priceCents * sharedQty;
  const sharedAt = (days: number) => new Date(now - (30 - days) * DAY).toISOString();
  const [sharedOrder] = await tx<{ id: number }[]>`
    INSERT INTO orders (ref, company, contact_name, email, phone, locale, currency, total_cents,
                        requested_total_cents, status, user_id, rep_id, commission_rate_bp,
                        placed_by_rep, placed_by_rep_id, invoice_number, fx_rate_to_rial,
                        created_at, invoiced_at, paid_at, shipped_at, delivered_at)
    VALUES ('ORD-DEMOSHARED', 'Demo Shared Account', 'Buyer Shared', 'demo.c-order@example.invalid', '',
            'fa', 'IRR', ${sharedTotal}, ${sharedTotal}, 'delivered', ${shared.id}, ${sara.id}, ${sara.rateBp},
            true, ${sara.id},
            (SELECT 'INV-' || to_char(${sharedAt(1)}::timestamptz, 'YYYY') || '-' || lpad(s.n::text, greatest(4, length(s.n::text)), '0') FROM (SELECT nextval('invoice_seq') AS n) s),
            1050000, ${sharedAt(0)}::timestamptz, ${sharedAt(1)}::timestamptz, ${sharedAt(3)}::timestamptz,
            ${sharedAt(5)}::timestamptz, ${sharedAt(9)}::timestamptz)
    RETURNING id`;
  await tx`
    INSERT INTO order_rep_shares (order_id, rep_id, share_bp)
    VALUES (${sharedOrder.id}, ${sara.id}, 7500), (${sharedOrder.id}, ${reza.id}, 2500)`;
  await tx`
    INSERT INTO order_items (order_id, product_id, part_number, family_name, qty,
                             unit_price_cents, requested_unit_price_cents)
    VALUES (${sharedOrder.id}, ${sharedProduct.id}, ${sharedProduct.partNumber}, ${sharedProduct.familyName},
            ${sharedQty}, ${sharedProduct.priceCents}, ${sharedProduct.priceCents})`;
  extras.push({ code: shared.code, company: "Demo Shared Account", note: "shared 75/25, demo.sara and demo.reza" });

  // A customer nobody looks after: a rep finds them by searching for the name.
  const walkInPhone = "09124109002";
  const [walkIn] = await tx<{ id: string; code: string }[]>`
    INSERT INTO users (email, password_hash, company, contact_name, phone, locale, customer_code, origin)
    VALUES ('demo.walkin@example.invalid', ${customerHash}, 'Demo Walk-in Trading', 'Buyer Walk-in',
            ${walkInPhone}, 'fa', ${codeFromPhone(walkInPhone)!}, 'self')
    RETURNING id, customer_code AS code`;
  extras.push({ code: walkIn.code, company: "Demo Walk-in Trading", note: "no rep; a rep finds it by searching walk-in" });

  const current = persianYearMonth(new Date(now));
  const yearAgo = persianYearMonth(new Date(now - 365 * DAY));
  // Payouts and targets follow the demo's own scale, so "owed" stays positive
  // and a target bar reads as a plausible share of a month's sales. The money
  // is computed in SQL with the same formula as db/repMoney.ts.
  const money = await tx<{ repId: string; earned: number; sales: number }[]>`
    SELECT s.rep_id AS "repId",
           SUM(ROUND(o.total_cents::numeric * o.fx_rate_to_rial * o.commission_rate_bp * s.share_bp / 10000000000))::float8 AS earned,
           SUM(ROUND(o.total_cents::numeric * o.fx_rate_to_rial * s.share_bp / 1000000))::float8 AS sales
    FROM orders o JOIN order_rep_shares s ON s.order_id = o.id
    WHERE o.status = 'delivered'
      AND s.rep_id IN (SELECT id FROM sales_reps WHERE username LIKE 'demo.%')
    GROUP BY s.rep_id`;
  const byRep = new Map(money.map((row) => [row.repId, row]));
  const roundTo = (value: number, step: number) => Math.max(step, Math.round(value / step) * step);
  for (const rep of reps) {
    const earned = byRep.get(rep.id)?.earned ?? 0;
    await tx`
      INSERT INTO rep_payouts (rep_id, amount_rial, note, created_at)
      VALUES (${rep.id}, ${roundTo(earned * 0.4, 1000)}, 'Demo payout', now() - interval '60 days'),
             (${rep.id}, ${roundTo(earned * 0.3, 1000)}, 'Demo payout', now() - interval '20 days')`;
  }
  const monthlyTarget = (repId: string) =>
    roundTo(((byRep.get(repId)?.sales ?? 0) / 12) * 1.2, 1_000_000);
  await tx`
    INSERT INTO rep_targets (rep_id, persian_year, persian_month, amount_rial)
    VALUES (${reps[0].id}, ${yearAgo.year}, ${yearAgo.month}, ${monthlyTarget(reps[0].id)}),
           (${reps[1].id}, ${current.year}, ${current.month}, ${monthlyTarget(reps[1].id)})`;

  const used = await tx<{ productId: number }[]>`
    SELECT DISTINCT product_id AS "productId" FROM order_items
    WHERE product_id IS NOT NULL AND order_id IN (${demoOrders})`;
  await reconcileInventoryForProducts(tx, [
    ...new Set([...touched, ...used].map((row) => row.productId)),
  ]);

  return { reps, customers, extras };
});

console.log("✓ Demo sales reps seeded (local database).");
for (const rep of printed.reps) console.log(`  rep ${rep.username}  password ${REP_PASSWORD}`);
for (const c of printed.customers) {
  console.log(`  customer ${c.code}  ${c.company}  (${c.rep.username}${c.earns ? "" : ", no commission"})`);
}
for (const c of printed.extras) console.log(`  customer ${c.code}  ${c.company}  (${c.note})`);
console.log(`  customer password ${CUSTOMER_PASSWORD}`);
await sql.end();
