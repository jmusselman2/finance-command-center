# Plan — Personal Finance Command Center

## Architecture

```
src/shared   Pure TypeScript. No I/O. Imported by server, web and tests.
  money/       Cents brand, cents(), parseMoney(), arithmetic, formatting, basis points
  dates/       CalendarDate ("YYYY-MM-DD") helpers, todayInChicago()
  finance/     decimal.js lives ONLY here: roundHalfEven, amortization, payoff, promo
  domain/      Accounting rules: classification, transfer matching, paychecks, recurring,
               budgets, safe-to-spend, attention, net worth, weekly review + Markdown
  schemas/     Zod: every API request/response, form, config file and import row
src/server   Hono on Node, bound to 127.0.0.1. better-sqlite3 + Drizzle (SQL migrations).
  db/          schema.ts, client, migrator; migrations/ holds generated SQL
  sync/        SyncProvider interface, PlaidProvider, SyncService (cursor, pending→posted)
  services/    Load rows → call shared/domain → return Zod-validated DTOs
  routes/      Thin HTTP handlers, one file per page/area
  seed/        Deterministic demo generator (mulberry32, fixed seed)
  import/      CSV (saved mapping) + OFX/QFX parsers, hash dedupe, batch undo
src/web      React 19 + Vite + Tailwind 4, shadcn-style components restyled to tokens
  styles/      tokens.css: type scale, spacing, color (light + dark), category palette
  components/  ui/ primitives, Money, ProvenanceBadge, KpiCard, ChartTooltip, states
  pages/       One file per page; data via TanStack Query hooks in lib/api.ts
```

The server is the only owner of data. The web app never computes money; it formats `MoneyFigure` DTOs.

## Data model (SQLite)

`institutions` (provider, encrypted access token, cursor, status, last sync) → `accounts`
(type, role, mask, manual flag, superseded/retired) → `account_balances` (exactly one row per
account: cents or NULL + unknown reason, source, as_of, retrieved_at, confidence, evidence) and
`balance_snapshots` (history for Net Worth). `account_terms` (rate bps / cents / date per key,
with provenance; multiple sources per key ⇒ conflict until resolved), `promos`.
`transactions` (signed cents, + = into account; pending, pending_provider_id, parent_id for
splits, dedupe_hash, import_batch_id, category + category_source), `transfer_matches` +
`transfer_match_legs` (one-to-many), `categories`, `merchant_rules`, `budgets`,
`sinking_funds`, `goals`, `goal_contributions`, `recurring_decisions`, `holdings`,
`import_batches`, `import_mappings`, `saved_views`, `reviews`, `settings`.

## Sync design

`SyncProvider` exposes link-token, exchange, `syncTransactions(cursor)`, balances, liabilities,
holdings as provider-neutral Zod types. `SyncService` pulls every `/transactions/sync` page into
memory, then applies `added → modified → removed` plus the new cursor in ONE SQLite transaction.
Failure ⇒ nothing applied, cursor unchanged, retry resumes. A posted row whose
`pending_transaction_id` matches an existing pending row updates that row in place (keeps user
category/notes). Upserts key on provider transaction id, so replays are idempotent. Item errors
(`ITEM_LOGIN_REQUIRED`) set institution status → re-link button (Link update mode).

## Pages

Overview, Weekly Review, Transactions, Cash Flow, Budgets, Recurring, Debt, Investments,
Net Worth, Goals, Giving, Accounts & Sync, Import, Settings, + Ctrl+K command palette.

## Build order and verification

| # | Slice | Verified by |
|---|-------|-------------|
| 1 | Money primitives, dates, rounding, schema + migrations | Vitest: cents, parse, format, half-even; lint-rule test |
| 2 | Seed data | Integration test: seed twice ⇒ identical; edge cases present |
| 3 | Plaid sync | Fixture-driven fake Plaid client: added/modified/removed, pending→posted, cursor resume |
| 4 | Manual accounts + terms + merge | API tests; invariant 6 (no double count) |
| 5 | Transactions | Classification + invariants 2–4, 7, 8; import idempotency |
| 6–14 | Overview … Weekly Review | Domain unit tests (promo, payoff, amortization, safe-to-spend, review window, Markdown snapshot) + Playwright smoke per page |
| 15 | Settings | Export/backup/restore integration test |
| QA | Visual + a11y | Playwright screenshots 1440×900 & 390×844 × light/dark × demo/empty; axe on every page |

After each slice: `npm run typecheck`, `npm run lint`, `npm test`; fix before moving on.
