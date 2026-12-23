import { sql } from "drizzle-orm";
import {
  pgTable,
  serial,
  bigserial,
  integer,
  text,
  boolean,
  jsonb,
  doublePrecision,
  bigint,
  date,
  timestamp,
  uuid,
  index,
  uniqueIndex,
  primaryKey,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

/**
 * Spec value as stored in `products.specs`. Numbers stay numbers so the spec
 * table can right-align and sort them without re-parsing.
 */
export type SpecValue = string | number | null;
export type SpecBag = Record<string, SpecValue>;

/** A single quantity-break price row, denormalised onto the product for display. */
export type PriceTier = { minQty: number; priceCents: number };

/**
 * A downloadable attached to a product — datasheet, drawing, certificate.
 *
 * `url` is empty for a document a spreadsheet named but nobody has uploaded
 * yet, which is the state every row imported from a supplier file starts in.
 * The label is still worth keeping: it says the document exists and can be
 * asked for.
 */
export type ProductDocument = { label: string; url: string };

/**
 * How one uploaded CSV header maps onto something that is not a spec: a
 * built-in product field, or nothing at all.
 *
 * Stored per family so the second upload of the same supplier's file has
 * nothing left to confirm. `"__ignore__"` is a decision, not an absence — it is
 * what stops a column someone deliberately dropped from being re-proposed as
 * new on every subsequent upload.
 */
export type FieldAliases = Record<string, string>;

// ---------------------------------------------------------------------------
// Catalog taxonomy
// ---------------------------------------------------------------------------

/**
 * Adjacency list (`parentId`) plus a materialised `path` so subtree queries are
 * a single indexed prefix scan instead of a recursive CTE. `path` is the slug
 * chain joined by "/", with no leading or trailing slash:
 *   "fastening-joining/fasteners/screws-bolts"
 */
export const categories = pgTable(
  "categories",
  {
    id: serial("id").primaryKey(),
    slug: text("slug").notNull(),
    parentId: integer("parent_id").references((): AnyPgColumn => categories.id, {
      onDelete: "cascade",
    }),
    path: text("path").notNull(),
    depth: integer("depth").notNull().default(0),
    nameEn: text("name_en").notNull(),
    /** Empty shows `nameEn` (`pick`, lib/locale.ts). */
    nameFa: text("name_fa").notNull(),
    /** Key into the in-house SVG icon set. */
    icon: text("icon").notNull().default("box"),
    /** Optional catalog artwork. The SVG icon remains the empty-state fallback. */
    imageUrl: text("image_url").notNull().default(""),
    /**
     * Long body of the callout above the category listing, in both views.
     * Persian is optional: an empty `aboutFa` renders `aboutEn`, because a
     * blank callout serves a Persian reader worse than an English paragraph.
     */
    aboutEn: text("about_en").notNull().default(""),
    aboutFa: text("about_fa").notNull().default(""),
    /**
     * Second image slot, for a labelled dimension diagram beside the
     * description. Separate from `imageUrl` because the two are not
     * interchangeable — one identifies the products, the other explains what
     * their measurements mean. Falls back to `imageUrl` at thumbnail size.
     */
    diagramUrl: text("diagram_url").notNull().default(""),
    /** Hidden categories also hide their complete descendant subtree publicly. */
    isVisible: boolean("is_visible").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    /** Denormalised count of SKUs in this subtree; filled by the seeder. */
    productCount: integer("product_count").notNull().default(0),
  },
  (t) => [
    uniqueIndex("categories_path_key").on(t.path),
    index("categories_parent_idx").on(t.parentId, t.sort),
    index("categories_depth_idx").on(t.depth),
    check("categories_depth_check", sql`${t.depth} >= 0`),
    check("categories_product_count_check", sql`${t.productCount} >= 0`),
  ],
);

/**
 * A product family is one heading in the spec table view — "Oil-Resistant
 * Buna-N O-Rings". It hangs off a category at any depth, provided that category
 * has no subcategories, and owns its own spec column definitions.
 */
export const productFamilies = pgTable(
  "product_families",
  {
    id: serial("id").primaryKey(),
    slug: text("slug").notNull(),
    categoryId: integer("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    nameEn: text("name_en").notNull(),
    /** Empty shows `nameEn` (`pick`, lib/locale.ts). */
    nameFa: text("name_fa").notNull(),
    /** Short line under the family name on category cards. */
    descEn: text("desc_en").notNull().default(""),
    descFa: text("desc_fa").notNull().default(""),
    /** Long body of the yellow "About" callout on the family page. */
    aboutEn: text("about_en").notNull().default(""),
    aboutFa: text("about_fa").notNull().default(""),
    icon: text("icon").notNull().default("box"),
    /** Optional family artwork shown anywhere the generic icon used to appear. */
    imageUrl: text("image_url").notNull().default(""),
    /** See `categories.diagramUrl`. Same slot, same fallback. */
    diagramUrl: text("diagram_url").notNull().default(""),
    /** Admin-controlled catalog visibility; products and search inherit it. */
    isVisible: boolean("is_visible").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    productCount: integer("product_count").notNull().default(0),
    /** Grouping heading above a run of family cards, e.g. "Oil-Resistant O-Rings". */
    groupEn: text("group_en").notNull().default(""),
    groupFa: text("group_fa").notNull().default(""),
    /**
     * Remembered CSV header decisions that are not spec columns — a header
     * mapped onto a built-in field, or one marked ignored. Spec columns
     * remember their own header in `spec_defs.csv_alias` instead, because they
     * are rows that can be deleted and the memory should go with them.
     */
    fieldAliases: jsonb("field_aliases").$type<FieldAliases>().notNull().default({}),
    /**
     * The 4-digit prefix of every TEMEX part number in this family, 1000–9999,
     * handed out sequentially. It carries no category meaning on purpose: a
     * number that described where a family sat would become a lie the first
     * time the catalog was reorganised, while already printed on a quote.
     * Null until the family needs its first code.
     */
    familyNumber: integer("family_number"),
    /**
     * Next 1-based variant ordinal: 1 → A001, 1000 → B001. Only ever increases.
     * Deleting a product does not give its number back, because a code already
     * quoted must never come to mean a different product.
     */
    nextVariantOrdinal: integer("next_variant_ordinal").notNull().default(1),
    /**
     * 'package' or 'unit'. A unit family hides the pack column and prices
     * each item; `products.pack_qty` is kept but not shown or applied.
     */
    soldBy: text("sold_by").notNull().default("package"),
  },
  (t) => [
    uniqueIndex("families_slug_key").on(t.slug),
    index("families_category_idx").on(t.categoryId, t.sort),
    check("product_families_product_count_check", sql`${t.productCount} >= 0`),
    uniqueIndex("families_family_number_key").on(t.familyNumber),
    check(
      "product_families_family_number_check",
      sql`${t.familyNumber} IS NULL OR ${t.familyNumber} BETWEEN 1000 AND 9999`,
    ),
    check(
      "product_families_next_variant_check",
      sql`${t.nextVariantOrdinal} BETWEEN 1 AND 23977`,
    ),
    check("product_families_sold_by_check", sql`${t.soldBy} IN ('package', 'unit')`),
  ],
);

/**
 * Every part number this system has ever issued.
 *
 * Separate from `products` because the guarantee is "never reused", and a
 * product row disappears with its family (`family_id` cascades). The
 * reservation has to outlive the product, so a later product cannot inherit a
 * code that once meant something else on a customer's quote.
 */
export const partNumberRegistry = pgTable(
  "part_number_registry",
  {
    id: serial("id").primaryKey(),
    partNumber: text("part_number").notNull(),
    familyNumber: integer("family_number").notNull(),
    variantOrdinal: integer("variant_ordinal").notNull(),
    /** Null once the product is gone; the reservation stays. */
    productId: integer("product_id").references((): AnyPgColumn => products.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("part_number_registry_key").on(t.partNumber),
    uniqueIndex("part_number_registry_slot_key").on(t.familyNumber, t.variantOrdinal),
    index("part_number_registry_product_idx").on(t.productId),
    check("part_number_registry_slot_check", sql`${t.variantOrdinal} BETWEEN 1 AND 23976`),
  ],
);

/**
 * Every part number a deleted product held, in any format, upper-cased.
 *
 * Filled only by the `products_retire_part_numbers` trigger (migration
 * 20261004120000), on every delete path including cascades. Nothing may give
 * one of these codes to a product again; `registerExistingPartNumbers` refuses
 * them and the CSV review offers a new number instead.
 */
export const retiredPartNumbers = pgTable(
  "retired_part_numbers",
  {
    partNumber: text("part_number").primaryKey(),
    retiredAt: timestamp("retired_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("retired_part_numbers_upper_check", sql`${t.partNumber} = upper(${t.partNumber})`),
  ],
);

/**
 * Declares the spec table columns for one family: which jsonb keys render, in
 * what order, with what label and unit, and whether they get a facet.
 * The spec table is entirely data-driven off this table — adding a new product
 * category requires no UI code.
 */
export const specDefs = pgTable(
  "spec_defs",
  {
    id: serial("id").primaryKey(),
    familyId: integer("family_id")
      .notNull()
      .references(() => productFamilies.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    labelEn: text("label_en").notNull(),
    /** Empty shows `labelEn` (`pick`, lib/locale.ts). */
    labelFa: text("label_fa").notNull(),
    /** Rendered after the value, e.g. `"` or `mm`. Empty for unitless. */
    unit: text("unit").notNull().default(""),
    /** "number" right-aligns and enables numeric facet sorting; "text" does not. */
    kind: text("kind", { enum: ["number", "text"] }).notNull().default("text"),
    filterable: boolean("filterable").notNull().default(false),
    sort: integer("sort").notNull().default(0),
    /**
     * Where the column renders, as two independent flags.
     *
     * The enum they replace could say "table" or "detail" but never both and
     * never neither, so there was no way to hide a column: everything taken out
     * of the table was pushed into the expanded row instead. A family may hold
     * far more columns than a table can show — the first gate valve file has 45
     * — and some of them are worth neither place.
     */
    inTable: boolean("in_table").notNull().default(true),
    inDetail: boolean("in_detail").notNull().default(false),
    /**
     * Show this column on the collapsed phone card.
     *
     * Separate from `inTable` because a phone fits three or four values, not
     * the eight a desktop table carries. Expanding the card still shows
     * everything, exactly as the desktop expanded row does.
     */
    mobile: boolean("mobile").notNull().default(false),
    /**
     * The header this column was last imported under, when it differs from
     * `key`. Set on import so a supplier's spelling is matched automatically
     * the next time rather than proposed as a new column.
     */
    csvAlias: text("csv_alias"),
  },
  (t) => [
    uniqueIndex("spec_defs_family_key").on(t.familyId, t.key),
    index("spec_defs_family_sort_idx").on(t.familyId, t.sort),
  ],
);

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

export const products = pgTable(
  "products",
  {
    id: serial("id").primaryKey(),
    partNumber: text("part_number").notNull(),
    familyId: integer("family_id")
      .notNull()
      .references(() => productFamilies.id, { onDelete: "cascade" }),
    /** Display + detail source of truth. Faceting reads productSpecValues instead. */
    specs: jsonb("specs").$type<SpecBag>().notNull().default({}),
    /** Unit price at qty 1, in USD cents. Rial prices convert at render time. */
    priceCents: integer("price_cents").notNull(),
    priceTiers: jsonb("price_tiers").$type<PriceTier[]>().notNull().default([]),
    /** Items ship in packs; qty in the table means "packs", as on the reference site. */
    packQty: integer("pack_qty").notNull().default(1),
    leadDays: integer("lead_days").notNull().default(0),
    inStock: boolean("in_stock").notNull().default(true),
    /**
     * Stock counts, in packs — the same unit as `packQty` and every order line.
     *
     * Deliberately advisory: nothing blocks an order that exceeds
     * `inventoryAvailable`. Pricing and confirmation happen off-platform by
     * phone, so a shortfall is something staff resolve in that conversation;
     * the admin queue flags it rather than refusing the customer.
     *
     * `onHold` rises when an order is received and becomes `sold` when that
     * order is marked paid. Both are therefore derived from the order flow,
     * which is why the importer warns before overwriting them.
     */
    inventoryAvailable: integer("inventory_available").notNull().default(0),
    inventoryOnHold: integer("inventory_on_hold").notNull().default(0),
    inventorySold: integer("inventory_sold").notNull().default(0),
    /** Flattened part number + family + spec values, fed to the FTS index. */
    searchText: text("search_text").notNull().default(""),
    sort: integer("sort").notNull().default(0),
    /**
     * Product photo for the expanded row. Empty until someone uploads one —
     * there is no upload UI yet, and the expanded row renders a placeholder.
     */
    imageUrl: text("image_url").notNull().default(""),
    /**
     * Attached documents. A supplier file names them ("Datasheet", "Drawing")
     * long before the PDFs exist, so entries with an empty `url` are normal and
     * render as unlinked labels.
     */
    documents: jsonb("documents").$type<ProductDocument[]>().notNull().default([]),
  },
  (t) => [
    uniqueIndex("products_part_number_key").on(t.partNumber),
    index("products_family_sort_idx").on(t.familyId, t.sort),
    check(
      "products_part_number_check",
      sql`${t.partNumber} = btrim(${t.partNumber}) AND ${t.partNumber} <> ''`,
    ),
    check("products_price_cents_check", sql`${t.priceCents} >= 0`),
    check(
      "products_price_tiers_check",
      sql`jsonb_typeof(${t.priceTiers}) = 'array'
        AND NOT jsonb_path_exists(
          ${t.priceTiers},
          '$[*] ? (@.type() != "object" || !(exists(@.minQty)) || !(exists(@.priceCents)) || @.minQty.type() != "number" || @.priceCents.type() != "number" || @.minQty <= 0 || @.priceCents < 0)'
        )`,
    ),
    check("products_pack_qty_check", sql`${t.packQty} > 0`),
    check("products_lead_days_check", sql`${t.leadDays} >= 0`),
    // Negative available stock represents an advisory shortfall and is valid.
    // Held and sold quantities, however, are cumulative physical quantities.
    check("products_inventory_on_hold_check", sql`${t.inventoryOnHold} >= 0`),
    check("products_inventory_sold_check", sql`${t.inventorySold} >= 0`),
  ],
);

/**
 * Denormalised facet index. Exists purely so filter and facet-count queries hit
 * a btree instead of unnesting `products.specs`. Written by the seeder in the
 * same transaction as the product, so it cannot drift.
 */
export const productSpecValues = pgTable(
  "product_spec_values",
  {
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    familyId: integer("family_id")
      .notNull()
      .references(() => productFamilies.id, { onDelete: "cascade" }),
    specKey: text("spec_key").notNull(),
    /** Always populated — the display string, and what filters match on. */
    valText: text("val_text").notNull(),
    /** Populated only for numeric specs, so ranges and sorting work. */
    valNum: doublePrecision("val_num"),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.specKey] }),
    // Drives both "which products match this filter" and facet counts.
    index("psv_family_key_text_idx").on(t.familyId, t.specKey, t.valText),
    index("psv_family_key_num_idx").on(t.familyId, t.specKey, t.valNum),
  ],
);

// ---------------------------------------------------------------------------
// Cart
// ---------------------------------------------------------------------------

/** Anonymous cart keyed by an httpOnly cookie. No account required in v1. */
export const carts = pgTable("carts", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cartItems = pgTable(
  "cart_items",
  {
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    qty: integer("qty").notNull().default(1),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.cartId, t.productId] }),
    // For the cascade when a product is deleted; the key above starts with cart_id.
    index("cart_items_product_idx").on(t.productId),
    check("cart_items_qty_check", sql`${t.qty} > 0`),
  ],
);

// ---------------------------------------------------------------------------
// Orders — one row per customer request, from arrival through to delivery
// ---------------------------------------------------------------------------

export const orders = pgTable(
  "orders",
  {
    id: serial("id").primaryKey(),
    /**
     * One browser submission, enforced by Postgres rather than a disabled
     * button. Nullable only so orders that predate this field remain valid.
     */
    submissionKey: uuid("submission_key"),
    /** Human-facing reference, e.g. ORD-7Q4M2X. Read aloud on the phone. */
    ref: text("ref").notNull(),
    /** Null for a guest checkout, which stays supported. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** See lib/orders.ts. A CHECK constraint mirrors this in the database. */
    status: text("status").notNull().default("received"),
    company: text("company").notNull(),
    contactName: text("contact_name").notNull(),
    email: text("email").notNull(),
    phone: text("phone").notNull().default(""),
    poNumber: text("po_number").notNull().default(""),
    address: text("address").notNull().default(""),
    city: text("city").notNull().default(""),
    country: text("country").notNull().default(""),
    notes: text("notes").notNull().default(""),
    locale: text("locale").notNull().default("en"),
    currency: text("currency").notNull().default("IRR"),
    /** Total at the catalog prices the customer saw when they submitted. */
    requestedTotalCents: integer("requested_total_cents").notNull().default(0),
    /** Total at the prices staff finally set. Equal until the order is priced. */
    totalCents: integer("total_cents").notNull().default(0),
    /**
     * The online-payment address staff used to type in when issuing. Payment
     * is by bank transfer only now; nothing writes or shows this, and it is
     * kept only so the older invoices' data is not dropped.
     */
    paymentUrl: text("payment_url").notNull().default(""),
    courier: text("courier").notNull().default(""),
    trackingNumber: text("tracking_number").notNull().default(""),
    invoiceNumber: text("invoice_number"),
    /**
     * Rial per USD, frozen when the invoice is issued. Without this, editing
     * the rate would restate the amount owed on invoices already emailed.
     */
    fxRateToRial: integer("fx_rate_to_rial"),
    /**
     * VAT in basis points, locked when the invoice is finalized, for the same
     * reason as the rate above. Null on an order not yet invoiced, and on an
     * invoice issued before VAT existed — which printed none and still must not.
     */
    vatRateBp: integer("vat_rate_bp"),
    invoicedAt: timestamp("invoiced_at", { withTimezone: true }),
    /** When the first receipt arrived and the order moved to `payment_review`. */
    paymentSubmittedAt: timestamp("payment_submitted_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    shippedAt: timestamp("shipped_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** The customer's rep when the order was placed. Never moves afterwards. */
    repId: uuid("rep_id").references((): AnyPgColumn => salesReps.id, { onDelete: "restrict" }),
    /**
     * Locked at placement: the rep's rate, or 0 when the customer is not
     * commission-eligible. Null exactly when repId is null.
     */
    commissionRateBp: integer("commission_rate_bp"),
    placedByRep: boolean("placed_by_rep").notNull().default(false),
    /** The rep who placed this order for the customer, when one did. */
    placedByRepId: uuid("placed_by_rep_id").references((): AnyPgColumn => salesReps.id, {
      onDelete: "restrict",
    }),
    /** The private pay link: 64 hex characters from two random UUIDs. */
    payToken: text("pay_token")
      .notNull()
      .default(sql`replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')`),
    /**
     * The one deadline an open order has, whatever it is waiting for:
     * `received` — staff have until then to quote before held stock is
     * released; `quoted` — the customer has until then to accept; `invoiced`
     * — the pish-factor is payable until then. Cleared when a receipt
     * arrives. Null on orders that predate deadlines. `sweepExpiredOrders`
     * (db/expiryQueries.ts) is the only thing that acts on it.
     */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** Set when the sweep cancelled the order, so "expired" is not confused with a staff cancel. */
    expiredAt: timestamp("expired_at", { withTimezone: true }),
    /** When staff sent the quote (`received → quoted`). */
    quotedAt: timestamp("quoted_at", { withTimezone: true }),
    /** Shared by the two orders one checkout was split into; null otherwise. */
    groupId: uuid("group_id"),
    postalCode: text("postal_code").notNull().default(""),
    /** The buyer's tax identifiers as they were when the order was placed. */
    buyerNationalId: text("buyer_national_id").notNull().default(""),
    buyerEconomicCode: text("buyer_economic_code").notNull().default(""),
  },
  (t) => [
    uniqueIndex("orders_submission_key_key").on(t.submissionKey),
    uniqueIndex("orders_pay_token_key").on(t.payToken),
    index("orders_rep_delivered_idx").on(t.repId, t.deliveredAt).where(sql`${t.repId} IS NOT NULL`),
    index("orders_placed_by_rep_idx").on(t.placedByRepId).where(sql`${t.placedByRepId} IS NOT NULL`),
    // A credited order needs its rate, but an unclaimed one (no rep yet) has
    // neither; IS NULL is spelled out because a CHECK that evaluates to NULL passes.
    check(
      "orders_commission_check",
      sql`(${t.commissionRateBp} IS NULL OR ${t.commissionRateBp} BETWEEN 0 AND 10000)
        AND (${t.repId} IS NULL OR ${t.commissionRateBp} IS NOT NULL)`,
    ),
    check(
      "orders_placed_by_rep_check",
      sql`NOT ${t.placedByRep} OR ${t.repId} IS NOT NULL OR ${t.placedByRepId} IS NOT NULL`,
    ),
    check("orders_pay_token_check", sql`${t.payToken} ~ '^[0-9a-f]{64}$'`),
    uniqueIndex("orders_ref_key").on(t.ref),
    index("orders_created_idx").on(t.createdAt),
    index("orders_status_idx").on(t.status, t.createdAt),
    index("orders_user_idx").on(t.userId, t.createdAt),
    index("orders_expires_idx").on(t.expiresAt).where(sql`${t.expiresAt} IS NOT NULL`),
    index("orders_group_idx").on(t.groupId).where(sql`${t.groupId} IS NOT NULL`),
    // Mirrors ORDER_STATUSES in lib/orders.ts. Declared here (rather than left
    // implicit) so `db:push` cannot silently drop it — status is otherwise a
    // free-text column, and this is the only thing stopping a bad write from
    // putting an order in a state `nextStatuses()`/`assertTransition` don't
    // recognise.
    check(
      "orders_status_check",
      sql`${t.status} IN ('received','quoted','invoiced','payment_review','preparing','shipped','delivered','cancelled')`,
    ),
    check(
      "orders_currency_check",
      sql`${t.currency} IN ('USD','IRR')`,
    ),
    check(
      "orders_totals_check",
      sql`${t.requestedTotalCents} >= 0 AND ${t.totalCents} >= 0`,
    ),
    // "Invoiced" means the pish-factor exists: issued, with its rate locked.
    // The official number arrives only when payment is confirmed, so an
    // unpaid order never consumes one.
    check(
      "orders_invoice_fields_check",
      sql`(
        ${t.invoicedAt} IS NULL
        AND ${t.fxRateToRial} IS NULL
        AND ${t.invoiceNumber} IS NULL
      ) OR (
        ${t.invoicedAt} IS NOT NULL
        AND ${t.fxRateToRial} > 0
        AND (${t.invoiceNumber} IS NULL OR btrim(${t.invoiceNumber}) <> '')
      )`,
    ),
    // Only a pish-factor carries a VAT rate: a rate on an unpriced order would
    // be a number nobody locked.
    check(
      "orders_vat_rate_check",
      sql`${t.vatRateBp} IS NULL
        OR (${t.invoicedAt} IS NOT NULL AND ${t.vatRateBp} BETWEEN 0 AND 10000)`,
    ),
    check(
      "orders_paid_invoice_number_check",
      sql`${t.paidAt} IS NULL OR ${t.invoiceNumber} IS NOT NULL`,
    ),
    check(
      "orders_expiry_check",
      sql`(${t.expiredAt} IS NULL OR ${t.status} = 'cancelled')
        AND (${t.expiresAt} IS NULL OR ${t.status} IN ('received','quoted','invoiced'))`,
    ),
    check(
      "orders_timestamp_chain_check",
      sql`(${t.invoicedAt} IS NULL OR ${t.invoicedAt} >= ${t.createdAt})
        AND (${t.paymentSubmittedAt} IS NULL OR (${t.invoicedAt} IS NOT NULL AND ${t.paymentSubmittedAt} >= ${t.invoicedAt}))
        AND (${t.paidAt} IS NULL OR (${t.invoicedAt} IS NOT NULL AND ${t.paidAt} >= ${t.invoicedAt}))
        AND (${t.shippedAt} IS NULL OR (${t.paidAt} IS NOT NULL AND ${t.shippedAt} >= ${t.paidAt}))
        AND (${t.deliveredAt} IS NULL OR (${t.shippedAt} IS NOT NULL AND ${t.deliveredAt} >= ${t.shippedAt}))`,
    ),
    check(
      "orders_status_timestamps_check",
      sql`(${t.status} NOT IN ('received','quoted') OR ${t.invoicedAt} IS NULL)
        AND (${t.status} <> 'quoted' OR ${t.quotedAt} IS NOT NULL)
        AND (${t.status} NOT IN ('invoiced','payment_review','preparing','shipped','delivered') OR ${t.invoicedAt} IS NOT NULL)
        AND (${t.status} NOT IN ('preparing','shipped','delivered') OR ${t.paidAt} IS NOT NULL)
        AND (${t.status} NOT IN ('shipped','delivered') OR ${t.shippedAt} IS NOT NULL)
        AND (${t.status} <> 'delivered' OR ${t.deliveredAt} IS NOT NULL)
        AND (${t.status} NOT IN ('invoiced','payment_review') OR ${t.paidAt} IS NULL)
        AND (${t.status} <> 'payment_review' OR ${t.paymentSubmittedAt} IS NOT NULL)
        AND (${t.status} <> 'preparing' OR ${t.shippedAt} IS NULL)
        AND (${t.status} <> 'shipped' OR ${t.deliveredAt} IS NULL)
        AND (${t.status} <> 'cancelled' OR (${t.shippedAt} IS NULL AND ${t.deliveredAt} IS NULL))`,
    ),
  ],
);

/**
 * Line items snapshot part number, name and specs at submission time so a later
 * catalog edit cannot silently rewrite an order that was already invoiced.
 */
export const orderItems = pgTable(
  "order_items",
  {
    id: serial("id").primaryKey(),
    orderId: integer("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    productId: integer("product_id").references(() => products.id, {
      onDelete: "set null",
    }),
    partNumber: text("part_number").notNull(),
    familyName: text("family_name").notNull().default(""),
    specsSnapshot: jsonb("specs_snapshot").$type<SpecBag>().notNull().default({}),
    qty: integer("qty").notNull(),
    /** What the catalog charged at submission. Never edited. */
    requestedUnitPriceCents: integer("requested_unit_price_cents").notNull().default(0),
    /** What staff finally quoted. */
    unitPriceCents: integer("unit_price_cents").notNull(),
    /**
     * Not on the shelf when ordered: no stock is held or sold for this line,
     * and the inventory ledger skips it. A cart line for more than the shelf
     * holds becomes two lines, one of each kind.
     */
    backorder: boolean("backorder").notNull().default(false),
  },
  (t) => [
    index("order_items_order_idx").on(t.orderId),
    // For the SET NULL when a product is deleted.
    index("order_items_product_idx").on(t.productId),
    check("order_items_qty_check", sql`${t.qty} > 0`),
    check(
      "order_items_prices_check",
      sql`${t.requestedUnitPriceCents} >= 0 AND ${t.unitPriceCents} >= 0`,
    ),
  ],
);

/**
 * Internal staff notes on an order. **Never shown to the customer** — not on
 * the account order page, not on the invoice, not in the guest tracking
 * payload. Every query that reads these must be behind the admin gate.
 *
 * Append-only and timestamped rather than one editable notes column: the point
 * of a note is what was known when, and an editable field loses that the first
 * time someone tidies it. It also means two staff writing at once cannot
 * silently overwrite each other.
 *
 * There is no author column because there are no named staff accounts yet —
 * `/admin` is a single shared password. When accounts arrive this table gains
 * an author, and existing rows stay honest by having none.
 */
export const orderComments = pgTable(
  "order_comments",
  {
    id: serial("id").primaryKey(),
    orderId: integer("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("order_comments_order_idx").on(t.orderId, t.createdAt)],
);

/**
 * Receipts a customer — or their rep, on their behalf — uploads after paying
 * by bank transfer. The file is in a private Storage bucket; this row is what
 * says whose it is. Shown to the admin, the order's rep and the customer, and
 * to nobody else: `/api/payment-proofs/[id]` checks, then streams it.
 */
export const paymentProofs = pgTable(
  "payment_proofs",
  {
    id: serial("id").primaryKey(),
    orderId: integer("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    storagePath: text("storage_path").notNull(),
    contentType: text("content_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    /** 'customer' or 'rep'; a rep upload names the rep. */
    uploadedBy: text("uploaded_by").notNull(),
    repId: uuid("rep_id").references((): AnyPgColumn => salesReps.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("payment_proofs_storage_path_key").on(t.storagePath),
    index("payment_proofs_order_idx").on(t.orderId, t.createdAt),
    // Mirrors PROOF_TYPES and PROOF_MAX_BYTES in lib/paymentProof.ts.
    check(
      "payment_proofs_content_type_check",
      sql`${t.contentType} IN ('image/jpeg','image/png','image/webp','application/pdf')`,
    ),
    check("payment_proofs_size_check", sql`${t.byteSize} BETWEEN 1 AND 4000000`),
    check(
      "payment_proofs_uploaded_by_check",
      sql`(${t.uploadedBy} = 'customer' AND ${t.repId} IS NULL)
        OR (${t.uploadedBy} = 'rep' AND ${t.repId} IS NOT NULL)`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/**
 * Key/value rather than one row with a column per setting, so the next setting
 * is an insert instead of a migration. Values are text, small, and parsed at
 * the edge according to the setting they represent.
 */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ---------------------------------------------------------------------------
// Customer accounts
// ---------------------------------------------------------------------------

/**
 * One table. Sessions are a signed cookie (see lib/sessionToken.ts), so there
 * is no companion sessions table to sweep.
 *
 * Email uniqueness is a `lower(email)` unique index, and it lives in
 * `extensions.sql` because drizzle-kit does not emit an expression index —
 * asked to, it silently produces a table with only `users_created_idx`.
 *
 * That matters more here than for the search indexes beside it: `createUser`
 * decides "email-taken" solely by catching the unique violation, so without
 * the index duplicate accounts are created silently and which one a person
 * signs into becomes arbitrary. `npm run db:push` therefore re-applies
 * extensions.sql itself rather than leaving it to whoever ran the command.
 */
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Null for an account a rep created without one; sign-in then uses the customer ID. */
    email: text("email"),
    passwordHash: text("password_hash").notNull(),
    company: text("company").notNull().default(""),
    contactName: text("contact_name").notNull().default(""),
    phone: text("phone").notNull().default(""),
    defaultPoNumber: text("default_po_number").notNull().default(""),
    locale: text("locale").notNull().default("en"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    /** The seven-digit sign-in ID. See lib/customerCode.ts. Never changes. */
    customerCode: text("customer_code").notNull(),
    repId: uuid("rep_id").references((): AnyPgColumn => salesReps.id, { onDelete: "restrict" }),
    repEarnsCommission: boolean("rep_earns_commission").notNull().default(false),
    /** Account-level commission override in basis points; null follows the lead rep's rate. */
    commissionRateBp: integer("commission_rate_bp"),
    /** How the account began: 'self', 'rep' (created by one), 'referral', or 'checkout' (made from a guest order). */
    origin: text("origin").notNull().default("self"),
    originRepId: uuid("origin_rep_id").references((): AnyPgColumn => salesReps.id, {
      onDelete: "restrict",
    }),
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    /**
     * True once the customer has chosen a password themselves; only an
     * account a rep creates starts false. A rep may reset only an account
     * they created that has never had one — otherwise "reset" is a way into
     * someone else's account (review finding H-4).
     */
    choseOwnPassword: boolean("chose_own_password").notNull().default(true),
    /** In the session cookie; every password change or reset bumps it (M-2). */
    sessionVersion: integer("session_version").notNull().default(1),
    address: text("address").notNull().default(""),
    city: text("city").notNull().default(""),
    nextFollowUpOn: date("next_follow_up_on", { mode: "string" }),
    /**
     * When the owner proved the address by entering an emailed code. Null
     * means sign-in by email goes through a code and a fresh password, never
     * the stored one — so registering someone else's address gains nothing.
     */
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    nationalId: text("national_id").notNull().default(""),
    economicCode: text("economic_code").notNull().default(""),
  },
  (t) => [
    index("users_created_idx").on(t.createdAt),
    uniqueIndex("users_customer_code_key").on(t.customerCode),
    index("users_rep_idx").on(t.repId, t.createdAt),
    index("users_rep_follow_up_idx")
      .on(t.repId, t.nextFollowUpOn)
      .where(sql`${t.nextFollowUpOn} IS NOT NULL`),
    check("users_customer_code_check", sql`${t.customerCode} ~ '^[0-9]{7}$'`),
    check(
      "users_commission_rate_check",
      sql`${t.commissionRateBp} IS NULL OR ${t.commissionRateBp} BETWEEN 0 AND 10000`,
    ),
    check(
      "users_origin_check",
      sql`${t.origin} IN ('self','rep','referral','checkout')
        AND (${t.origin} IN ('self','checkout') OR ${t.originRepId} IS NOT NULL)`,
    ),
  ],
);

/**
 * Saved delivery addresses. An order copies the one it used, so editing or
 * deleting a row here never changes an order or its invoice.
 */
export const userAddresses = pgTable(
  "user_addresses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The customer's own name for it: "Karaj warehouse". */
    label: text("label").notNull().default(""),
    recipient: text("recipient").notNull().default(""),
    phone: text("phone").notNull().default(""),
    address: text("address").notNull(),
    city: text("city").notNull(),
    postalCode: text("postal_code").notNull().default(""),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("user_addresses_user_idx").on(t.userId, t.createdAt),
    // One default per account, enforced here rather than by the code that sets it.
    uniqueIndex("user_addresses_default_key").on(t.userId).where(sql`${t.isDefault}`),
    check("user_addresses_filled_check", sql`btrim(${t.address}) <> '' AND btrim(${t.city}) <> ''`),
  ],
);

/**
 * One-time sign-in codes. Only an HMAC of the code is stored; a row is spent
 * by `consumed_at` or by running out of attempts (lib/loginCode.ts).
 */
export const loginCodes = pgTable(
  "login_codes",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("login_codes_user_idx").on(t.userId, t.createdAt),
    check("login_codes_attempts_check", sql`${t.attempts} >= 0`),
  ],
);

/**
 * Every email the site tried to send. `logged` means no provider key was
 * configured (local development), and the body is kept so the message can be
 * read at /admin/emails; with a provider, sign-in codes are stored redacted.
 */
export const emailLog = pgTable(
  "email_log",
  {
    id: serial("id").primaryKey(),
    kind: text("kind").notNull(),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    bodyText: text("body_text").notNull().default(""),
    orderId: integer("order_id").references(() => orders.id, { onDelete: "set null" }),
    status: text("status").notNull(),
    providerId: text("provider_id").notNull().default(""),
    error: text("error").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("email_log_created_idx").on(t.createdAt),
    check("email_log_status_check", sql`${t.status} IN ('sent','logged','failed')`),
  ],
);

// ---------------------------------------------------------------------------
// Sales reps — a third identity, sharing no table or cookie with the other two
// ---------------------------------------------------------------------------

/**
 * Never deleted: every foreign key pointing here is RESTRICT, because orders
 * credited to a rep, notes they wrote and payouts made to them are history.
 * Deactivation (`active = false`) is the way out, and it moves their customers
 * in the same transaction. `session_version` is embedded in the rep cookie;
 * incrementing it ends every open session for that rep.
 */
export const salesReps = pgTable(
  "sales_reps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    username: text("username").notNull(),
    passwordHash: text("password_hash").notNull(),
    name: text("name").notNull(),
    phone: text("phone").notNull().default(""),
    email: text("email").notNull().default(""),
    /** Basis points: 250 = 2.5%. */
    commissionRateBp: integer("commission_rate_bp").notNull().default(0),
    referralCode: text("referral_code").notNull(),
    active: boolean("active").notNull().default(true),
    mustChangePassword: boolean("must_change_password").notNull().default(true),
    sessionVersion: integer("session_version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("sales_reps_username_key").on(t.username),
    uniqueIndex("sales_reps_referral_code_key").on(t.referralCode),
    check("sales_reps_username_check", sql`${t.username} ~ '^[a-z0-9._-]{3,32}$'`),
    check("sales_reps_name_check", sql`btrim(${t.name}) <> ''`),
    check("sales_reps_commission_rate_check", sql`${t.commissionRateBp} BETWEEN 0 AND 10000`),
    check("sales_reps_referral_code_check", sql`${t.referralCode} ~ '^[A-HJ-NP-Z2-9]{6}$'`),
    check("sales_reps_session_version_check", sql`${t.sessionVersion} > 0`),
  ],
);

/**
 * The reps on a customer account (at most five, enforced in code). A null
 * `share_bp` means no share was chosen and the reps split equally.
 */
export const customerReps = pgTable(
  "customer_reps",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    repId: uuid("rep_id")
      .notNull()
      .references(() => salesReps.id, { onDelete: "restrict" }),
    shareBp: integer("share_bp"),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.repId] }),
    index("customer_reps_rep_idx").on(t.repId, t.userId),
    check("customer_reps_share_check", sql`${t.shareBp} IS NULL OR ${t.shareBp} BETWEEN 1 AND 10000`),
  ],
);

/** How an order's commission is divided, fixed when the order is claimed. */
export const orderRepShares = pgTable(
  "order_rep_shares",
  {
    orderId: integer("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    repId: uuid("rep_id")
      .notNull()
      .references(() => salesReps.id, { onDelete: "restrict" }),
    shareBp: integer("share_bp").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.orderId, t.repId] }),
    index("order_rep_shares_rep_idx").on(t.repId, t.orderId),
    check("order_rep_shares_share_check", sql`${t.shareBp} BETWEEN 1 AND 10000`),
  ],
);

/**
 * Append-only, like `order_comments`: the point of a note is what was known
 * when, and an editable field loses that the first time someone tidies it.
 * Readable by the admin and by whichever rep has the customer now — never by
 * the customer.
 */
export const customerNotes = pgTable(
  "customer_notes",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Null when the admin wrote it. */
    authorRepId: uuid("author_rep_id").references(() => salesReps.id, { onDelete: "restrict" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("customer_notes_user_idx").on(t.userId, t.createdAt),
    check("customer_notes_body_check", sql`btrim(${t.body}) <> '' AND char_length(${t.body}) <= 2000`),
  ],
);

/**
 * Who changed money or order state, append-only (review finding M-11). Written
 * in the same transaction as the change; see `src/db/audit.ts`.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actorKind: text("actor_kind").notNull(),
    actorId: text("actor_id"),
    action: text("action").notNull(),
    subjectKind: text("subject_kind").notNull(),
    subjectId: text("subject_id").notNull(),
    detail: jsonb("detail").notNull().default({}),
  },
  (t) => [
    index("audit_log_subject_idx").on(t.subjectKind, t.subjectId, t.at),
    check("audit_log_actor_kind_check", sql`${t.actorKind} IN ('admin', 'rep', 'customer', 'system')`),
  ],
);

/** What the business actually paid a rep, in rial, as recorded by the admin. */
export const repPayouts = pgTable(
  "rep_payouts",
  {
    id: serial("id").primaryKey(),
    repId: uuid("rep_id")
      .notNull()
      .references(() => salesReps.id, { onDelete: "restrict" }),
    amountRial: bigint("amount_rial", { mode: "number" }).notNull(),
    note: text("note").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Set when a payout recorded by mistake is voided; the row is kept (M-11). */
    voidedAt: timestamp("voided_at", { withTimezone: true }),
  },
  (t) => [
    index("rep_payouts_rep_idx").on(t.repId, t.createdAt),
    check("rep_payouts_amount_check", sql`${t.amountRial} > 0`),
    check("rep_payouts_note_check", sql`char_length(${t.note}) <= 500`),
  ],
);

/**
 * A target stands from the Persian month it was set in until a later row
 * replaces it, so a month's target is the latest row at or before that month.
 */
export const repTargets = pgTable(
  "rep_targets",
  {
    repId: uuid("rep_id")
      .notNull()
      .references(() => salesReps.id, { onDelete: "cascade" }),
    persianYear: integer("persian_year").notNull(),
    persianMonth: integer("persian_month").notNull(),
    amountRial: bigint("amount_rial", { mode: "number" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.repId, t.persianYear, t.persianMonth] }),
    check(
      "rep_targets_month_check",
      sql`${t.persianYear} BETWEEN 1300 AND 1600 AND ${t.persianMonth} BETWEEN 1 AND 12`,
    ),
    check("rep_targets_amount_check", sql`${t.amountRial} >= 0`),
  ],
);

// ---------------------------------------------------------------------------
// Request abuse controls
// ---------------------------------------------------------------------------

/**
 * One fixed-window counter per protected operation and caller identity.
 *
 * The identity is an HMAC of the client address or account id. Raw addresses
 * never enter the database, and one row is reused across windows so normal
 * traffic does not create a row per minute forever. Direct application SQL is
 * the only intended consumer; the migration enables RLS and grants no API
 * policy because these counters must not be readable through Supabase REST.
 */
export const requestRateLimits = pgTable(
  "request_rate_limits",
  {
    scope: text("scope").notNull(),
    identityHash: text("identity_hash").notNull(),
    windowStartedAt: timestamp("window_started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    requestCount: integer("request_count").notNull().default(1),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.scope, t.identityHash] }),
    index("request_rate_limits_expires_idx").on(t.expiresAt),
    check("request_rate_limits_count_check", sql`${t.requestCount} > 0`),
  ],
);
