# Follow-ups

Open work found in passing, with enough context to pick up cold. Delete an
entry when it is done; move nothing here that belongs in a commit message.

## Release state (22 December 2026)

| Work | State |
|---|---|
| Phase 1: bilingual titles, homepage family controls, Persian search, visible-only sitemaps, retired-address redirect ([PR 9](https://github.com/AmirNcode/industrial-supply-store/pull/9), merge `bad7f81`) | **Live** |
| Persian content rule: catalog text shown exactly as staff entered it ([PR 10](https://github.com/AmirNcode/industrial-supply-store/pull/10)) | **Live** since 22 December 2026, merge `79042fc` |
| Every specification on phones ([PR 11](https://github.com/AmirNcode/industrial-supply-store/pull/11)) | **Reviewed and approved for release, 22 December 2026.** Live once this file is on `main` |
| Phase 2: a permanent address for each product, opening the family table | **Proposed only. Not authorized; do not start** |

Neither pull request has a migration, a new environment variable or a change to
stored data, so each can be undone by reverting its merge.

Left over from these:

1. **`ansi-caste-gate-valve` is misspelled in the live address.** Correcting it
   needs an entry in `retiredFamilySlugs` (`lib/siteDomains.ts`) in the same
   release, or the old address becomes a 404.
2. **Persian fields that already hold a copy of the English stay as they are.**
   A later English correction does not reach them until staff clear the field.
   Do not clean them up automatically: a copy and a decision look the same.
3. **Shop events (search, cart, order) are not confirmed on the live site.**
   Page views are. They fire only on www.temex.ir, so no local test covers them.
4. **Bringing an ignored import column back resets its settings.** Choosing
   "Product spec" for a header the family already has as a column sends an empty
   unit, text type, no filter and details-only placement, and the import saves
   them. The headings are now kept; the rest needs `setRole` in
   `ColumnReview.tsx` to start from the stored column instead of a blank one.
5. **Closing punctuation jumps to the front in Persian tables.** "Behsazan
   Jonoob Co." shows as ".Behsazan Jonoob Co": the table cell on the family page
   has no `<bdi>`, unlike the details panel. Older than PR 10.
6. **Reading order of an opened phone card.** A screen reader meets the
   specifications before the ADD button, although the eye meets ADD first.
   Moving the markup would change the desktop's keyboard order; both need one
   design decision.

## Free-tier usage (from the 2026-10-13/14 Supabase egress incident)

Background: Supabase Free egress hit 6.08 / 5 GB in the cycle 15 Sep – 15 Oct
2026 (cached egress only 0.07 GB, so it is database traffic). Daily egress was
~20 MB until 29 Sep, then 300–900 MB/day, matching crawler waves (Meta, OpenAI
GPTBot, then Baidu). Supabase restricts the org from **12 Nov 2026** if it is
still over quota, so the cycle starting 15 Oct must average under ~150 MB/day.

Root cause: `/[locale]/f/[slug]` reads `searchParams`, so every family page —
and every filter combination — is rendered from the database per request
(`no-store`, ~1.4 MB HTML, ~200 crawlable filter links). `pg_stat_statements`
showed ~99% of family builds were filtered views.

Done on 2026-10-14: robots.txt disallows `/en/f/*?`, `/fa/f/*?` and
Baiduspider; firewall rule "Block Alibaba Cloud and Baidu" (AS45102 OR UA
`Baiduspider` OR 116.179.32.0/20 → deny); Bot Protection switched Log →
Challenge. Baidu was confirmed denied from the 01:00 UTC hour onward.

Drop confirmed 2026-10-21: Supabase egress 1–12 MB/day since 15 Oct; unblocked
Vercel traffic ~300–1,100/day.

Monitoring: `node local-tools/usage-check/check.mjs` (local only, runs every
6 hours via launchd; history in `local-tools/usage-check/logs/`).

Per-visitor limit (December 2026, `src/lib/filteredViewLimit.ts`): one address
may open 100 filtered family views an hour and 300 a day, then gets a short
notice; bare pages and `?pn=` links are never counted. It stops floods from a
few addresses, which every large wave so far has been. It does not stop a
crawler spread thinly over many, and refused requests still count toward
Vercel's 1M a month. After launch, check whether offices or mobile carriers
that share one address reach it, and raise `filteredView*` in `rateLimit.ts`.

1. **If family pages are still built thousands of times a day,** cache them.
   Not done yet on purpose: on Vercel a data cache or ISR lands in ISR/runtime
   cache units, which Hobby cannot show, so the overage could move somewhere
   unmeasurable. If needed, the likely shape is the category page's: a
   cacheable bare family route (no `searchParams`) with filtered views on a
   separate dynamic route, plus `revalidatePath` on every write that changes
   family-page content — `writeImport` (product table + CSV import),
   `saveColumnsInTransaction`, `familyQueries` writes, inventory holds
   (`inventoryQueries`), and price settings / the fx-rate cron, because family
   pages show prices.
2. **Bot Protection = Challenge: verify the collateral.** Untested: the
   17:30 UTC `/api/cron/fx-rate` job (check the rate updated on 14 Oct),
   Telegram and WhatsApp link previews, and the Enamad seal check. If any is
   blocked, add a bypass custom rule for it, or revert with
   `npx vercel@latest firewall rules edit bot-protection --action log --yes`
   then `npx vercel@latest firewall publish --yes`.
3. **First live run of the usage check's database section.** It was only
   tested against a throwaway Postgres (the agent's auto-mode classifier
   refuses production reads). Check `local-tools/usage-check/logs/scheduled.log`
   after the first scheduled run, and recalibrate `KB_PER_FAMILY_BUILD` (27 KB,
   rough) against the Supabase egress chart once day-by-day rates exist.
4. **Supabase log ingestion** was 0.47 / 1 GB in the cycle, rising ~40 MB/day;
   Supabase enforces the 1 GB limit from 2027. ~3,300 new pooler connections a
   day (`pgbouncer.get_auth`) add to it — the pool settings and their
   connection-churn history are in the comment above them in `src/db/index.ts`.
5. **Vercel Web Analytics beacons** (`/e0bffe1b9d582ae9/view`) were ~6k
   requests/day, largely crawlers that run JavaScript. They count as edge
   requests; worth a look if the 1M/month cap gets close.

## CI

6. GitHub's `ubuntu-latest` moves to Ubuntu 26 from **19 Oct 2026**, and
   `actions/upload-artifact` (pinned SHA) targets the deprecated Node 20
   runtime. Both are annotations today, not failures; update the workflow
   before they become one.
7. `npm audit` (dev dependencies included) reports 12 issues (8 high). CI only
   gates on production dependencies (`audit:prod`, clean as of 870912f); the
   dev ones are unreviewed.

## Tooling

8. The Supabase CLI on this machine is logged in to the Vercel-integration org
   only, not Noor Corp (the live project's org). The usage check doesn't need
   it; anything using the Management API for the live project would.

9. `npm run lint` on this machine also lints leftover agent checkouts under
   `.claude/worktrees/` (1,281 errors on 2026-11-14, none in the project
   itself; CI is unaffected because the folder is not in git). Either delete
   the stale worktree or add `.claude/**` to the ignores in `eslint.config.mjs`.
   Until then: `npx eslint . --ignore-pattern ".claude/**"`.

## Review, November 2026

Open findings from the 2026-11-14 review are in
[`REVIEW-2026-11.md`](REVIEW-2026-11.md), with a "Resume here" section at the top.

## Commission splits

1. **Drop the old rep columns, once the release is stable.** A follow-up
   migration drops `users.rep_id`, `users.rep_earns_commission`,
   `orders.rep_id` and `orders.placed_by_rep`, and tightens the two checks the
   split migration relaxed (`orders_commission_check`, `orders_placed_by_rep_check`).
   Until then every writer keeps them equal to the lead and nothing reads them.
   Check `db:reconcile:check:remote` is clean first, and that the deploy-window
   repair has been run.
2. **Taken-customer search could match contact names** if reps ask. Today it
   matches company, customer ID or a full phone number only, so a rep cannot
   fish for who a colleague serves.
3. **Measure the rep search and the delivered-order list at 4,000 rows.** Run
   `EXPLAIN ANALYZE` on the search query and on `listDeliveredForRep` with the
   demo data scaled to about 4,000 customers and 4,000 delivered orders; they
   have only been run against the demo data.
