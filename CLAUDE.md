# Working on this codebase

Instructions for Claude, or any other coding agent, working in this repository.
The technical orientation is [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md);
deployment and its traps are [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). Read
those for *what the code is*. [`docs/LOCAL-DEV.md`](docs/LOCAL-DEV.md) is the
local setup, written for a person at the keyboard; open it when you need to run
something, not as orientation. This file is about *how to work and how to
report*.

## Who you are reporting to

**I own this product. I do not write code.**

I can read a diff about as well as you can read a balance sheet: I will get the
gist and miss the point. So do not hand me engineering judgement to make. Decide
it yourself, do the work, and tell me what came of it. If you find yourself
about to ask me which of two technical options I prefer, you have picked the
wrong question — pick the option and tell me you picked it.

What I do decide: what the product should do, what it should look like, what is
worth the money, and when it ships.

## How to report back

**Tell me only what I could not find out by opening the site and using it.**

I am going to open the page and click the thing. Anything I would see in the
first ten seconds of doing that is not worth a sentence. What I cannot see by
looking is what I need from you.

**Worth saying:**

- **What you could not verify, and why.** Especially signed-in paths (admin,
  rep portal, customer account) on the live site or a preview — you do not type
  real credentials there. Locally the e2e suite covers admin with a dummy
  password; say which paths it did and did not reach, rather than implying the
  whole feature is proven.
- **Where you deviated from what I asked, and the reason.** Including scope you
  deliberately did not take, so I can decide whether I want it.
- **Costs that only appear later.** Anything that is fine at 40 rows and hurts
  at 4,000 — how heavy the page got, how much work the server does per visit,
  how long a screen takes to load. Give the measured number and say what it
  means for someone using the site, not just the number.
- **Anything that needs me to act**: something to change in the Vercel or
  Supabase dashboard, a password to rotate, a click only a signed-in human can
  make, a command to run before deploying. Give me the exact steps.
- **Pre-existing bugs you find in passing.** Say so, do not fix them in the same
  change, and file them separately.
- **Platform or browser constraints you hit**, when they explain why the result
  is shaped the way it is rather than the way I asked for.
- **A real risk you are still carrying** after the change, stated once, without
  hedging language wrapped around it.

**Not worth saying:**

- Descriptions of what the UI now looks like or does. I will see it.
- A restatement of my request back to me.
- A list of files you changed. That is what the commit is for.
- A walkthrough of verification that passed exactly as expected. "All checks
  green" is one line, not a section.
- Narration of your own process, or of options you considered and dropped.
- Anything phrased to sound thorough rather than to tell me something.

**How to say it:**

- Plain English. Name a file, a command or a tool only when I would have to
  touch it myself, and then say in one short line what it is for.
- Lead with what changed for a person using the site, then what might still go
  wrong, then what I have to do.
- Being brief and being technical are not the same thing. Cut the words, keep
  the meaning. A sentence I have to re-read twice has not saved anyone time.

If the honest answer is "it works, nothing you need to know", then that plus the
one-line check result is the whole response. Short is correct when there is
nothing important; padding it hides the times there is.

## How to work

- **Verify before claiming.** Run it, measure it, read the log. Never report a
  behaviour you have not observed, and never present a plausible cause as a
  confirmed one — say which it is.
- **Find the root cause before fixing.** Symptom patches in this codebase have a
  history of moving the problem somewhere less visible.
- **Do not bundle.** One change per change. "While I was in there" is how an
  unrelated regression gets attributed to the wrong commit.
- **Match the surrounding code.** Comments here explain *why*, and the trap the
  decision avoids, not what the line does. Keep that.
- **Both locales, always.** `src/lib/i18n.ts` types the Persian dictionary as
  `typeof en`, so a missing key is a compile error — and `i18n.test.ts` fails on
  one left in English — but a poor translation passes both. RTL is a
  first-class layout, not a mirror.
- **`npm run lint`, `npm run typecheck` and `npm test` must all be clean**
  before you say you are finished. Add `npm run test:db` for anything touching
  SQL or `src/db/`, `npm run build` for anything touching a route segment, and
  `npm run audit:prod` when dependencies change. CI runs all of these; a red CI
  is not "finished".
- **Ask before anything that touches the live database, costs money, or
  deletes data.** Including `*:remote` scripts and `drizzle-kit push` against
  anything but local Docker.
- **Free Supabase plan, no backups:** every `db:migrate:remote` is preceded by `npm run db:backup:remote`.
- **Commands for me carry real values, never `<placeholders>`** — I paste them as written.
- `processCatalogImport` throws at `revalidatePath` outside Next *after* committing; integration tests treat that as success and assert the database.
- Do not move commits or uncommitted work between branches without asking.
- Commit or push only when asked.
- **`local-tools/` is local-only and not part of the app** (gitignored, never deployed, never imported). `node local-tools/usage-check/check.mjs` prints a read-only free-tier usage report (Vercel firewall traffic + live DB stats); a pasted report is your brief — act on its `[ACT]`/`[WATCH]` lines; past runs are in `local-tools/usage-check/logs/` (layout in its README).
- **Open follow-ups live in [`docs/FOLLOW-UPS.md`](docs/FOLLOW-UPS.md)** — read it before usage, crawler, caching or CI work; delete entries you finish.
- **Every family-page request is a database read** (the route reads `searchParams`, so nothing is cached) — the main Supabase-egress lever. Anything that makes it crawlable per URL (new query params, unfollowed links) needs a robots.txt line.
- **Plain `curl` to the live site gets `429 x-vercel-mitigated: challenge`** (Bot Protection is on Challenge); look at live pages in the built-in browser.
- **Vercel Hobby firewall:** 3 custom rules (2 used), 10 IP blocks (full), traffic data only for the last 24h (`npx vercel@latest firewall traffic list|inspect`; global `vercel` is too old); rule edits are staged until `vercel firewall publish`.
- **Stock is enforced at checkout** (`lib/checkoutSplit.ts`): payable-now = `in_stock` and within `inventory_available`; everything else is a back-order line that holds nothing. A product with no count entered is a quote, not a sale.
- **An account's reps and shares are `customer_reps`; an order's are `order_rep_shares`, copied at placement** — `users.rep_id` / `orders.rep_id` are written for the old release and read by nothing.
- **A rep's paid order wins an unassigned customer inside `confirmPayment`** (`claimCustomerForOrder`); a receipt upload never does.
- **A pish-factor is `invoiced` with `invoice_number` NULL**; the number is issued only in `confirmPayment`. "Has a document" is `invoiced_at`, never `invoice_number`.
- **Deadlines are swept, not timed** (`runExpirySweep`, `orders.expires_at`): any new page showing stock or an open order calls it first.
- **Email only through `lib/email.ts`** (Resend by `fetch`, from `mail.temexpro.com` only); without `RESEND_API_KEY` nothing is sent and `/admin/emails` is the inbox. Send after the transaction commits.
- **New checkout/account wording goes in `src/lib/i18nCheckout.ts`**, both objects.
- `npm run db:seed:checkout` (local only) sets seller contact, a fake bank account, VAT and stock on four families so every checkout path can be walked.
- **Phone inputs are 16px by one `!important` rule at the end of `globals.css`** (iOS zooms below that); never fix zoom with `maximum-scale`/`user-scalable`. `e2e/phone-input-size.spec.ts` fails on any smaller field.
- **An opened phone card shows every value the desktop shows, once** (`phoneDefs` in `ProductDetails`): a new visible column or detail must reach both, and hidden columns neither. `e2e/phone-specifications.spec.ts` holds it.
- **Per-address rate limits count an IPv6 visitor by /64** (`rateLimitAddressKey`); a per-email limit keys on `mailboxKey()`, not the typed text.
- **A rep may change a customer's email only under the reset rule** (`repMayEditEmail`, enforced in `updateCustomerForRep`'s UPDATE): the email is what code sign-in trusts.
- **Browser components outside admin never import `i18n.ts`** — the server parent passes words with `textFor` (`lib/clientText.ts`); language helpers come from `lib/locale.ts`. `clientText.test.ts` fails otherwise.
- **`CartSync` asks for the cart only when the `isupply_has_cart` cookie is present** (`lib/cartMarker.ts`); anything that creates a cart must go through `ensureCart`.
- **No `loading.tsx` above pages that call `notFound()`** — it starts the response early and turns every 404 into a 200.
- **Before a local e2e run, stop any old server on port 3100** — Playwright reuses it, and a server from an older build rewrites cached pages with script names that no longer exist.
- **A receipt holds stock for `RECEIPT_HOLD_DAYS` (5)**, counted from `payment_submitted_at`, not `expires_at` (every order page shows `expires_at` as the customer's deadline); after that the sweep releases the stock and the order stays in `payment_review`.
- **`issueLoginCode` returns null and nothing is sent** when a code under two minutes old exists or the account's email no longer matches; tests age the live code first.
- **Small settings are one read per request** (`lib/appSettings.ts`); a new large `app_settings` value must be excluded there like `fx_market_state`.
- **Error messages carry `role="alert"`**; a browser test that looks for an alert must filter by text.
- **The daily job deletes data** (`db/pruneQueries.ts`): carts empty for 30 days, email-log rows older than a year.
- **Any change to a customer's email** (`setCustomerEmailAdmin`, `updateCustomerForRep`) ends the account's sessions and kills live sign-in codes; the admin's also unverifies the address. A new path that writes `users.email` must do the same.
- **Every customer receipt upload counts against `proofUploadDaily`** (pay link per address; signed-in per address and account); a new upload path must too.
- **Cheap public reads are limited in memory** (`lib/memoryRateLimit.ts`, search suggestions); sign-in, checkout and uploads stay on the database limiter.
- **A rep's wider customer search goes through `repCustomerSearchAllowed`** (per rep, per minute and per day), never a bare `consumeRateLimit`.
- **Open review findings live in [`docs/REVIEW-2026-11.md`](docs/REVIEW-2026-11.md)** — start at "Resume here".
- **www.temex.ir is the only site address** (`lib/siteDomains.ts` feeds the sitemaps and anything search-facing); temexpro.com and industroshop.com are Vercel 308 redirects to it.
- **Visitor stats (Umami, `lib/statsTracker.ts`, ARCHITECTURE "What reaches the browser"):** tracker and replay recorder are pinned copies in `public/stats/` (lint-ignored) — recopy both after an Umami upgrade; everything goes through `app/stats/api/*` with an allow-listed header set. Never proxy `/stats` with a rewrite: it forwards visitors' cookies. **A new page showing a customer's details needs `ReplayBlocked`** (segment layout) or it is recorded in session replays; a new keyed address needs a rule in `scrubStatsString` and the before-send filter. Events and replays only fire on www.temex.ir, so they can be confirmed only after deploy.
- **A new public catalog page needs `alternates: pageAlternates(locale, barePath)`** in its own `generateMetadata` (never the locale layout, never with the query string), or Search Console counts it as a duplicate.
- **Metadata routes (`sitemap.ts` etc.) prerender at build and hit the build's capped DB session pool** (`EMAXCONNSESSION` failed a deploy); serve database-backed files from a route handler with `s-maxage`.
- **Catalog content is shown exactly as staff entered it** (`pick`, `lib/locale.ts`): Persian if typed, else the current English, never a dictionary translation — on pages, in titles or in saved orders. An empty or identical Persian field is a decision, not a gap: never fill, copy or clear it. Persian search words go in `lib/searchAliases.ts` and are never displayed.
- **Home page families are `app_settings` rows `home-tiles:<top category id>`** (`lib/homeTiles.ts`); a pin never publishes a hidden family. A renamed family address needs an entry in `retiredFamilySlugs` in the same release.
- **Persian search spelling (half-space, ي/ك, digits) is folded in `lib/searchText.ts` as the query runs**, never in `catalog_search_words` (`extensions.sql`): the live product index is built from that function and would go silently stale.
- **Browser tests share one database across workers**: bring your own rows and clean up in a fixture (`e2e/home-families.spec.ts`), never edit rows you found.
- **Keep this file current.** When you discover a non-obvious convention,
  gotcha, or command, propose a CLAUDE.md update at task end. Keep entries one
  line. Don't add what's obvious from code.

## Product direction (decided, not yet built)

- **Phase 2 (product addresses) is planned, not authorized.** The plan is `google-indexing/` on the owner's machine, starting at `TEMEX-SESSION-HANDOFF.md`; what is live and what waits for release is at the top of `docs/FOLLOW-UPS.md`.
- **Each part number opens the family table, never a separate product page.** Visibility is the only publication step: no translation or search-engine approval workflow.

- **Finance in the site means order money, not bookkeeping** — receipts, outstanding invoices, rep payouts, matching the bank's Excel statement against payments. Ledger, tax filings and payroll stay in the accountant's own software; the site helps it, never replaces it.
- **Staff get named accounts with roles, behind one sign-in** — new departments are a role plus its tabs, never a separate site; reps fold in. Until it ships, the shared admin password is also the sales engineer's login, so weigh who can reach any new staff feature.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
