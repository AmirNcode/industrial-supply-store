---
name: verify
description: Verify TEMEX changes before handoff or release review. Use for local checks, bilingual catalog and checkout journeys, browser testing, SEO, database changes and agent setup.
---

# Verify TEMEX

Run from the root of the branch under review. Read AGENTS.md and PROJECT-RULES.md.
Check the branch, git status, new files and diff against the intended base. Read changed scripts before running them.

## Safety and prerequisites

- Use a trusted, dedicated linked Git worktree with Node 24 and the locked dependencies.
  No environment files other than .env.example. Never copy private settings from another checkout.
- Use only generated products, dummy logins and synthetic customers. Never test on a hosted preview,
  live site, development database, customer export or real account. Never use remote scripts or real email.
- For full verification use local Docker with postgres:17-alpine cached, the repository's Playwright
  Chromium and an available loopback port. Confirm Docker is local. Check for another run in this folder.
  If the default browser is missing, after approval install a worktree-only copy with
  `PLAYWRIGHT_BROWSERS_PATH="$PWD/node_modules/.cache/temex-playwright" node_modules/.bin/playwright install --only-shell chromium`.
  The helper automatically uses that folder unless you set PLAYWRIGHT_BROWSERS_PATH.
- Never run db:bootstrap:local on its own for verification. It drops the target schema.
  Both database URLs must point to the same new disposable database. Localhost alone proves nothing.
  Never stop someone else's server or remove an existing container.

## Choose checks

1. Always run the baseline from a clean development environment.

   ```sh
   npm run lint
   npm run typecheck
   npm test
   ```

2. For SQL, data, routes, authentication, checkout, UI or release review, run the full local suite.

   ```sh
   bash .agents/skills/verify/scripts/local.sh
   ```

   The helper starts a new temporary Postgres on a random loopback port with a fresh password.
   It supplies both database URLs, dummy credentials and a separate local app port. It seeds the catalog,
   runs database tests and integrity checks, builds locally and starts the built app through Playwright.
   Playwright runs desktop and mobile Chromium serially with no retries or server reuse.
   The final desktop demo check runs separately against the synthetic orders from the first pass.
   It closes the app. The helper removes only its own temporary container on exit. If interrupted,
   check the printed container name and branch before any cleanup. Never run broad Docker cleanup.
   Keep logs, screenshots and traces private. Inspect failures under test-results and playwright-report.
3. For dependency changes also run `npm run audit:prod` with registry access.
4. For agent setup run `kit doctor` and `kit can-save --tasks` using the installed agent-kit executable.
   Confirm both imports, the verify link, and that Git ignores .handoff/ even in another clone.
   In fresh authorized sessions ask how to run checks, what is forbidden and where to resume.
   Save an unfinished decision and check the next lead recovers it in this worktree without hints.

## Expected journeys

Check the relevant assertions and actual outcomes in the browser report for both languages.
Use these journeys when extending the tests. Never substitute a public site for the temporary server.

- Catalog and search — public-accessibility.spec.ts opens the catalog and a family in English and Persian.
  Expect LTR and RTL respectively. Type `oring`, move down, dismiss, reopen and select a suggestion.
  Expect the corresponding category or family. Check keyboard focus returns after mobile filters close.
- Specifications — phone-specifications.spec.ts opens a product. Compare the expanded phone card with
  the desktop row and details. Each visible value must appear once, hidden values stay hidden and the
  phone page must fit. Check staff-entered Persian and English fallback in persian-content.spec.ts.
- Purchase — guest-checkout.spec.ts sets up a stocked item, adds it to the cart, continues to checkout
  with a synthetic company and address and submits. Expect a private pay page for that order.
  Check cart-request.spec.ts for quotes, order-admin-flow.spec.ts for staff and sales-rep-flow.spec.ts
  for reps. Note any role, device or demo-only path skipped. Never make a real payment.
- Search visibility — check siteDomains.test.ts, searchText.test.ts and the sitemap and visibility
  database tests. Check public/robots.txt keeps search and parameterized family/list views out while
  bare family URLs stay open. Inspect both language sitemaps and canonical links on a local build
  for routing changes. Pay, invoice and tracking pages need noindex. Local checks cannot prove indexing.

## Report

Record the branch, test environment, checks run, results and skipped steps. Distinguish a new failure from
an existing one. Never call a blocked check a pass. Leave commits, publishing, merging and deployment to
separate owner decisions.
