import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { TransactionSql } from "postgres";
import { sql } from "./index";
import {
  inspectDatabaseIntegrity,
  reconcileDerivedData,
  reconcileInventoryForProducts,
  type DatabaseIntegrityReport,
} from "./dataIntegrity";
import { ColumnKeyTaken, saveColumnsInTransaction } from "./columnQueries";
import { randomCustomerCode } from "@/lib/customerCode";
import { randomReferralCode } from "@/lib/repAccount";

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
type Tx = TransactionSql<{}>;

class RollBackFixture extends Error {}
class RollBackSavepoint extends Error {}

function assertLocalDatabase(): void {
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error("DATABASE_URL is required for the database integration test");
  const { hostname } = new URL(raw);
  if (hostname !== "localhost" && hostname !== "127.0.0.1") {
    throw new Error(`Refusing to run integrity integration tests against non-local host: ${hostname}`);
  }
}

function postgresCode(code: string): (error: unknown) => boolean {
  return (error) => {
    assert.equal((error as { code?: string })?.code, code);
    return true;
  };
}

async function expectDetected(
  tx: Tx,
  mutate: (savepoint: Tx) => Promise<unknown>,
  assertions: (report: DatabaseIntegrityReport) => void,
): Promise<void> {
  await assert.rejects(
    tx.savepoint(async (savepoint) => {
      await mutate(savepoint);
      assertions(await inspectDatabaseIntegrity(savepoint));
      throw new RollBackSavepoint();
    }),
    RollBackSavepoint,
  );
}

test("constraints, corruption detection, and derived reconciliation share one invariant model", async () => {
  assertLocalDatabase();
  const suffix = randomUUID();

  await assert.rejects(
    sql.begin(async (tx) => {
      const [category] = await tx<{ id: number }[]>`
        INSERT INTO categories (slug, path, depth, name_en, name_fa, product_count)
        VALUES (${`integrity-${suffix}`}, ${`integrity-${suffix}`}, 0,
                'Integrity Test', 'آزمایش', 1)
        RETURNING id
      `;
      const [family] = await tx<{ id: number }[]>`
        INSERT INTO product_families (
          slug, category_id, name_en, name_fa, product_count
        ) VALUES (
          ${`integrity-family-${suffix}`}, ${category.id},
          'Integrity Family', 'خانواده آزمایش', 1
        ) RETURNING id
      `;
      await tx`
        INSERT INTO spec_defs (family_id, key, label_en, label_fa, kind, filterable)
        VALUES (${family.id}, 'diameter', 'Diameter', 'قطر', 'number', true)
      `;
      const partNumber = `P2-${suffix}`;
      const [product] = await tx<{ id: number }[]>`
        INSERT INTO products (
          part_number, family_id, specs, price_cents,
          inventory_available, inventory_on_hold, inventory_sold
        ) VALUES (
          ${partNumber}, ${family.id}, '{"diameter": 0.03125}'::jsonb, 100,
          8, 2, 0
        ) RETURNING id
      `;
      await tx`
        INSERT INTO product_spec_values (
          product_id, family_id, spec_key, val_text, val_num
        ) VALUES (${product.id}, ${family.id}, 'diameter', '0.0313', 0.03125)
      `;
      const [user] = await tx<{ id: string }[]>`
        INSERT INTO users (email, password_hash, customer_code)
        VALUES (${`integrity-${suffix}@example.invalid`}, 'not-a-real-hash',
                ${randomCustomerCode()})
        RETURNING id
      `;
      const [order] = await tx<{ id: number }[]>`
        INSERT INTO orders (
          submission_key, ref, user_id, company, contact_name, email,
          locale, currency, requested_total_cents, total_cents, status
        ) VALUES (
          ${randomUUID()}, ${`ORD-${suffix.slice(0, 6).toUpperCase()}`}, ${user.id},
          'Integrity Test', 'Test Buyer', 'buyer@example.invalid',
          'en', 'USD', 200, 200, 'received'
        ) RETURNING id
      `;
      const [item] = await tx<{ id: number }[]>`
        INSERT INTO order_items (
          order_id, product_id, part_number, family_name, qty,
          requested_unit_price_cents, unit_price_cents
        ) VALUES (
          ${order.id}, ${product.id}, ${partNumber}, 'Integrity Family', 2, 100, 100
        ) RETURNING id
      `;

      assert.deepEqual(await inspectDatabaseIntegrity(tx), {
        caseVariantSkuGroups: 0,
        orphanOrderUsers: 0,
        invalidCategories: 0,
        invalidFamilies: 0,
        invalidProducts: 0,
        invalidCartItems: 0,
        invalidOrderItems: 0,
        invalidOrderAmounts: 0,
        ordersWithoutItems: 0,
        orderTotalMismatches: 0,
        orderLifecycleMismatches: 0,
        familyCountMismatches: 0,
        categoryCountMismatches: 0,
        facetMismatches: 0,
        inventoryLedgerMismatches: 0,
        accountShareProblems: 0,
        orderShareProblems: 0,
        legacyLeadMismatches: 0,
        ordersMissingShares: 0,
        accountsMissingRepRows: 0,
      });

      await expectDetected(
        tx,
        async (sp) => {
          await sp`UPDATE product_families SET product_count = 2 WHERE id = ${family.id}`;
          await sp`UPDATE categories SET product_count = 2 WHERE id = ${category.id}`;
        },
        (report) => {
          assert.equal(report.familyCountMismatches, 1);
          assert.equal(report.categoryCountMismatches, 1);
        },
      );
      await expectDetected(
        tx,
        (sp) => sp`
          UPDATE product_spec_values SET val_text = 'wrong'
          WHERE product_id = ${product.id} AND spec_key = 'diameter'
        `,
        (report) => assert.equal(report.facetMismatches, 1),
      );

      /*
       * Switching a column from text to number is the one case where the facet
       * writer sees a JSON *string* under a numeric column — the importer only
       * ever stores JSON numbers there. The verifier used to decide numeric-ness
       * from `jsonb_typeof`, so it read every such row as drift and the repair
       * below then stripped the `val_num` that makes the new range filter work.
       * Both now share `NUMERIC_SPEC_PATTERN`.
       */
      await assert.rejects(
        tx.savepoint(async (sp) => {
          await sp`
            INSERT INTO spec_defs (family_id, key, label_en, label_fa, kind, filterable)
            VALUES (${family.id}, 'thread', 'Thread', 'رزوه', 'text', true)
          `;
          await sp`
            UPDATE products SET specs = specs || '{"thread": "12.50"}'::jsonb
            WHERE id = ${product.id}
          `;
          await sp`
            INSERT INTO product_spec_values (
              product_id, family_id, spec_key, val_text, val_num
            ) VALUES (${product.id}, ${family.id}, 'thread', '12.50', NULL)
          `;
          assert.equal((await inspectDatabaseIntegrity(sp)).facetMismatches, 0);

          await saveColumnsInTransaction(
            sp,
            family.id,
            [
              {
                key: "thread",
                labelEn: "Thread",
                labelFa: "رزوه",
                unit: "",
                kind: "number",
                filterable: true,
                inTable: true,
                inDetail: false,
                mobile: false,
              },
            ],
            [],
          );

          const [written] = await sp<{ valText: string; valNum: number | null }[]>`
            SELECT val_text AS "valText", val_num AS "valNum"
            FROM product_spec_values
            WHERE product_id = ${product.id} AND spec_key = 'thread'
          `;
          // The range filter the admin just asked for needs val_num populated.
          assert.deepEqual(written, { valText: "12.5", valNum: 12.5 });
          assert.equal(
            (await inspectDatabaseIntegrity(sp)).facetMismatches,
            0,
            "the verifier must accept what saveColumns writes for a kind change",
          );

          // And reconciliation must leave that row alone rather than repair it.
          const repaired = await reconcileDerivedData(sp);
          assert.equal(repaired.changes.facetRowsDeleted, 0);
          assert.equal(repaired.changes.facetRowsUpserted, 0);

          throw new RollBackSavepoint();
        }),
        RollBackSavepoint,
      );

      /*
       * A column added from the editor lands after the kept ones, leaves the
       * verifier clean, and a key that already exists rolls the save back
       * rather than half-applying it.
       */
      await assert.rejects(
        tx.savepoint(async (sp) => {
          await sp`
            INSERT INTO spec_defs (family_id, key, label_en, label_fa, kind, filterable, sort)
            VALUES (${family.id}, 'bore', 'Bore', 'قطر', 'text', false, 0)
          `;
          const bore = {
            key: "bore",
            labelEn: "Bore",
            labelFa: "قطر",
            unit: "",
            kind: "text" as const,
            filterable: false,
            inTable: true,
            inDetail: false,
            mobile: false,
          };
          const added = { ...bore, key: "weight", labelEn: "Weight", labelFa: "", unit: "kg", filterable: true };
          // One Persian heading cleared, one never entered: both stay empty.
          await saveColumnsInTransaction(sp, family.id, [{ ...bore, labelFa: "" }], [], [added]);
          const headings = await sp<{ labelFa: string }[]>`
            SELECT label_fa AS "labelFa" FROM spec_defs WHERE family_id = ${family.id} AND key IN ('bore', 'weight')`;
          assert.deepEqual(headings.map((row) => row.labelFa), ["", ""]);

          const defs = await sp<{ key: string; sort: number; unit: string; filterable: boolean }[]>`
            SELECT key, sort, unit, filterable FROM spec_defs
            WHERE family_id = ${family.id} AND key IN ('bore', 'weight') ORDER BY sort
          `;
          assert.deepEqual([...defs], [
            { key: "bore", sort: 1, unit: "", filterable: false },
            { key: "weight", sort: 2, unit: "kg", filterable: true },
          ]);
          assert.equal((await inspectDatabaseIntegrity(sp)).facetMismatches, 0);

          await assert.rejects(
            sp.savepoint((inner) =>
              saveColumnsInTransaction(inner, family.id, [{ ...bore, labelEn: "Changed" }], [], [added]),
            ),
            ColumnKeyTaken,
          );
          const [label] = await sp<{ labelEn: string }[]>`
            SELECT label_en AS "labelEn" FROM spec_defs WHERE family_id = ${family.id} AND key = 'bore'
          `;
          assert.equal(label.labelEn, "Bore", "a refused add must take the edits beside it with it");

          throw new RollBackSavepoint();
        }),
        RollBackSavepoint,
      );

      /*
       * A value that is not a number keeps its text under a numeric column. The
       * decimal point in the shared pattern has to be escaped for that: a
       * template literal eats the backslash in `\.`, which would turn it into
       * "any character", match `10x5`, and raise on `::numeric`.
       */
      await assert.rejects(
        tx.savepoint(async (sp) => {
          await sp`
            INSERT INTO spec_defs (family_id, key, label_en, label_fa, kind, filterable)
            VALUES (${family.id}, 'size', 'Size', 'اندازه', 'text', true)
          `;
          await sp`
            UPDATE products SET specs = specs || '{"size": "10x5"}'::jsonb
            WHERE id = ${product.id}
          `;
          await sp`
            INSERT INTO product_spec_values (
              product_id, family_id, spec_key, val_text, val_num
            ) VALUES (${product.id}, ${family.id}, 'size', '10x5', NULL)
          `;

          await saveColumnsInTransaction(
            sp,
            family.id,
            [
              {
                key: "size",
                labelEn: "Size",
                labelFa: "اندازه",
                unit: "",
                kind: "number",
                filterable: true,
                inTable: true,
                inDetail: false,
                mobile: false,
              },
            ],
            [],
          );

          const [written] = await sp<{ valText: string; valNum: number | null }[]>`
            SELECT val_text AS "valText", val_num AS "valNum"
            FROM product_spec_values
            WHERE product_id = ${product.id} AND spec_key = 'size'
          `;
          assert.deepEqual(written, { valText: "10x5", valNum: null });
          assert.equal((await inspectDatabaseIntegrity(sp)).facetMismatches, 0);

          throw new RollBackSavepoint();
        }),
        RollBackSavepoint,
      );
      await expectDetected(
        tx,
        (sp) => sp`
          UPDATE products SET inventory_on_hold = 3 WHERE id = ${product.id}
        `,
        (report) => assert.equal(report.inventoryLedgerMismatches, 1),
      );
      await expectDetected(
        tx,
        async (sp) => {
          await sp`ALTER TABLE orders DROP CONSTRAINT orders_user_id_users_id_fk`;
          await sp`UPDATE orders SET user_id = ${randomUUID()} WHERE id = ${order.id}`;
        },
        (report) => assert.equal(report.orphanOrderUsers, 1),
      );
      await expectDetected(
        tx,
        async (sp) => {
          await sp`ALTER TABLE orders DROP CONSTRAINT orders_invoice_fields_check`;
          await sp`ALTER TABLE orders DROP CONSTRAINT orders_status_timestamps_check`;
          await sp`UPDATE orders SET invoice_number = 'BROKEN' WHERE id = ${order.id}`;
        },
        (report) => assert.equal(report.orderLifecycleMismatches, 1),
      );
      await expectDetected(
        tx,
        (sp) => sp`UPDATE orders SET total_cents = 201 WHERE id = ${order.id}`,
        (report) => assert.equal(report.orderTotalMismatches, 1),
      );

      await assert.rejects(
        tx.savepoint((sp) => sp`
          INSERT INTO products (part_number, family_id, specs, price_cents)
          VALUES (${partNumber.toLowerCase()}, ${family.id}, '{}'::jsonb, 100)
        `),
        postgresCode("23505"),
      );
      await assert.rejects(
        tx.savepoint((sp) => sp`
          UPDATE orders SET user_id = ${randomUUID()} WHERE id = ${order.id}
        `),
        postgresCode("23503"),
      );
      await assert.rejects(
        tx.savepoint((sp) => sp`UPDATE order_items SET qty = 0 WHERE id = ${item.id}`),
        postgresCode("23514"),
      );
      await assert.rejects(
        tx.savepoint((sp) => sp`
          UPDATE products
          SET price_tiers = '[{"minQty": 0, "priceCents": -1}]'::jsonb
          WHERE id = ${product.id}
        `),
        postgresCode("23514"),
      );
      await assert.rejects(
        tx.savepoint((sp) => sp`
          UPDATE orders SET invoice_number = 'BROKEN' WHERE id = ${order.id}
        `),
        postgresCode("23514"),
      );
      await assert.rejects(
        tx.savepoint((sp) => sp`
          UPDATE orders SET currency = 'IRT' WHERE id = ${order.id}
        `),
        postgresCode("23514"),
      );
      await assert.rejects(
        tx.savepoint((sp) => sp`
          UPDATE orders
          SET status = 'invoiced', invoice_number = ${`INV-STAGE-${suffix}`},
              fx_rate_to_rial = 10000, invoiced_at = now(), paid_at = now()
          WHERE id = ${order.id}
        `),
        postgresCode("23514"),
      );

      await assert.rejects(
        tx.savepoint(async (sp) => {
          await sp`UPDATE products SET inventory_on_hold = 5 WHERE id = ${product.id}`;
          assert.equal(await reconcileInventoryForProducts(sp, [product.id]), 1);
          assert.equal((await inspectDatabaseIntegrity(sp)).inventoryLedgerMismatches, 0);
          throw new RollBackSavepoint();
        }),
        RollBackSavepoint,
      );

      // ── Commission splits: shares, the legacy columns and their repair.
      const makeRep = async (sp: Tx, username: string): Promise<string> => {
        const [rep] = await sp<{ id: string }[]>`
          INSERT INTO sales_reps (username, password_hash, name, commission_rate_bp, referral_code)
          VALUES (${`${username}-${suffix}`.slice(0, 32)}, 'x', ${username}, 300,
                  ${randomReferralCode()})
          RETURNING id`;
        return rep.id;
      };
      const [spare] = await tx<{ id: string }[]>`
        INSERT INTO users (email, password_hash, customer_code)
        VALUES (${`integrity-spare-${suffix}@example.invalid`}, 'not-a-real-hash', ${randomCustomerCode()})
        RETURNING id`;

      // Clean shapes are silent: a blank list, a 70/30 list, and an order's shares.
      await expectDetected(
        tx,
        async (sp) => {
          const [a, b] = [await makeRep(sp, "int-a"), await makeRep(sp, "int-b")];
          await sp`INSERT INTO customer_reps (user_id, rep_id, share_bp, added_at)
                   VALUES (${user.id}, ${a}, 7000, now()), (${user.id}, ${b}, 3000, now() + interval '1 second')`;
          await sp`UPDATE users SET rep_id = ${a} WHERE id = ${user.id}`;
          await sp`UPDATE orders SET rep_id = ${a}, commission_rate_bp = 300 WHERE id = ${order.id}`;
          await sp`INSERT INTO order_rep_shares (order_id, rep_id, share_bp)
                   VALUES (${order.id}, ${a}, 7000), (${order.id}, ${b}, 3000)`;
        },
        (report) => {
          assert.equal(report.accountShareProblems, 0);
          assert.equal(report.orderShareProblems, 0);
          assert.equal(report.legacyLeadMismatches, 0);
          assert.equal(report.ordersMissingShares, 0);
          assert.equal(report.accountsMissingRepRows, 0);
        },
      );

      // Shares that do not total 100%, or are half filled, or more than 5 reps.
      await expectDetected(
        tx,
        async (sp) => {
          const [a, b] = [await makeRep(sp, "int-a"), await makeRep(sp, "int-b")];
          await sp`INSERT INTO customer_reps (user_id, rep_id, share_bp)
                   VALUES (${user.id}, ${a}, 6000), (${user.id}, ${b}, 3000)`;
          await sp`UPDATE users SET rep_id = ${a} WHERE id = ${user.id}`;
        },
        (report) => assert.equal(report.accountShareProblems, 1),
      );
      await expectDetected(
        tx,
        async (sp) => {
          const [a, b] = [await makeRep(sp, "int-a"), await makeRep(sp, "int-b")];
          await sp`INSERT INTO customer_reps (user_id, rep_id, share_bp)
                   VALUES (${user.id}, ${a}, 10000), (${user.id}, ${b}, NULL)`;
          await sp`UPDATE users SET rep_id = ${a} WHERE id = ${user.id}`;
        },
        (report) => assert.equal(report.accountShareProblems, 1),
      );
      await expectDetected(
        tx,
        async (sp) => {
          for (let i = 0; i < 6; i++) {
            const rep = await makeRep(sp, `int-${i}`);
            await sp`INSERT INTO customer_reps (user_id, rep_id, share_bp, added_at)
                     VALUES (${user.id}, ${rep}, NULL, now() + ${`${i} seconds`}::interval)`;
            if (i === 0) await sp`UPDATE users SET rep_id = ${rep} WHERE id = ${user.id}`;
          }
        },
        (report) => assert.equal(report.accountShareProblems, 1),
      );

      // An order's shares over 100%, or shares with no commission rate.
      await expectDetected(
        tx,
        async (sp) => {
          const [a, b] = [await makeRep(sp, "int-a"), await makeRep(sp, "int-b")];
          await sp`UPDATE orders SET commission_rate_bp = 300 WHERE id = ${order.id}`;
          await sp`INSERT INTO order_rep_shares (order_id, rep_id, share_bp)
                   VALUES (${order.id}, ${a}, 6000), (${order.id}, ${b}, 5000)`;
        },
        (report) => assert.equal(report.orderShareProblems, 1),
      );
      await expectDetected(
        tx,
        async (sp) => {
          const a = await makeRep(sp, "int-a");
          await sp`INSERT INTO order_rep_shares (order_id, rep_id, share_bp) VALUES (${order.id}, ${a}, 10000)`;
        },
        (report) => assert.equal(report.orderShareProblems, 1),
      );

      // The legacy column must equal the list's lead: biggest share, earliest on a tie.
      await expectDetected(
        tx,
        async (sp) => {
          const [a, b] = [await makeRep(sp, "int-a"), await makeRep(sp, "int-b")];
          await sp`INSERT INTO customer_reps (user_id, rep_id, share_bp, added_at)
                   VALUES (${user.id}, ${a}, 3000, now()), (${user.id}, ${b}, 7000, now() + interval '1 second')`;
          await sp`UPDATE users SET rep_id = ${a} WHERE id = ${user.id}`;
        },
        (report) => assert.equal(report.legacyLeadMismatches, 1),
      );
      await expectDetected(
        tx,
        async (sp) => {
          const [a, b] = [await makeRep(sp, "int-a"), await makeRep(sp, "int-b")];
          // Equal split: the earliest row leads, so naming the later rep is wrong.
          await sp`INSERT INTO customer_reps (user_id, rep_id, share_bp, added_at)
                   VALUES (${user.id}, ${a}, NULL, now()), (${user.id}, ${b}, NULL, now() + interval '1 second')`;
          await sp`UPDATE users SET rep_id = ${b} WHERE id = ${user.id}`;
        },
        (report) => assert.equal(report.legacyLeadMismatches, 1),
      );

      // An unclaimed rep-placed order has a placing rep but no shares and no rep_id: not a problem.
      await expectDetected(
        tx,
        async (sp) => {
          const a = await makeRep(sp, "int-a");
          await sp`UPDATE orders SET placed_by_rep = true, placed_by_rep_id = ${a} WHERE id = ${order.id}`;
        },
        (report) => {
          assert.equal(report.ordersMissingShares, 0);
          assert.equal(report.orderShareProblems, 0);
        },
      );

      // What the previous release writes in the deploy window is reported as derived, then repaired and nothing else.
      await assert.rejects(
        tx.savepoint(async (sp) => {
          const a = await makeRep(sp, "int-a");
          const b = await makeRep(sp, "int-b");
          await sp`UPDATE users SET rep_id = ${a} WHERE id = ${spare.id}`;
          await sp`UPDATE orders SET rep_id = ${b}, commission_rate_bp = 250 WHERE id = ${order.id}`;
          // Not legacy-shaped, so it must be left exactly as it is.
          await sp`UPDATE users SET rep_id = ${a} WHERE id = ${user.id}`;
          await sp`INSERT INTO customer_reps (user_id, rep_id, share_bp) VALUES (${user.id}, ${a}, NULL)`;

          const report = await inspectDatabaseIntegrity(sp);
          assert.equal(report.accountsMissingRepRows, 1);
          assert.equal(report.ordersMissingShares, 1);

          const result = await reconcileDerivedData(sp);
          assert.equal(result.changes.accountRepRows, 1);
          assert.equal(result.changes.orderShareRows, 1);
          assert.equal(result.after.accountsMissingRepRows, 0);
          assert.equal(result.after.ordersMissingShares, 0);

          assert.deepEqual(
            [...(await sp`SELECT rep_id, share_bp FROM customer_reps WHERE user_id = ${spare.id}`)],
            [{ rep_id: a, share_bp: null }],
          );
          assert.deepEqual(
            [...(await sp`SELECT rep_id, share_bp FROM order_rep_shares WHERE order_id = ${order.id}`)],
            [{ rep_id: b, share_bp: 10000 }],
          );
          assert.equal((await sp`SELECT 1 FROM customer_reps WHERE user_id = ${user.id}`).length, 1);

          // A mismatch is never repaired: reconciliation refuses it.
          await sp`UPDATE users SET rep_id = ${b} WHERE id = ${user.id}`;
          await assert.rejects(
            sp.savepoint((inner) => reconcileDerivedData(inner)),
            /canonical data is invalid/,
          );
          throw new RollBackSavepoint();
        }),
        RollBackSavepoint,
      );

      await tx`UPDATE product_families SET product_count = 5 WHERE id = ${family.id}`;
      await tx`UPDATE categories SET product_count = 5 WHERE id = ${category.id}`;
      await tx`
        UPDATE product_spec_values SET val_text = 'wrong'
        WHERE product_id = ${product.id} AND spec_key = 'diameter'
      `;
      await tx`UPDATE products SET inventory_on_hold = 5 WHERE id = ${product.id}`;

      const reconciled = await reconcileDerivedData(tx);
      assert.equal(reconciled.before.familyCountMismatches, 1);
      assert.equal(reconciled.before.categoryCountMismatches, 1);
      assert.equal(reconciled.before.facetMismatches, 1);
      assert.equal(reconciled.before.inventoryLedgerMismatches, 1);
      assert.deepEqual(reconciled.after, {
        caseVariantSkuGroups: 0,
        orphanOrderUsers: 0,
        invalidCategories: 0,
        invalidFamilies: 0,
        invalidProducts: 0,
        invalidCartItems: 0,
        invalidOrderItems: 0,
        invalidOrderAmounts: 0,
        ordersWithoutItems: 0,
        orderTotalMismatches: 0,
        orderLifecycleMismatches: 0,
        familyCountMismatches: 0,
        categoryCountMismatches: 0,
        facetMismatches: 0,
        inventoryLedgerMismatches: 0,
        accountShareProblems: 0,
        orderShareProblems: 0,
        legacyLeadMismatches: 0,
        ordersMissingShares: 0,
        accountsMissingRepRows: 0,
      });
      assert.deepEqual(reconciled.changes, {
        familyCounts: 1,
        categoryCounts: 1,
        facetRowsDeleted: 0,
        facetRowsUpserted: 1,
        inventoryRows: 1,
        orderShareRows: 0,
        accountRepRows: 0,
      });

      throw new RollBackFixture();
    }),
    RollBackFixture,
  );
});

after(async () => {
  await sql.end({ timeout: 5 });
});
