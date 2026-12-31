# Architecture

Orientation for someone — human or coding agent — picking this up cold. It
covers what the pieces are, which invariants are load-bearing, and where the
traps are. Deployment lives in [`DEPLOYMENT.md`](DEPLOYMENT.md).

Code comments tagged `review X-N` cite the 2026-09-28 code review. Each comment
states its own reason, so the review does not need reading; it left git on
2026-10-03 and is recoverable with
`git log --diff-filter=D -- docs/review/CODE-REVIEW.md`.

**Agents: read [`../AGENTS.md`](../AGENTS.md) first.** It sets how to work in
this repository and — the part most often got wrong — how to report back.

## Stack

Next.js 16 App Router (Server Components, Server Actions, Route Handlers),
postgres-js with raw SQL tagged templates, Tailwind v4, `node:test` via `tsx`.
Drizzle is used **only** to define the schema and run `drizzle-kit push` — every
query in the app is hand-written SQL. Bilingual English/Persian with RTL.

The local gate is `npm run lint`, `npm run typecheck`, `npm test`,
`npm run test:db`, a production build, and `npm run test:e2e`. The browser suite
uses Playwright plus axe in EN/FA desktop/mobile projects. GitHub CI repeats the
same checks against a freshly seeded disposable PostgreSQL service; it never
connects to either hosted Supabase project.

## Routes

| Route | Who | Notes |
| --- | --- | --- |
| `/[locale]`, `/c/…` | public | catalog, prerendered/ISR with `revalidate 3600` |
| `/f/…`, `/l/…`, `/search` | public | request-driven catalog results; family output is bounded by default |
| `/[locale]/cart`, `/quote` | public | cart and checkout (`/quote` kept its path); a submission lands on `/pay/[token]` |
| `/[locale]/track` | public | guest tracking: reference **plus** email |
| `/[locale]/account/**` | customer | signed cookie session; two-step sign-in (email or 7-digit account number, then password or emailed code) |
| `/[locale]/invoice/[ref]` | customer, staff, or pay-link key | language in path, currency in `?cur=`, pay-link key in `?key=` |
| `/[locale]/pay/[token]` | anyone holding the link | one order per 64-hex token; no sign-in, `noindex`, no referrer; where checkout lands: status, deadline, bank account once a pish-factor exists, receipt upload, Accept for a quote |
| `/[locale]/r/[code]` | public (route handler) | a rep's referral link: remembers an active rep for 30 days, lands on the catalog |
| `/[locale]/rep/**` | sales rep | own signed cookie; `(session)` holds only the forced-password page, `(portal)` the rest. A rep reaches the customers on their own list and unassigned ones (search, 3+ characters, then order); another rep's customer is one "assigned to" line |
| `/[locale]/rep/orders/[ref]/invoice` | sales rep | draft invoice for an order the rep may see (one they placed, hold a share of, or whose account they are on), at its own prices, in rial |
| `/[locale]/admin/login` | public | the only password form |
| `/[locale]/admin/(panel)/{orders,reps,customers,products,settings,emails}` | staff | every page calls `requireAdmin()` first; the layout's check is not a gate. An account's reps, shares and rate are edited on `customers/[id]`; `customers` lists accounts with a deactivated rep |
| `/[locale]/admin/(panel)/orders/[ref]/invoice` | staff | draft invoice; the queue's typed prices ride in `?price_<line id>=` |
| `/api/admin/family/[id]/{template,export}` | staff | CSV, 404 when signed out |
| `/api/admin/family/[id]/products` | staff (and `DEMO_MODE`) | the product table's rows as JSON; the same query as the export |
| `/api/admin/import` | staff | small signed-upload control messages; CSV bytes go to private Storage |
| `/api/payment-proofs/[id]` | signed-in staff, the order's rep, its signed-in customer | one receipt, streamed from the private bucket; images open in place, a PDF is always a download; 404 to everyone else, including pay-link holders, DEMO_MODE visitors and a rep still on a temporary password |
| `/api/cron/fx-rate` | scheduler | evening exchange-rate reading, then the deadline sweep and the tidy-up (`db/pruneQueries.ts`: carts empty for 30 days, email-log rows older than a year); `Authorization: Bearer $CRON_SECRET` |

**Search engines see one address per catalog page.** Home, `/c/`, `/f/` and
`/l/` set `alternates` from `pageAlternates` (`lib/siteDomains.ts`, the same
source as the sitemaps): a canonical on www.temex.ir for the bare path — never
the request's query string — plus the other language and `x-default` (Persian).
It sits in each page, not the locale layout, because a layout's `alternates`
reach every page under it. Filtered and paged views stay barred in
`public/robots.txt`, so Google never reads their canonical: old `?pn=`/`?f_…`
URLs leave Search Console only as Google drops them, and unbarring them to
speed that up would bring back the per-request database reads.

- **Titles and descriptions** name what is on the page (`lib/pageMeta.ts`) and
  follow the catalog content rule below. A family without a short description
  uses its name. The home page writes its brand out in full, because the
  layout's title template does not reach a page in its own segment.
- **Sitemaps** (`/sitemap/fa.xml`, `/sitemap/en.xml`) list visible families
  that have products, and their ancestor categories. Both lists come from the
  same rows, so hiding the last family removes its category too.
- **A renamed family address** goes in `retiredFamilySlugs`
  (`lib/siteDomains.ts`), pointing straight at the current slug. The page then
  redirects permanently and keeps the query string. Add only a confirmed
  equivalent. A live family with the old slug always wins over the redirect.
- **Visibility is the publication decision.** Nothing asks for a second
  approval before a page may be indexed.

`(panel)` is a route group — it does not appear in URLs. Its `layout.tsx`
checks the session too, which is why `/admin/login` sits **outside** it: a
check wrapping the login page would redirect the login page to itself.

**A layout is not an auth boundary.** Next renders a page independently of its
layout, so a layout's `redirect()` sets the 307 while the page underneath still
runs its queries and streams them into the same response body. Until
2026-09-29 every admin page leaked its data that way to anyone who fetched the
URL (a browser follows the redirect, so nothing looked wrong). Every protected
page therefore checks its own caller before its first query —
`requireAdmin()` in each `admin/(panel)` page, `requireRep()` in each rep page,
`currentUser()` in each account page — and `src/lib/adminGate.test.ts` fails
if an admin page is added without it. Next's own guide says the same
("Layouts and auth checks" in
`node_modules/next/dist/docs/01-app/02-guides/authentication.md`).

## Three independent auth systems

They share nothing on purpose.

- **Staff** — one shared password, `src/lib/admin.ts`. The cookie is signed
  with a key derived from `AUTH_SECRET` and the password, expires on the
  server after 8 hours, and carries `app_settings.admin_session_version`:
  changing the password or pressing Settings → "Sign out everywhere" ends
  every admin session. No named accounts, so the audit trail records "admin"
  rather than a person. Login and write surfaces use the shared database
  rate limiter. `assertAdminWrite()` guards every write and refuses under
  `DEMO_MODE`.
- **Customers** — an account is created without a password (at sign-up, or
  from a guest checkout's details) and proves its address with an emailed
  six-digit code before choosing one. Any code sign-in — first time, forgotten
  password, or an address someone else registered — ends on the page that
  chooses a new password (`requireNewPassword`), which is what closes review
  M-13. Codes are stored as HMACs, live ten minutes and five wrong tries
  (`lib/loginCode.ts`, `db/loginCodeQueries.ts`). Rep-created accounts are the
  exception: they sign in by account number and the rep's temporary password,
  and are never emailed a code until their address is verified. Otherwise:
  per-account scrypt passwords, signed session cookie
  (`src/lib/session.ts`, `sessionToken.ts`). No sessions table; the cookie is
  an HMAC of `userId.version.expiry`, and `currentUserId()` checks the version
  against `users.session_version`, which every password change or reset
  bumps — so those end the account's other sessions. Verification accepts only canonical UUID-shaped
  user IDs, so ownership queries compare UUID to UUID and retain their indexes.
  A password someone else set (a rep's or the admin's reset) flags the account,
  and the account pages send it to choose its own first. A rep may reset only
  an account they created that has never chosen its own password
  (`users.chose_own_password`, enforced in `resetCustomerPasswordForRep`'s
  WHERE); every other reset is the admin's.
- **Sales reps** — their own `sales_reps` table and `isupply_rep` cookie
  (`src/lib/repSession.ts`, `repSessionToken.ts`), signed with a key derived
  from `AUTH_SECRET` for this purpose alone. The cookie carries the rep's
  `session_version`; `currentRep()` re-reads the row every request, so
  deactivation and every password change end open sessions at once. Passwords
  need an upper-case letter, a digit and a symbol, and have Persian digits
  normalised before hashing, so a password typed on either keyboard works.

## Invariants that will bite you

**Money is integer USD cents.** Customer display mode resolves an explicit USD
or IRR currency for every price surface. `formatPrice(cents, currency, locale,
rate)` takes both currency and the Rial-per-USD rate as *required* arguments so
a forgotten setting or rate is a compile error, not silently stale prices.

**An issued invoice uses `orders.fx_rate_to_rial`, never `getFxRate()`.** The
rate is frozen at issuance so reprinting later cannot change what is owed.
VAT follows the same rule: the setting (`app_settings.vat_rate_bp`) is read
only by drafts, the checkout page and the two places a pish-factor is issued
(`insertOrder` at checkout, `issuePishFactor` on acceptance), which lock it onto
`orders.vat_rate_bp`. NULL there means an invoice issued before VAT existed,
and it prints no VAT line. `total_cents` stays the pre-VAT subtotal — the
integrity check compares it with the lines, and rep sales and commission are
counted before VAT on purpose. VAT is computed in the currency printed, from
the subtotal as printed (`invoiceAmounts` in `src/lib/invoice.ts`), because a
cent of VAT is about 12,000 rial and would not survive conversion.

**No quote or pish-factor goes out with a line at 0.** A product with no list
price is stored at 0 ("call for price"), so a zero line is one nobody priced.
`sendQuote` and `issuePishFactor` refuse it inside their transactions, for the
admin and the rep alike; checkout never issues one, because an unpriced unit
is never "payable now"; the admin's price inputs refuse 0, and a rep — who never changes a
price — is told the admin must price the order.

**A draft writes nothing, and Send quote sends only what the draft showed.**
"Send quote" opens the draft (admin: prices in the URL, `lib/invoiceDraft.ts`;
rep: the order's own prices). The form posts the exchange rate and VAT rate
the page was drawn at, and the action sends the person back to an updated
draft if either has moved — nothing locks at this step (that is acceptance),
but the rial figures the sender checked should be the ones that were current. Payment is by bank transfer only; the old
`payment_url` column is kept for its data and read by nothing.

**The automatic exchange rate is one market reading a day, not a live feed.**
`/api/cron/fx-rate` takes the Tether price from Nobitex and Wallex each
evening (21:00 Tehran), and the rate is the higher of that reading and its
7-day average, plus 3% (`src/lib/fxMarket.ts`, rules and tests; the reasons
for each number are in its header). A reading is refused — the rate stays put
and admin says why — when the exchanges disagree by more than 2%, when the
first reading has only one exchange, or when the price jumps past 25% (10% on
one exchange alone) from the last reading. The rate lives in `app_settings`
as `fx_market_rate`, a bare number read by every priced page, beside
`fx_market_state`, the history only the job and admin read. No page cache is
purged: every page that shows a price renders per request. Manual mode ignores
all of it. On Vercel the schedule is in `vercel.ts`; self-hosted, the
`scheduler` service in `docker-compose.yml` calls the route (see
[`DEPLOYMENT.md`](DEPLOYMENT.md)).

**Invoices must not round.** `formatPriceExact` / `formatMoneyExact` skip the
nearest-1,000 Rial rounding `formatPrice` does, or a column of lines disagrees with its
own total.

**The price is `products.price_cents`; `price_tiers` only adds bulk breaks.**
Every write (import, product table, Add a product) sets `price_cents` and
nothing writes tiers except the seeder, whose first rung merely copied the
price. So a rung at one unit is never read, the breaks above it apply by
highest `minQty` whatever the stored order, and `writeImport` clears the tiers
whenever the price changes — a bulk price is a discount on a price that no
longer exists. The rules live in `src/lib/priceTiers.ts` with tests.

**Customer currency is a global setting.** `usd` and `irr` force that currency
in both languages. `both` preserves language-driven display (English USD,
Persian IRR) and enables the invoice currency switch. Query parameters cannot
override a single-currency setting. Locale still picks the script independently
from currency on invoices.

**A product write is never one insert.** `products`, `product_spec_values` (the
facet index — filters read this, not `products.specs`), `products.search_text`,
`product_families.product_count` and `categories.product_count` all move
together in one transaction. See `writeImport` in `src/db/importQueries.ts`.
Imports preserve the uploaded three-bucket stock total but always derive held
and sold quantities from orders; an uploaded stale ledger value is reported and
adjusted, not committed as a new source of truth.

**The database is a correctness boundary, not just storage.** Product SKUs are
unique both raw and under `upper(part_number)`; orders point to users with
`ON DELETE SET NULL`; quantities, monetary values, pack/lead ranges, inventory
hold/sold values, invoice fields, and lifecycle timestamps have named checked
constraints. `inventory_available` is intentionally allowed below zero because
it represents an advisory shortfall. Keep `src/db/schema.ts`, the timestamped
migration, `src/db/extensions.sql`, and the required-object list in
`scripts/verify-remote.mts` synchronized when changing one of these rules.

**Derived data must be proved, not trusted.** `src/db/dataIntegrity.ts` is the
shared definition used by deployment verification, corruption integration
tests, and `db:reconcile:*`. It compares family/category counts, filter facets,
inventory, ownership, order line totals, and invoice/status timestamps. The
apply command repairs only values with a deterministic source and rolls back if
anything remains; it never repairs canonical order or ownership data by guess.

**Payment is by bank transfer, and a receipt is what moves it.** A customer
(order page or pay link) or their rep uploads a photo or PDF of the transfer;
the first one moves `invoiced → payment_review` ("Confirming payment") inside
the same locked transaction (`addPaymentProof`). The admin compares it with
the bank account and confirms (`confirmPayment`), which is `→ preparing` plus
the stock sale. **Only the admin confirms**: a rep may upload a receipt but
never confirm one, or a rep could mark their own order paid with any photo.
`confirmPayment` takes no rep, and `salesReps.integration.test.ts` fails if
rep code reaches it. There is no reject: a receipt that does not match is
settled by phone or the order cancelled. The admin can also confirm straight
from `invoiced`, for a payment with no upload. Files are judged by their first bytes, not their name
(`lib/paymentProof.ts`), stored in a private Storage bucket the app creates
itself (`payment-proofs`), and only ever read through the route above — there
is no public URL. Customer uploads are capped at 30 a day (`proofUploadDaily`)
on both doors — per address on a pay link, per address and account when signed
in — because the free file storage is 1 GB. `payment_review` holds stock like `received` and `invoiced`
(`HELD_STATUSES`); every on-hold query lists all three. That hold is not
open-ended: a receipt is any image a guest uploads, so `RECEIPT_HOLD_DAYS`
(five) after the first one the sweep releases the stock and turns the lines
into back-order lines. The order stays in `payment_review` for staff to
confirm; it is never cancelled by the clock, because the money may have left
the customer's bank.

**Order status transitions are guarded twice**: `assertTransition` for legality,
and `WHERE id = $1 AND status = <source>` with a row-count check for
concurrency. `count === 0` means another writer won the race.

**`order_comments` is staff-only.** Nothing customer-facing may read it. There
is a test-by-inspection for this: plant a note, then confirm it appears in the
admin queue and in none of the invoice, account order page, account list or
tracking payload.

**Stock is enforced at checkout, not advisory.** What a customer can pay for
now is `in_stock ? max(inventory_available, 0) : 0` — `in_stock` false means
"bought from a supplier after the sale", and a product with no count entered
behaves the same. `lib/checkoutSplit.ts` cuts every cart line into payable-now,
held-for-quote (on the shelf, no list price) and back-order units; the checkout
page draws that split and signs it into the submission token, and
`submitOrderFromCartInTransaction` recomputes it after locking the cart's
product rows in id order. If it moved, nothing is written and the customer is
sent back — that lock is what makes "first to finish checkout gets the stock"
true. A back-order line (`order_items.backorder`) never touches inventory: the
hold, sell and release statements, the import's ledger and `dataIntegrity`
all skip it. `inventory_available` can still be negative from older orders;
nothing new drives it there. Counts are in packs. A paid order cannot be
cancelled (`src/lib/orders.ts`): there is no refund or restock flow yet.

**A pish-factor is `invoiced` with no invoice number.** Checkout issues it in
the statement that creates the order (rate, VAT and a 24-hour deadline locked
at birth); for a quoted order `issuePishFactor` does the same when the quote
is accepted. The official number comes from `invoice_seq` only inside
`confirmPayment`, so an order that is never paid never uses one and the
accountant's sequence has no gaps. "Is there a document" is therefore
`invoiced_at IS NOT NULL` everywhere — never `invoice_number`.

**Every open order has one deadline, and nothing fires it.** `orders.expires_at`
means: `received` — staff have five days to quote before held stock is
released (the request stays open, its lines become back-order lines);
`quoted` — the customer has five days to accept; `invoiced` — 24 hours to pay.
A receipt clears it; the five-day limit on a receipt's stock hold runs off
`payment_submitted_at` instead, because every order page and pish-factor shows
`expires_at` as the customer's own deadline. The hosting plan runs scheduled jobs once a day, so
`sweepExpiredOrders` (`db/expiryQueries.ts`) runs when someone looks instead:
forced at checkout submit and quote acceptance, throttled to once a minute per
instance on the cart, checkout, order and queue pages, and once a day from the
exchange-rate cron. `expired_at` marks a cancel the sweep made.

**Email is one module and never throws.** `lib/email.ts` posts to Resend with
`fetch` and records every attempt in `email_log` (`/admin/emails`). Without
`RESEND_API_KEY` nothing is sent and the text is kept — the local inbox. With
a key, sign-in codes are recorded without their body. `lib/orderFlow.ts` sends
after the transaction commits, never inside it. Links in emails come from
`SITE_URL`, not the request's Host header: they carry pay tokens.

**`generateStaticParams` must stay cheap, and the category route deliberately
returns `[]`.** Two facts collide here. A dynamic segment with *no*
`generateStaticParams` is fully dynamic — `no-store`, re-rendered per request,
`revalidate` ignored. But every path it *does* return is prerendered at build
time, and Vercel builds this project in `iad1` while the database is in
`eu-central-1`, so each one costs a transatlantic round trip per query on a
single-worker machine. Returning the 26 top-level categories across two locales
added 52 pages, pushed several past the 60-second page ceiling, and failed the
2026-08-16 deploy with `CONNECTION_CLOSED` from the pooler. Empty gets both:
the route stays cacheable and the build pays nothing. `staticPageGenerationTimeout`
is raised to 120 for the pages that still prerender.

**A spec column's placement is two independent booleans.** `in_table` puts
the column in the catalog spec table; `in_detail` puts it in the expanded
product row. Either, both, or neither — neither means it renders nowhere while
keeping its values, its facet rows and its place in `search_text`, which is
what makes hiding reversible and distinct from deleting. The `display` enum
they replaced could express only the first two combinations, so every column
taken out of the table was silently pushed into the expanded row instead; it
was dropped on 2026-09-30. The dependency rules between the four checkboxes
live in `src/lib/columnVisibility.ts` with tests — not in an `onChange`.

**Nothing on this page may carry state in a hidden input.** React does not
update `<input type="hidden" value={…}>` after mount, and React 19 resets a form
once a `<form action={…}>` action settles, which returns controlled inputs to
the values the server rendered. Together those made the column editor unable to
save anything: the payload posted was the page's first render, and the display
then snapped back so the failure looked like a caching problem. Build the
payload in an `onSubmit` handler from current state, as `ColumnEditor` and
`CatalogMediaEditor` both now do. `ColumnReview` and `MobileColumnReview` still
carry the hidden-input version of this defect and are tracked separately.

**A category or family has two image slots, and their sizes mean different
things.** `image_url` is the catalog thumbnail: it identifies the entity in a
tile, a card, a breadcrumb. `diagram_url` is the second slot, for a labelled
dimension drawing, and it renders at 240×160 in the description callout. When
no diagram is set the callout falls back to `image_url` — but at the 46px
thumbnail size, deliberately, because a product photograph blown up to the
diagram's box asserts that it explains a measurement. `calloutArt` in
`src/lib/catalogCallout.ts` is the whole rule and is tested there. The box is
reserved rather than shrink-wrapped so an image of unknown proportions cannot
reflow the page as it loads; the cost is letterboxing for a drawing that is not
roughly 3:2.

**Descriptions live in `about_en`/`about_fa` on both tables, and Persian is
optional.** `pick()` already falls back to English for an empty Persian field,
so a Persian reader gets the English paragraph rather than an empty box — a
Latin paragraph inside an RTL page is the accepted cost. The text is plain: a
blank line starts a paragraph, a single newline is a soft wrap, and there is no
markup, no renderer and nothing to sanitise. Only `getCategoryByPath` reads a
category's description; `CATEGORY_COLS` is shared with the child, ancestor and
search reads, and putting 2,000 characters × 2 locales in it would ship ~100 KB
per page for cards that render none of it.

**Uploaded catalog artwork goes through `next/image`; pasted URLs do not.**
`remotePatterns` allows only public objects in our own Storage (hosted
Supabase, or the self-hosted Storage host the build is given). The optimiser
is a public endpoint, so allowing every HTTPS host made it an open, billed
image proxy for anyone. `CatalogImage` checks the same rule
(`optimizableImageUrl`) and serves anything else — a supplier URL an admin
pasted, an `http:` source — as a plain `<img>`, unoptimised. It passes `sizes`
as the tile's literal width because these thumbnails never reflow. Uploads are
still stored at full size — that is storage, not bandwidth, and nobody
downloads the original.

**The family page's phone cards are the table's own rows.** There is one set of
markup; `globals.css` folds `.catalog-table` rows into cards below `lg` using
the `data-cell` attributes on each `<td>`. A new cell needs a `data-cell` and a
`grid-area`, or it will land in the card layout unplaced. Two pieces are
phone-only. The summary line is computed per page by `src/lib/cardSummary.ts`
because "which specs distinguish these rows" cannot be answered one row at a
time. And the opened card lists the table's own columns above the detail ones
(`phoneDefs` in `ProductDetails`), because hiding columns without that left
1,446 of the live catalog's 3,519 table-column values unreachable on a phone
(41%, one language, 26 visible families, 320 products, December 2026). Counted
by reading each family's columns and `specs` from the database and looking for
each value with its heading in the visible text of the opened card, so hidden
columns and empty values are not in the total. Table and detail values together
are 7,847 per language. It costs the largest family 12 KB compressed. `e2e/phone-specifications.spec.ts` holds the
rule: everything a desktop shows, once each, and nothing hidden. The opened
card reads: picture with price and availability, quantity and ADD,
specifications, documents, so ordering never waits below a long list. That
order is CSS `order` over unchanged markup, so a screen reader or keyboard on a
phone still meets the specifications before the ADD button.
`ProductCardList` still exists and is still correct for the category list view,
whose rows span different families.

**`.table-card` must not be given `overflow`.** The catalog table's head is
`position: sticky`, which binds to the nearest scroll container — so a wrapper
that scrolls or clips pins the head to its own top edge instead of the window,
and the head silently stops working. This already cost the horizontal scroll the
wrapper used to carry; the table is built to fit the window at 1024 and up.

**Catalog order is `sort`, and admin renumbers a whole run when it changes.**
`categories.sort` and `product_families.sort` default to 0, so a seeded run is a
set of ties broken by `id`. `saveAdminTaxonomyChanges` renumbers each changed
sibling run from the order the operator arranged rather than swapping two rows,
because swapping two zeros changes nothing. It refuses any run that is not
exactly the parent's own children — no partial orders from a page drawn before
something else changed.

**Taxonomy children are one kind per category, at any depth.** A category may
hold subcategories or product families, never both. A family may therefore hang
directly under a top-level category, or several levels down, provided its parent
has no subcategories. `/admin/products` disables the illegal action in the UI,
and `createCategory` / `createFamily` repeat the check inside the insert
transaction under the same advisory lock. Ordering remains sibling-scoped:
category runs are keyed by `parent_id`, family runs by `category_id`, and the
workbench's page-level Save exact-membership checks every changed run before the
first write.

**A subcategory with one family opens its table.** On a category page the
subcategory's tile links straight to `/f/…` when exactly one visible family
with products is in it (`categoryTileHref`, `lib/categoryShortcut.ts`), and
back to the subcategory page once there are two. Only that link changes: the
subcategory page keeps its description, its place in search results and the
family page's breadcrumb, so do not turn it into a redirect. In admin, "Add
products" on an empty subcategory creates that one family with the
subcategory's own names (`createFamilyForCategory`) and opens it. The two are
separate rows afterwards: renaming one does not rename the other.

**A click inside a `<summary>` cannot submit a form.** The admin group headers
cancel the click's default action so pressing a control does not also collapse
the group, and a cancelled click never runs a submit button's activation
behavior. Controls in there must be `type="button"` calling a Server Action
directly (as the order Save does), not form submits.

**`revalidatePath("/", "layout")` is a whole-site purge — never put it on a
per-click action.** It marks every ISR page stale at once, so the next visit to
each one is a regeneration, and a burst of regenerations against the small
shared database is how production melted on 2026-08-15: statements queued past
the database's 120s `statement_timeout` and requests behind them hung to the
300s function ceiling. Nothing uses it now: the only cached pages are the home
and category pages, and admin writes that change them call
`revalidateCatalogPages()` (`src/lib/revalidateCatalog.ts`). Exchange-rate and
currency settings purge nothing — no cached page shows a price.

**Serverless database limits live in `src/db/index.ts`, and every wait must be
bounded.** The pool options there (pool size, keep-alive, lifetime) are tuned
to the same incident; `export const maxDuration = 60` on the locale layout and
each API route is the hard ceiling that turns a wedged request into a visible
error instead of a five-minute hang. A client-set `statement_timeout` does not
survive the transaction pooler (tested), so the database's own 120s is the
statement backstop.

**Public request limits are centralized and database-backed.** Routes and
Server Actions take their byte, field, line, filter and cart ceilings from
`src/lib/requestLimits.ts`; do not introduce a one-off larger parser. Abuse
counters go through `src/lib/rateLimit.ts`, whose atomic Postgres upsert works
across function instances. Identities are HMACed before storage, and account
writes consume both account and IP scopes where both are available.

**The large CSV importer bypasses application request bodies, not validation.**
`/api/admin/import` issues a path-specific signed upload URL for a private
Supabase Storage bucket. The browser uploads directly, then the server validates
the signed family/size/expiry claim, downloads at most 24 MB, and passes the CSV
to `catalogImport.ts`. Review/apply still share the same parsing and atomic
database-write path. Never make the import bucket public or reuse the public
catalog-image bucket.

**Credit and rate are locked when an order is placed.** An account's reps are
`customer_reps` (up to five rows, each with an optional share in basis points;
all blank means equal). `submitOrderFromCartInTransaction` reads that list and
the account's rate inside the order's own transaction (`splitForOrder`, which
locks the customer row first, the lock `setAccountReps` takes too) and copies
them onto the order: one `order_rep_shares` row per rep, and
`orders.commission_rate_bp`. The rate is the account's own, or else the lead
rep's personal rate (the lead is the biggest share, the earliest-added on a
tie). Moving the customer or changing a rate later cannot reach back into a
placed order. A rate of 0 is "credited, earns nothing". A deactivated rep's
share is left out, not handed to the others. An order placed by a rep for an
unassigned customer carries `placed_by_rep_id` and no share rows yet: the
admin's `confirmPayment` calls `claimCustomerForOrder` in the same
transaction, and if the customer is still nobody's the placing rep takes the
account and 100% of that order. A receipt upload never claims; a taken or
cancelled order claims nothing. The legacy `users.rep_id`,
`users.rep_earns_commission` and `orders.rep_id` are still written, kept equal
to the lead, so the release running during a deploy sees a consistent row, but
nothing reads them; `db:reconcile:check` reports a `users.rep_id` that is not
the list's lead. A sale, for every total, month and commission, is a
*delivered* order.

**One definition of rep money.** `src/db/repMoney.ts` is the only place sales
and commission are computed, once per `order_rep_shares` row:
`ROUND(total_cents × fx_rate_to_rial × share_bp / 1,000,000)` for the rep's
share of the sale and `ROUND(total_cents × fx_rate_to_rial ×
commission_rate_bp × share_bp / 10,000,000,000)` for their commission, in
Postgres `numeric`, crossing to JavaScript as `float8` whole rial. Each rep is
rounded on their own, so the parts can differ from the order's pot by a rial
or two, and no remainder goes to anyone; that is why rep totals add up to what
was sold. JavaScript never multiplies them: cents × rate × basis points ×
share passes 2^53 on a large order. Timestamps come back from the shared
client as text (drizzle swaps postgres-js's date parsers); `repMoney` converts
them where its types promise a `Date`.

**Persian months are bucketed in JavaScript.** Postgres has no Persian
calendar, so delivered orders are read once and placed in months by
`src/lib/persianCalendar.ts` (ICU, Tehran time — a month turns at Tehran
midnight) and summed by `src/lib/repStats.ts`, which is pure and tested. The
cost is one query per dashboard view that grows with the rep's delivered
orders, at a few dozen bytes each; the HTML does not grow.

**A pay token is the key to one order.** `orders.pay_token` is 64 hex
characters from two random UUIDs, a column default, so every order has one
without application code choosing it. Its shape is checked before any query;
it opens `/pay/[token]` (where receipts can be uploaded) and, as `?key=`, that
order's invoice — nothing else. It does not open receipts already sent, which
carry bank details. The admin queue never renders tokens: "Show pay link"
fetches one per click, and "New pay link" replaces a leaked one, after which
the old link opens nothing.

**Rep scoping is in the WHERE clause.** Every rep read and write carries the
rep's id, taken from the session, in its own `WHERE` (`customerQueries.ts`,
`noteQueries.ts`, `repOrderQueries.ts`): a customer is the rep's when they are
on its `customer_reps` list (`onMyList`), so a posted id for someone else's
customer or order matches nothing. Pages turn that into a 404, not a 403,
which would confirm the id exists. The one deliberate window is search: a rep
may find an *unassigned* customer (enough to order, no history, notes or
contact email) and sees at most five other-rep matches as a bare "assigned
to" line, from three characters, so the client book cannot be paged through.
An unassigned customer is never in the rep's own list, which is paged at 50;
the search and the delivered-order list are not measured at thousands of rows
yet (see FOLLOW-UPS).

## What reaches the browser

**Browser components outside the admin panel never import the dictionary.**
`getDict` in a `"use client"` file ships both languages' full text (about
38 KB compressed) to every visitor. The server component that renders one
picks its few words with `textFor` (`lib/clientText.ts`, one key list per
component) and passes them as the `t` prop; language helpers that carry no
wording live in `lib/locale.ts`. `clientText.test.ts` fails on a violation.
The not-found and error pages, which Next requires to find their own language
in the browser, have their own small wording file (`lib/i18nSystem.ts`).

**The cart is asked for only when there is one.** The cart cookie is httpOnly,
so `ensureCart` sets a second, readable cookie beside it that says only "has a
cart" (`lib/cartMarker.ts`). `CartSync` skips its per-navigation request when
that marker is absent — most visitors and every crawler that runs scripts. A
refused add or remove is reported once, by `CartNotice` in the layout, through
`cartClient`.

**A dead link is a real 404 in the visitor's language.**
`[locale]/not-found.tsx` answers `notFound()`, and the catch-all
`[locale]/[...rest]` sends every unmatched address under a language to it.
There is deliberately no `loading.tsx` above pages that call `notFound()`: it
starts the response before the page can answer, and every 404 becomes a 200.

**A refused checkout or sign-up keeps what was typed** (`FormDraft`): the
values live in the tab's session storage and are put back only when the page
returns with `?error=`. Passwords and hidden fields are never kept.

## Homepage families

Each top category shows its first five families as picture tiles and links to
the rest. Staff change the number (1 to 10) and the order at Admin → Products →
Homepage families. The choice is one `app_settings` row per top category,
`home-tiles:<category id>`, holding `count` and `pins` (`lib/homeTiles.ts`).

- Pinned families come first, then the catalog's own order fills the rest. With
  no row, the page uses five tiles in catalog order.
- A pin never publishes anything: `getHomeFamilies` checks again on every
  build that a family is visible and has products, and `saveHomeSelection`
  refuses a family that is hidden, empty or under another category.
- Staff share one login, so a save carries the value the editor was opened on.
  If someone else has saved since, it is refused instead of undoing their work.
- A save refreshes both languages' home pages.

## Catalog data and Persian display

**What staff enter is shown as entered, never translated by the site** (`pick`
in `src/lib/locale.ts`). Persian text appears exactly as typed; an empty
Persian field shows the current English, so a later English correction reaches
the Persian page by itself. Persian identical to the English is a decision, not
a missing translation. This covers names, descriptions, column headings, page
titles and the family name saved with an order. Forms and imports never copy
English into a Persian field, and stored values are never cleared for looking
like a copy: the two cannot be told apart.

**Spec values have one field and show the same text in both languages.** A
Persian copy per value would double the facet index and make filter URLs depend
on language: `?f_material=Viton` must mean the same thing to an English-reading
engineer and a Persian-reading buyer who share a link.

**Persian search words live apart from display** (`src/lib/searchAliases.ts`):
they help a search find a family whose name is in English, and are never shown
or saved.

**The interface's own words must be Persian on Persian pages.** The dictionary
type catches a missing key, and `src/lib/i18n.test.ts` catches one left in
English. Neither looks at catalog content.

**Tests that hold these rules.** Change the rule only with the owner's word,
never the test to get a pass:

| Rule | Test |
| --- | --- |
| Shown as entered, from the admin form to the storefront | `e2e/persian-content.spec.ts`, `lib/catalogTerms.test.ts` |
| Imports and new columns leave Persian empty | `lib/columnPlan.test.ts`, `lib/newColumns.test.ts` |
| Orders save the name as entered | `db/instantCheckout.integration.test.ts` |
| Search words, visibility, home page order, sitemap | `db/taxonomyAdmin.integration.test.ts`, `lib/searchText.test.ts` |
| Home page editor | `e2e/home-families.spec.ts`, `lib/homeTiles.test.ts` |
| Addresses, titles, retired links | `lib/siteDomains.test.ts`, `lib/pageMeta.test.ts` |

**Dimensions and part numbers stay in Latin digits in both locales**, pinned
`dir="ltr"`; prices and counts use Persian digits (`formatInt`, `formatPrice`).
Buyers match dimensions against manufacturers' catalogs, which are Latin.

**The demo catalog derives what depends on something else.** In `src/seed/`,
an O-ring's OD is `ID + 2 × width` and a bearing's OD and width follow its bore
and series; a material's service temperature comes from the material. An
independent axis for either would emit impossible parts (an 80 mm bore in a
10 mm race) or rows that differ only by a number nobody can choose. O-ring
`-0xx` sizes are the real AS568 values; the larger series are generated from
each series' base size and step.

## TEMEX part numbers

A product's part number is an identifier, not a description. `1842A001` is a
4-digit family number, a variant letter and a 1-based variant number, and it
encodes nothing about category, size or material — so reorganising the catalog
never invalidates a code already printed on a quote. `src/lib/partNumber.ts`
holds the format and nothing else: no I/O, so it is the one place the rules are
testable in isolation.

**Family numbers are sequential from 1000 and carry no meaning.** Blocks
reserved per category were considered and rejected: a block that fills up, or a
family that moves, turns the number into a lie while it is already in use.
`ensureFamilyNumber` skips every 4-digit prefix live products already use,
because the seeded catalog carries supplier codes shaped exactly like ours —
`1000A100` sits in the O-ring family. Counting upward from the highest number in
use would hand out a prefix whose first hundred codes are already taken, and the
import would fail at A100 with nothing on screen to explain it.

**`I` and `O` are never generated.** On a printed label they read as `1` and
`0`. That leaves 24 letters and 23,976 variants per family.

**A code is never reused.** `part_number_registry` records every code ever
issued and outlives the product: `products.family_id` cascades on delete, so
without a separate table a re-created family would inherit codes that once meant
something else on a customer's quote. A reservation is bound to its product by
`product_id` (`ON DELETE SET NULL`), and a supplied code is accepted only from
the same live product that owns it. A tombstone — a reservation whose product is
gone — is refused, and that refusal is the guarantee, not an edge case.

The registry only holds TEMEX-shaped codes, so `retired_part_numbers` keeps the
rest: every part number a deleted product held, in any format, upper-cased. A
statement-level trigger on `products` fills it, so the four delete paths (a row
in the admin table, a `replace` upload, a family delete, a category delete — the
last two by cascade) cannot forget, and neither can a fifth. The minter skips
these codes and `registerExistingPartNumbers` refuses them on every write.

**Everything mints inside the write transaction.** `writeImport` takes a
transaction-scoped advisory lock (`lockPartNumberWrites`) before any family or
product row lock, because prefixes and supplied codes share one namespace across
families and a per-family row lock cannot protect them. Supplied codes are
reserved *before* blanks are filled, or an explicit `<family>A001` and a blank
row in the same file both resolve to the same code and Postgres aborts the whole
import with SQLSTATE 21000. Part-number writes therefore serialise site-wide;
that is deliberate, and it is what makes two simultaneous uploads safe.

**A blank part number is a new product, and only on request.** CSV rows with an
empty cell — or a file with no `part_number` column at all — are new items, and
the review screen refuses to apply until the operator ticks the box that asks
for codes. Minting is the one step of an import that cannot be undone, so it is
never the default in any locale or flow. Every line in a file is one item: two
blank rows are two products, not a duplicate.

**A part number in a file means "update this product of this family".** Any
other code — a deleted one, another family's, a supplier's, or a TEMEX number
typed rather than issued — is listed on the review screen with its reason
(`findForeignPartNumbers`), and the only ways on are a second tick that gives
those rows new numbers (`plan.renumber`) or discarding the upload. Re-checked at
apply, not trusted from the review. The result lists old → new, because the
operator's file is now out of step and uploading it again would create those
products twice. A supplier's own code belongs in an ordinary column.

**Creating a single product always mints.** The form has no part number field:
by the rule above, a typed code could only be refused. `createProductAction`
still calls `writeImport` with `insertOnly`, enforced by the upsert's own
`WHERE` clause, as a backstop.

Existing products keep the part numbers they already have; nothing renumbers the
catalog. `scripts/verify-remote.mts` checks the registry's indexes, its
`ON DELETE SET NULL` behaviour, and that every reservation agrees with its
product and its family counter.

## Admin editing conventions

Every editing screen in `/admin` follows the same four rules. They are listed
together because a new screen that breaks one of them will look right and be
wrong in a way that only shows up in production.

**Arrange locally, write once.** A control that a person presses repeatedly —
reorder arrows, a row of checkboxes — changes React state and nothing else. The
write happens when they press Save. The column editor, the family order and the
category media page all work this way. The alternative costs one round trip and
one cache purge per press, which is the incident above.

**One Save per page, and one revalidation per Save.** The category media page
posts every changed card in a single action (`saveCatalogMediaAction`) and
purges once at the end. Per-card save buttons meant a dozen whole-site purges in
a row.

**Dirty means "differs from the database", not "was touched".** Every screen
compares live state against the values the server sent, so arranging a family
back where it started, or typing a name and typing it back, clears the pending
state and disables Save. A boolean flag set on first keystroke would leave Save
offering to write what is already there.

**Nothing is written unless every changed thing is valid.** The CSV import set
this rule and the batch saves follow it: validate everything, then write. A typo
in one image URL should not leave the operator guessing which of eight edits
landed. Uploads are the one unavoidable exception — they cannot be rolled back,
so they run only after every field has passed, and a failed upload still writes
nothing.

**Unsaved work is guarded on the way out.** `UnsavedOrderGuard` catches in-app
navigation in the capture phase and offers Save, Discard or Stay; `beforeunload`
covers closing the tab, where the browser substitutes its own wording and there
is nothing to be done about that. It deliberately ignores `download` links,
modified clicks and same-page anchors. Any new screen holding unsaved state
should reuse it.

**The product table is a CSV upload typed in place.** A family's pane in
`/admin/products` lists its products (`FamilyProductTable`, 100 rows a page,
fetched one page per request from the JSON route because the workbench changes
family without a server round trip). Save sends only the edited rows to
`saveFamilyProductsAction`, which rebuilds each as a complete import row —
untouched cells carry their stored value, because `writeImport` replaces the
whole row — and writes through `writeImport`, so facets, search text, counts
and stock reconciliation move exactly as for a file. Each row carries a
fingerprint of what the table showed (`lib/productTable.ts`); a row an import,
an order or another tab changed since is refused and reloaded, not overwritten.
Cell rules are the CSV's (`lib/productEdits.ts`): typed stock must be zero or
more, so a shortfall shown as a negative number can be left as it is but not
typed back in. The workbench's one leave-the-page guard covers the table's
unsaved rows too, including picking another family in the tree.

**Limits on the catalog are advice, not rules.** `MAX_LEGIBLE_COLUMNS` warns in
red beside Save on both the column editor and the import review, and neither
blocks. A supplier's file sometimes genuinely carries twelve dimensions that all
matter, and refusing it would mean refusing the catalog.

## Data flow: an order

1. `submitQuoteAction` (`src/app/actions.ts`) finds or creates the account for
   a guest's email, sweeps deadlines, and calls `submitOrderFromCart`, which
   writes one or two orders (`planOrders`): a cart that is all priced and on
   the shelf becomes an `invoiced` order — the pish-factor; anything else a
   `received` one; a mixed cart both, sharing `orders.group_id`, when the
   customer chose to pay now for what is in stock. Stock is held for
   non-back-order lines. Emails go out after the commit.
2. For a `received` order staff price it in the queue and press Send quote, or
   the order's rep does at the order's prices: `sendQuote` moves it to
   `quoted`. The customer accepts from the pay link or their account (staff or
   the rep can accept on their word): `issuePishFactor` freezes the FX and VAT
   rates and sets `invoiced`.
3. A receipt upload moves it to `payment_review`; the admin confirms, and
   `confirmPayment` assigns the invoice number, moves it to `preparing` and
   calls `sellHeldStock`. `setOrderStatusAction` then walks `preparing →
   shipped → delivered`. `cancelled` calls `releaseHeldStock`, but only from a
   held status (`received`, `quoted`, `invoiced`, `payment_review`).

Statuses and legal transitions live in `src/lib/orders.ts`, which has zero
imports so it is testable standalone.

A rep's order takes the same path. `submitQuoteAction` sees the rep's session
and hands off to `submitForCustomer`, which checks the customer is on the rep's list or unassigned,
writes the order in the customer's name and language with `placed_by_rep`, and
lands the rep on `/rep/orders/[ref]` with Create invoice and the pay link to
send. The rep is credited (an unassigned customer's order is credited only once
the admin confirms payment), and the order counts toward their numbers once it
is delivered.

**Visitor statistics go to self-hosted Umami, through this site only.**
`lib/statsTracker.ts` is the map. The tracker (`public/stats/script.js`) and
the replay/heatmap recorder (`public/stats/recorder.js`) are pinned copies of
Umami 3.5, so the stats server — a laptop at the owner's home — never runs
code in these pages; visitors' browsers talk to `/stats/api/*` here, which
forwards an allow-listed header set and never cookies. What is sent:

- Page views, with every query parameter dropped except `utm_*` and ad click
  IDs (`temexStatsBeforeSend`), and staff pages not counted.
- Shop events from `lib/statsEvents.ts` (`trackStat`, `StatsEvent`):
  cart adds and removes, quick order, search (term through
  `searchTermForStats`), order placed, quote accepted, payment sent (the
  first receipt carries the pre-VAT value in USD as revenue — the customer's
  claim, not a confirmed payment). The account page identifies the visit by
  the user's random ID; opening the admin or rep area tags the visit
  `role: staff`, so a rep building an order on the catalog can be filtered
  out with an Umami segment.
- Replays and heatmaps, sampled as set in Umami. Every page that shows a
  customer's own details or staff tools sits under a `ReplayBlocked` layout
  (`rr-block`), which the recorder draws as an empty box; inputs are masked
  everywhere. `/stats/api/record` runs each upload through
  `scrubRecorderUpload` (every query parameter but campaign tags dropped;
  pay links, order references — page titles included — and staff addresses
  reduced to their shape) and the loader never starts on staff
  pages or off www.temex.ir.

A new page that shows a customer's details needs `ReplayBlocked` (a segment
`layout.tsx`, or `rr-block` on the element); a new address that carries a key
needs a rule in `scrubStatsString` and in the before-send filter.

## Where things live

```
src/
  app/[locale]/          pages; admin split under admin/(panel)/
  app/api/               cart, suggest, shown-once, admin CSV/export/import,
                         payment-proof download, the exchange-rate cron
  app/actions.ts         cart + order submission Server Actions
  components/            ConfirmSubmit, FxRatePanel, OrderTimeline, …
  db/schema.ts           Drizzle schema (definition only)
  db/extensions.sql      everything drizzle-kit cannot express — see below
  db/*Queries.ts         all reads and writes, raw SQL
  db/repMoney.ts         the one definition of a rep's sales and commission, per share
  db/accountRepQueries.ts an account's reps and shares, the split copied onto orders, claiming
  lib/                   i18n, money, orders, auth, limits, imports, storage
  lib/rep*, customerCode, persianCalendar, payToken, bankDetails
                         sales reps, customer IDs, Tehran months, pay links
  seed/                  taxonomy, generators, AS568 data
```

Pure logic sits in `src/lib/*` with no database imports so it can be tested
without one: `orders.ts`, `fxRate.ts`, `money.ts`, `invoice.ts`, `trackRef.ts`,
`importCsv.ts`, `partNumber.ts`, `requestLimits.ts`, and signed import claims —
and for sales reps `repStats.ts`, `persianCalendar.ts`, `repPassword.ts`,
`customerCode.ts`, `bankDetails.ts`, `payToken.ts` and `quoteContact.ts`. The
rep rules that need a database are in `db/salesReps.integration.test.ts`.
That is where the tests are.

Part numbers span both halves: `lib/partNumber.ts` is the format,
`db/partNumberQueries.ts` is the allocation and the reservations, and
`db/partNumbers.integration.test.ts` covers the concurrency and reuse rules
against a real database because they cannot be proved without one.

## Schema changes and the trap that kept recurring

`drizzle-kit push` deletes everything the schema file cannot express — the
extension indexes, `invoice_seq`, the unique index on `lower(email)`, and
**row-level security on every table**. `src/db/extensions.sql` holds all of it.
`db:push` is therefore restricted to empty/local bootstrap and refuses remote
hosts; there is no remote push command.

Live schema changes are reviewed SQL files in `supabase/migrations`. `npm run
db:migrate:check:remote` dry-runs them, `db:migrate:remote` applies only pending
files and records each version in `supabase_migrations.schema_migrations`, and
the write command requires a same-day backup/restore acknowledgement. A new
empty database has its own bootstrap command that refuses any existing public
table.

Full detail, plus five other traps, in [`DEPLOYMENT.md`](DEPLOYMENT.md).

## Known gaps

The load-bearing ones: no SMS, no delivery charge on any document, sessions
cannot be revoked individually, and `/admin` has no named staff accounts —
which is why `order_comments` has no author column, and why `audit_log` (who
changed money or order state, `src/db/audit.ts`) records "admin" rather than a
person. The trail has no screen yet; it is read with SQL. Rate limits mitigate abuse;
they do not replace named staff authentication, MFA, revocation, or an audit
trail.
