# COURIER — Brand, CSS, and Quote Phase Handoff

Last updated after Phase 8b-2 (commit 9d2180b).

## Landed commits

- b6b8f3c  Phase 5   public tracking UI
- b0f5778  Phase 5b  LiveTracking + CourierMap palette
- 3f7cbc6  Phase 5c  web palette cleanup (legacy hexes -> tokens)
- 0a569d9  Phase 6   operations dashboard restyle
- 22eae0f  Phase 8a  remove exact duplicate pill-button override
- 6d1b5f4  Phase 7   quote preview on /delivery/new
- 914793c  Phase 7b  rider quote visibility + mobile map palette
- aca4262  Phase 8b-unblock  Playwright visual regression harness
- 631f9a3  Phase 8b-1  remove duplicate .audience-card .button:hover
- 9d2180b  Phase 8b-2  fold colour into .audience-card h2/p

## CSS dedupe: deferred (14 groups, all DIFFERING)

After 8b-2, globals.css still has 14 duplicate-selector groups; all differ
between occurrences (cascade rewrites, not mechanical folds):

- .audience-card x4            glassmorphism stack
- .audience-card.rider x5      variant cascade + :not(.rider)
- .audience-card .button x4    padding/bg/colour layered x3
- .button-outline x3           plain -> glass -> glass-!important
- .button-outline:hover x3     same pattern
- .site-header x2              base + glass layer
- .nav-cta x2                  base + padding override
- .tracking-strip x2           base + glass card
- .tracking-form input x2      base + glass input
- .tracking-form input:focus x2  base focus + glass focus
- .audience-grid x2            grid + glow container
- .audience-grid::after x2     glow blob + corner position
- @media (prefers-reduced-motion) x3  3 distinct rules, not dupes
- @media (max-width: 900px) x2        different inner selectors

### Prerequisites for 8b-3

1. Extend visual harness to /business and /riders (both use .audience-card and
   .button-outline, not currently screenshotted). Add routes to
   apps/web/e2e/visual.e2e.ts, run test:visual:update, commit as
   test(visual): Phase 8b — expand harness to /business and /riders.
2. One cascade group per commit. Edit -> test:visual green -> 9-check gate -> commit -> CI.
3. Document merges explicitly in the commit message.

## Deferred: 7c — jobs too

Phase 7b added quote fields to GET /rider/active-delivery only.
GET /rider/jobs still returns tracking code + createdAt.

- Add 4 columns to /rider/jobs SELECT in apps/api/src/server.ts:
  parcel_weight_kg::float8 AS weightKg, parcel_size AS size,
  quoted_currency AS quotedCurrency, quoted_total_minor::int AS quotedTotalMinor
- Add same 4 nullable fields to Job interface in apps/mobile/src/RiderConsole.tsx
- Render in job row. ~15 lines. Same 9-check gate.

## Playwright visual regression

- Config: apps/web/playwright.config.ts — desktop 1440x900 + mobile 390x844
- Routes: /, /services, /support, /track, /delivery/new, /dispatch -> 12 baselines
- Baselines are Windows-rendered (*-win32.png), local-only (Linux CI needs separate)
- CSS workflow: npm --prefix apps/web run test:visual green before + after
- Fail -> inspect apps/web/test-results/; revert via git checkout -- apps/web/src/app/globals.css
- Do not test:visual:update blindly
- Commands: test:visual, test:visual:update

## Verification commands

npm --prefix apps/web run typecheck
npm --prefix apps/web run lint
npm --prefix apps/web test
npm --prefix apps/web run build
npm --prefix apps/mobile run typecheck
npm --prefix apps/mobile test
npm --prefix apps/mobile run lint
npm --prefix apps/api run typecheck
npm --prefix apps/api test
npm --prefix apps/web run test:visual

## Notes

- 8b-1: unexpected in-tree edit to globals.css detected before 631f9a3; state
  reconstructed deterministically from HEAD so diff is provably correct.
- /dispatch baseline captures unauthenticated state (API 401 -> error UI).
- Phase 7 quote endpoints already existed session-auth; Phase 7 wired the UI.
- Mobile is a rider console only — no customer-facing screens.