# Working on TEMEX

@PROJECT-RULES.md

Read [PROJECT-RULES.md](PROJECT-RULES.md) first. It contains the owner's instructions, reporting preferences,
technical constraints and product decisions for every agent. Preserve them. Read [architecture](docs/ARCHITECTURE.md)
and [deployment](docs/DEPLOYMENT.md) for context. For local setup see [local development](docs/LOCAL-DEV.md).

## Scope

- TEMEX is an English and Persian industrial supply catalog with quotes and orders. Preserve both languages,
  right-to-left layouts, the family table and phone specification parity. Honor staff-entered Persian content.
- See [product](docs/PRODUCT.md), [design](docs/DESIGN.md) and [security](docs/SECURITY.md) for quick checks.
  Read docs/FOLLOW-UPS.md for pending work. Proposed product URLs are outside approved scope.
- Keep each change on its own branch. Preserve unrelated edits. Only commit or push when asked.
  A push to main deploys. Before pushing a review branch, follow the preview exclusions in docs/DEPLOYMENT.md.
  Obtain separate authorization for a PR, merge, deployment, live change, send, destructive action or spend.
- Never use real credentials, customer data, production or an existing development database for verification.
  Remote scripts and live usage reports belong to separately authorized operations only, never verification.
  For an approved remote migration follow the backup rule in PROJECT-RULES.md. Keep environment files,
  exports and backups out of worker folders and handoffs.

## Resuming and delegating

- The lead uses the handoff skill in the same worktree. Check kit can-save before writing .handoff/state.md.
  Save after each decision and commit, before a worker batch or a step over ten minutes and before pausing.
  Preserve owner feedback. Keep .handoff/ private and out of Git. Never treat logs or old approvals as permission.
- On takeover, read the saved plan and latest attempts. Check the branch, actual changes and live processes
  before continuing. Reconcile stale summaries, keep partial edits and avoid launching duplicate work.
- Use delegate only on request. One lead, at most two independent builders in separate linked worktrees.
  Workers edit only assigned files and never commit, push, deploy or write shared logs. Reviewers are read-only.
  Only the lead integrates authorized changes. Reserve one worktree and one disposable database per full run.
- If the owner corrects the same mistake twice, use learn. Prefer a regression test over another reminder.

## Done

Run npm run lint, npm run typecheck and npm test. Use the [verify skill](.agents/skills/verify/SKILL.md)
for relevant database, browser and build checks. Verify the combined change. Report failed or missing checks,
where they ran, meaningful risks and decisions for the owner. Keep routine successes brief.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
