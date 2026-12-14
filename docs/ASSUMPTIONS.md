# Assumptions and decisions

Decisions made where the brief was ambiguous, with the reasoning. Grouped by area.

## Stack deviations

| Area | Decision | Why |
| --- | --- | --- |
| TypeScript | **6.0.3**, not 7.0.2 | `typescript-eslint` 8.75 (current) requires TypeScript `<6.1`. |
| TanStack Table | 9.3.1 (`useTable` + `rowSelectionFeature`) | Current major; the v9 API differs from v8. Sorting/filtering run on the server, so the table owns row identity and selection. |
| Plaid SDK | `plaid` 52.2 new client (`PlaidClient`, `client.transactions.sync`, …) | v51+ replaced `PlaidApi`; the legacy client remains at `plaid/legacy`, but the new one is the supported path. |
| Dev server | `node --watch --import tsx` instead of `tsx watch` | On this machine `tsx watch` stalled (never started) when run under `concurrently`; plain `node --watch` with the tsx loader works and is equally boring. |
| Port variable | `API_PORT` (default 5174), not `PORT` | Tooling (preview servers, some shells) injects `PORT`, which collided with Vite. |
| `.npmrc` `ignore-scripts=true` | Required | `better-sqlite3` 13 ships prebuilt binaries (`prebuilds/win32-x64.node`), but npm runs an implicit `node-gyp rebuild` when a package has `binding.gyp`, which needs Visual Studio. Verified: a clean `npm ci` with this setting needs no build tools; no other dependency needs an install script. |
| shadcn/ui | Components written in the shadcn style on Radix primitives (`components/ui`) | shadcn is copy-in source, not a package; restyled to the token system. |
| Sankey | Recharts `Sankey`, kept | Made legible by a 3-layer layout (sources → Available → destinations), labels placed by side, and groups under 3% merged into “Other spending”. |
| Category bars on Overview | HTML bars, not Recharts | Cleaner, accessible, and shows chip + amount on one line; still the same category colors. |

## Money, rounding, dates

- Amounts are signed integer cents; **positive = money into the account**. Liability balances are stored as a **positive amount owed**.
- Interest: `APR/12` monthly rate in decimal.js, posted with **half-even** rounding (`roundHalfEvenToCents`), once per posting.
- **Required promo payment rounds UP** to the next cent (`divideCentsCeil`). Rounding down would leave a few cents unpaid at expiry. This is the one deliberate exception to half-even, and it is integer math, not interest math.
- Averages of cents use integer half-even rounding. KPI count-up animation uses a display-only interpolation helper; the final value is always the exact amount.
- Plaid returns JSON floats in dollars; they are converted once at the boundary with decimal.js (`dollarsToCents`, half-even).
- **Rates display with their contracted two decimals** (27.99%), because rounding an APR to one decimal would misstate it. All other percentages (shares, progress, changes) show one decimal.
- “Today” is computed in America/Chicago. `FINANCE_TODAY` pins it (demos, screenshots, tests).
- Holding quantities and prices are decimal strings, never floats.

## Provenance and staleness

- Linked balances use the provider’s figure as-is (`asOf` = sync date). Pending transactions never alter a stored balance (invariant 7); they **do** count as month-to-date spending, and the KPI says how much is pending.
- Stale values are included in totals but counted (“includes 1 stale”); unknowns are excluded and counted.
- A derived figure is unknown if any input is unknown and stale if any input is stale.
- Change columns on Net Worth show “—” when the current value was recorded before the comparison window (a 61-day-old manual balance has no meaningful 1-month change).
- Demo “linked” accounts carry `source: plaid` (so they show no badge, like real linked accounts) under a `demo` institution.

## Accounting rules

- **Transfers**: a matched pair/group, or any transaction in a transfer category (Transfer, Card payment, Loan payment), is neither income nor spending. Auto-matching requires opposite signs, different own accounts, totals equal to the cent, dates within 5 days, and **every leg** looking like a transfer (transfer category or transfer-like text). The stricter “every leg” rule was added after a test showed a same-amount grocery purchase could pair with a loan credit. One-to-many groups are searched up to 4 counterparts in one account. Manual matching (Transactions → select → Match as transfer) requires legs that net to exactly $0.00.
- **Loan payments**: the cash-side debit is a transfer; interest appears as an *Interest & fees* expense when the servicer reports it (linked loans post an interest charge). For manual loans the split is unknown, so nothing is invented.
- **Uncategorized** outflows count as spending (so totals are never understated); uncategorized inflows are *not* treated as income.
- **Splits**: children must sum exactly to the parent (checked in the UI and the API); reporting uses the children, balances use the parent.
- **Paycheck recognition**: payroll-pattern deposits within one day where the fixed leg equals the configured split ($1,750.00 → savings) and the remainder leg is within ±15% of the expected remainder (allows raises/benefit changes). Payroll deposits that aren’t part of a recognized paycheck are **irregular** and excluded from typical income. Next payday = last recognized paycheck + 14 days × n, the first date **strictly after today**.
- **Manual → linked merge**: on link, an account whose last 4 and side match a manual account supersedes it immediately (excluded from totals), its manual terms move to the linked account, and a prompt offers *Retire manual copy* or *Not the same account*.
- **Margin**: negative brokerage cash is margin, already inside brokerage equity. Net worth always uses the account balance; the gross view splits it into gross holdings + a margin liability with the same net. Margin is **excluded from the Debt KPI** (with the amount in its tooltip) and shown as a debt card only in the gross view.
- **Crypto** never counts toward cash, Safe to spend or the emergency reserve.

## Safe to spend

`cash in Safe-to-spend accounts − unpaid obligations due from today until (not including) next payday − sinking-fund reserves accrued to date − the emergency-reserve shortfall`.

- **Emergency reserve**: the brief says “minus the emergency reserve target”. Subtracting the full target from checking + savings would double-count money already sitting in the dedicated Emergency Fund account, so only the **unfunded part** (target − dedicated reserve balances) is held back. The hover math shows both numbers. A Settings switch turns this line off.
- Obligations come from fixed commitments, giving gifts and card payment due dates. An occurrence counts as paid when a matching outflow appears within 10 days before its due date.
- **A monthly commitment with no known due day** (e.g. a loan or utility bill) is counted as owed this month until a matching payment appears — conservative.
- Card payment amount: the planned promo payment for a promo card; the statement balance for a card paid in full; otherwise the minimum.
- A sinking fund whose bill is itself due before payday isn’t reserved twice.
- Any unknown input (a pool balance, the reserve target, a reserve account balance, or payday) makes the result **Unknown**.

## Essential expenses and goals

- Essential monthly = essential fixed commitments at their monthly equivalent (rent, loan payments, giving, utilities, monthly insurance reserve) + the 3-full-month average of essential variable categories not already covered by a commitment (groceries, transportation, health). Giving is treated as essential because it is a non-negotiable priority.
- Emergency target = 2 × essential monthly; “strong” = 4 ×.
- Sinking funds without a linked account are assumed set aside in cash at the monthly accrual (target ÷ months from cycle start to due date); that accrued amount is held back from Safe to spend.
- Goal pace for account-backed goals = change over the last 90 days ÷ 3.

## Promo tracker

- Due dates counted are those **strictly after today** and on/before expiry. A due date that is today is not counted (if unpaid, the required payment is slightly higher — the safe direction). The worked example (today 2026-12-13, due on the 3rd, ends 2027-10-08) gives 10 payments and $880.00/month, as tested.
- When only the card total is known, the promo portion is **inferred** as the balance minus purchases since the last statement (or the last 30 days), capped at original transfer + fee, and shown with a dotted underline and explanation.
- Status uses the **effective paydown** = recent average payment − recent average new purchases (last 3 full months after the promo started), because under the CARD Act payments above the minimum generally go to the higher-APR purchase balance first. *On track*: projected balance at expiry is $0; *At risk*: shortfall ≤ one required payment; *Will miss*: larger shortfall; *Expired* after the end date.
- **Unknown due day**: a due day taken from an assumption is recorded with confidence *inferred*, and the UI flags it.

## Debt planner

- Constant monthly budget (sum of minimums + extra); a paid-off debt’s minimum rolls to the next target. Avalanche = highest current rate first; snowball = smallest balance first; custom = your order. Rates are re-evaluated monthly, so a promo balance jumps to its post-promo rate after expiry.
- Unknown post-promo APR: the planner uses an explicit **assumed 24.99%** (editable, labelled as an assumption) and never shows it as the real rate. A promo card is split into “(promo)” and “(purchases)” balances; the purchase APR, if unknown, uses the same assumption.
- A rate **conflict** is modelled at the **higher** of the conflicting rates (conservative) and labelled.
- Cards paid in full (no interest charges and at least two payments in the last 100 days) and margin are excluded from the planner, with reasons listed.

## Recurring

- Monthly 25–35 days, biweekly 12–17, quarterly 80–100, semiannual 170–195, annual 350–380, with ≥75% of intervals within tolerance; amounts within ±10% for ≥80% of charges.
- *Usage-dependent*: regular monthly cadence, amounts within ±60%, ≥4 charges. *On/off*: fixed amount, intervals that are whole months with at least one skipped month.
- *Stopped*: no charge for 1.5× the cadence (75 days for on/off); annualized cost becomes $0.
- A price increase (> $0.50 and > 1%) is flagged until accepted. A series first seen in the last 60 days and not yet confirmed is “new”.
- Interest charges and giving are excluded (they have their own pages).

## Budgets, Overview and Weekly Review

- Pace applies to **variable** categories only. Fixed bills (categories with a monthly commitment, and loan interest) are paid on a date, so they show “Fixed bill” instead of a pace marker and never appear as “ahead of pace”. The Overview pace marker = fixed bills as paid + variable budgets spread evenly.
- Needs-attention budget items skip Giving (never a cut candidate) and fixed bills unless actually over budget.
- The review week ends on the most recent week-end day **including today** (Sunday for a Monday start). On a Saturday this is the previous full week, as specified.
- “Typical week” = **average** of the 8 prior weeks (irregular income excluded). A median was misleading with biweekly pay (half the weeks have $0 income).
- Detailed variant is suggested when spending differs from typical by ≥25%, any balance moves ≥$1,000, debt moves ≥$500, or a high-severity item (re-link, promo off pace) exists. All thresholds are in Settings.
- Next actions are the top three attention items (with fallbacks); checking all three completes the review and saves balances as next week’s baseline.

## Giving

- Gross income isn’t in the household file, so “% of gross” is shown as unknown rather than estimated. % of net = year-to-date giving ÷ year-to-date income.

## Household file conventions

- A rate the user knows the provider reports, but this app did not retrieve, is stored as a manual term with confidence *conditional*. After linking, the provider's own value is added with source *plaid*. Any conflict shows until one value is picked.
- A maturity known only to the month is stored as text rather than inventing a day.
- A sinking fund with an unknown due date shows "due date not set" instead of accruing against a guess.
- Accounts whose balance isn't known are created as manual accounts with **Unknown** balances; known assets without a value are listed but excluded from net worth.

## Demo data

- Generated relative to “today” (so it always looks current) from `household.example.json` with dates shifted; RNG seed `0x5EED2026`; transaction ids are deterministic. Running the seed twice on the same day produces identical data (tested).
- Demo includes every edge case in the brief; the promo card is deliberately off pace so the tracker and attention list show something actionable.
- Loading demo data is refused once real (linked or imported) data exists, so the two never mix.

## Dashboard JSON import

A ChatGPT dashboard export (`schemaVersion` 1, USD, dated today or earlier) can be imported again and again. It is refused while demo data is loaded.

- **Accounts** match on last 4 digits and asset/debt side, or on institution name when there are no last 4. Accounts that are missing from the app, ambiguous, bank-linked, merged, retired or marked inactive in the file are skipped with a reason.
- **Balances and details**: the newer date wins. On the same day, a value typed in the app wins. A null in the file changes nothing. A conflict the app is already showing is left for the user to settle.
- **As-of dates**: the file records when a balance was retrieved, not the bank's own date, so retrieved balances are *conditional* as of the snapshot date. Balances ChatGPT maintains by hand are copied into every export, so an unchanged repeat keeps its old date instead of looking freshly confirmed.
- **Repeats aren't news**: each import stores what the file said. A detail or hand-kept balance that only repeats the last file never replaces one changed in the app since.
- **Transactions**: posted only, never deleted. IDs may change between exports, so anything not matched by ID is paired one-for-one on account, date and amount. If a known ID now has a different date or amount, the app keeps its copy and warns.
- **Categories**: the file's category is applied only when the file changed its answer and the category wasn't changed in the app. `file_category_id` on a transaction is the category the last file gave. Choosing a category in the app clears it, which is how the import knows to leave that transaction alone. A merchant rule, split or manual transfer match counts as the user's choice too.
- **Holdings** are replaced per account when the file lists any. An account that now lists none keeps what it had, with a warning.
- **Older files** (dated before the newest one imported) only add missing transactions and balance history.
- **Undo** is newest-first, because each file is compared against what the one before it wrote. It puts a value back only if it is still the one the import wrote.
- Recurring costs, investment trades, notes and the file's date coverage are not imported.

## UI

- Theme preference lives in `localStorage` so it applies before first paint (no flash). The `theme` field in stored settings is not used.
- Category palette: 12 hues for spending categories plus two neutrals (Interest & fees, Other). Income/transfer categories use the neutral text color. The income chart series is a neutral (not green) so it never collides with the Groceries/Food hue; the net line uses the accent.
- Tables collapse to stacked rows below 768px; the sidebar becomes a drawer.
- In empty mode (no accounts) the Overview and Weekly Review show a first-run state instead of `$0.00` totals.

## Out of scope / not verified here

- A **real Plaid Sandbox run was not possible** in this environment (no keys). The Plaid client is typed against the official SDK, sync logic is tested with Sandbox-shaped fixtures, and `npm run plaid:sandbox-smoke` performs the live end-to-end check once keys are present.
- Production Plaid access requirements are for you to confirm with Plaid (see README).
