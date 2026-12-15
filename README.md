# Finance Command Center

A local-first personal finance dashboard. Open it, see what needs attention, act. Every figure
carries its provenance (linked, manual, stale, derived, inferred or unknown), and an unknown value
is shown as **Unknown**, never as `$0.00`.

- Runs only on your machine: the server binds to `127.0.0.1`, data lives in one SQLite file.
- No telemetry. The only outbound network calls are to Plaid, and only when Plaid keys are set.
- Starts in **demo mode** with 18 months of synthetic data (fake names, fake last 4s, fake amounts).

---

## 1. Setup and running (Windows 11, PowerShell)

Requirements: **Node.js 24 LTS** (`node --version` → `v24.x`). No C++ build tools are needed:
`better-sqlite3` ships a prebuilt binary for Node 24 on Windows x64, and the project `.npmrc`
(`ignore-scripts=true`) stops npm from attempting an unnecessary native rebuild.

```powershell
.\run.ps1
```

`run.ps1` runs `npm ci` when dependencies are missing or out of date, builds the web app and starts
the server. Open **http://127.0.0.1:5174**. Stop with `Ctrl+C`.

If PowerShell blocks scripts on your machine:

```powershell
powershell -ExecutionPolicy Bypass -File .\run.ps1
```

Other commands:

| Command | What it does |
| --- | --- |
| `npm run dev` | API (auto-restarts on change) + Vite dev server with a proxy → http://127.0.0.1:5173 |
| `npm start` | Production build, served by the API server → http://127.0.0.1:5174 |
| `npm run check` | Typecheck + ESLint (incl. float-money rule) + design-token check + unit/integration tests |
| `npm test` | Vitest unit and integration tests |
| `npm run lint:money` | Only the float-money rule (`money/no-float-money`) |
| `npm run e2e` | Playwright end-to-end flows |
| `npm run qa:screens` | Screenshots of every page at 1440×900 and 390×844, light and dark, demo and empty DB → `qa/screenshots/` |
| `npm run qa:axe` | axe accessibility audit of every page in both themes → `qa/axe/` |
| `npm run plaid:sandbox-smoke` | Real Plaid Sandbox link + sync + re-sync check (needs Sandbox keys) |

First Playwright run only: `npx playwright install chromium`.

On first run the server creates `.env.local` (git-ignored) with a fresh `TOKEN_ENCRYPTION_KEY`.
The database is `data/finance.sqlite` (git-ignored).

## 2. Plaid keys (Sandbox → Production)

1. Create a Plaid account at <https://dashboard.plaid.com> and open **Developers → Keys**.
2. Copy `.env.example` to `.env.local` if it doesn’t exist yet, and set:

   ```ini
   PLAID_CLIENT_ID=your-client-id
   PLAID_SECRET=your-sandbox-secret
   PLAID_ENV=sandbox
   ```

3. Restart (`.\run.ps1`). The top bar now shows the sync status and **Accounts & Sync → Link
   account** is enabled. In Sandbox there is also **Add Sandbox bank**, which creates a test item
   (First Platypus Bank, `user_good` / `pass_good`) without the Link UI.
4. Verify end to end: `npm run plaid:sandbox-smoke` links a Sandbox item, syncs, re-syncs and
   fails if anything is duplicated.

**Production.** Set `PLAID_ENV=production` and your Production secret. Plaid’s Production access
for personal use has requirements you need to check yourself: Plaid reviews Production access
requests, may require a company profile and security questionnaire, and pricing/free tiers and
the products enabled (Transactions, Liabilities, Investments) depend on your plan. Read Plaid’s
current documentation on going to Production and their terms before connecting real accounts.
Some institutions may not support every product.

Access tokens are encrypted at rest with AES-256-GCM using `TOKEN_ENCRYPTION_KEY`. Keep
`.env.local` private; if you lose the key you must re-link. Tokens, account numbers and raw Plaid
responses are never logged or exported.

## 3. Linking accounts

- **Accounts & Sync → Link account** opens Plaid Link (the Link script loads from Plaid’s CDN only
  when you click). After linking, the institution syncs immediately; sync also runs on app start and
  from the refresh button in the top bar.
- Transactions use `/transactions/sync` with a saved cursor. Every page is pulled, then applied in a
  single database transaction, so a failure applies nothing and the next sync resumes from the last
  good cursor. A posted transaction replaces its pending version (keeping your category and notes).
- If an institution needs you to sign in again, it shows **Needs sign-in** with a **Re-link** button
  (Plaid Link update mode) and appears at the top of **Needs attention**.
- When a linked account’s last 4 matches a configured account in your household file, it picks up
  that account’s role and terms. If a **manual** account with the same last 4 exists, the manual one
  is excluded from totals immediately (never double-counted) and you’re prompted to retire it.

## 4. Manual accounts and terms

Use them for accounts Plaid can’t reach yet (401(k), auto loan, store cards) and for terms Plaid
doesn’t report (promo expiry, loan rates).

- **Accounts & Sync → Manual account** creates one. **Update** records a balance with an as-of
  date, an evidence note (“Nov statement screenshot”) and a confidence level — or marks the balance
  Unknown with a reason.
- **Details** on any account (linked or manual) lists its terms with provenance. Add a term (APR,
  minimum payment, due day, maturity…) with its evidence. When two sources disagree (e.g. a rate
  reported by Plaid vs. the loan disclosure), the account shows **Conflict** until you choose
  **Use this** on the correct value; the other stays on record as superseded.
- Staleness: linked and manual balances after 31 days, manual terms after 90 (Settings →
  Thresholds). Until then a balance counts as current but shows its date when it isn't today's.

### Your household file

`config/household.local.json` (git-ignored) holds your institutions and accounts (last 4 only),
paycheck split, debts and terms, fixed commitments, giving, goals and sinking funds. If it’s missing,
`config/household.example.json` (fake values) is used. It is configuration and starting terms, not
balances. The demo always uses the example file. Edit it in **Settings → Household configuration**
(validated against the schema) or in the file and click **Reload from file**.

To switch from the demo to your own data: **Settings → Data → Clear demo data**. This removes every
demo row and sets up your household file’s manual accounts, terms, goals and sinking funds; then link
accounts and enter manual balances.

## 5. Adding a merchant rule

“Always categorize X as Y”:

- From a transaction: open it (click, or select and press `e`) → **Always categorize this
  merchant** → pick a category → **Create rule**; or
- **Settings → Merchant rules**: choose *Contains* or *Is exactly*, type the merchant text, pick a
  category, **Add rule**.

Rules apply immediately to matching transactions and on every future sync and import. A category
you set by hand is never overwritten by a rule.

## 6. Import (fallback)

**Import** accepts CSV (with a column mapping you can save and reuse) and OFX/QFX. Every import is
previewed first; duplicates are detected by a stable hash (or OFX `FITID`), so importing the same
file twice adds nothing. Each import can be undone as a batch from the history list.

The preview also shows which dates the file covers. They default to its first and last transaction;
if a statement ran longer, set **Covers through** to its end date. Days between two files that neither
covers show as missing, so use the statement's own dates when you import month by month. Anything
outside the covered dates is shown as **Unknown**, never as `$0.00`.

It also accepts the **ChatGPT dashboard JSON export** (`schemaVersion` 1). One file updates balances,
account details, holdings, transactions and categories for every account it matches by last 4 digits.

- The newer date wins for balances and details. Values the file doesn't know change nothing.
- A category corrected in ChatGPT updates the app, unless you changed it in the app.
- Accounts that aren't in the app, or are linked to a bank, are listed and skipped.
- Undo reverses the whole file, newest file first, and keeps anything you changed since.

## 7. Backup and restore

- **Settings → Data → Download SQLite backup** downloads a complete copy of the database.
- **Restore from backup…** replaces all data with a backup file after confirmation. The current
  database is first saved next to it as `finance.sqlite.before-restore-<timestamp>`. If the restore
  works but the update that follows it fails, it is still reported as restored, with a warning. If
  the backup can't be put in place or opened, the current data is reopened (or put back from the
  safety copy) and the restore is reported as not done.
- **Export JSON / Transactions CSV / Accounts CSV** for use elsewhere (money is integer cents in
  JSON and decimal strings in CSV; Plaid tokens are never included).
- You can also stop the app and copy `data/finance.sqlite` yourself.

## 8. Architecture

```
src/shared   Pure TypeScript shared by server, web and tests (no I/O)
  money/       Cents brand: cents(), parseMoney(), arithmetic, formatting; basis points for rates
  dates/       Calendar dates as "YYYY-MM-DD"; "today" in America/Chicago
  finance/     decimal.js lives only here: half-even rounding, amortization, payoff, promo tracker
  domain/      Accounting rules: classification, transfer matching, paychecks, recurring,
               budgets, safe-to-spend, net worth, cash flow, weekly review + Markdown
  schemas/     Zod schemas for every API request/response, form and the household file
src/server   Hono on Node (127.0.0.1 only), better-sqlite3 + Drizzle with SQL migrations
  db/          schema.ts, migrations/, repo (rows → domain types)
  sync/        SyncProvider interface, PlaidProvider (official SDK), SyncService
  services/    One module per page; loads a Ledger and calls shared/domain
  import/      CSV / OFX / dashboard JSON parsing, dedupe, batches, undo
  seed/        Deterministic demo data (fixed RNG seed)
src/web      React 19 + Vite + Tailwind 4, shadcn-style components on Radix UI
  styles/      Design tokens (type scale, colors for both themes, 12-hue category palette)
  components/  Money/provenance rendering, KPI cards, charts, shell, command palette
  pages/       One file per page; TanStack Query; every response parsed with its Zod schema
```

Key rules, each enforced in code and covered by tests (see `tests/`):

- Money is integer cents behind a branded `Cents` type; the `money/no-float-money` ESLint rule
  rejects raw arithmetic on it outside `src/shared/money`. Rates are integer basis points.
- Interest is computed in decimal and rounded once, half-even, when posted.
- Unknown ≠ zero. Totals say what they exclude (“excludes 3 unknowns”).
- Transfers (incl. card and loan payments) are never income or spending; a payment and its
  counterparts are matched once, including one-to-many; refunds reduce their category; split parts
  sum exactly to the parent; irregular income is never extrapolated; margin is netted once.

The `SyncProvider` interface keeps Plaid out of the domain code; adding SimpleFIN means writing one
class.

## 9. Keyboard

`Ctrl+K` command palette (every page and common actions). Transactions: `/` search, `j`/`k` move,
`c` category, `e` edit, `x` select.

See `docs/PLAN.md`, `docs/ASSUMPTIONS.md` and `docs/DESIGN_QA.md` for the plan, the decisions made
and the visual QA log.
