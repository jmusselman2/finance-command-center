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
- **A rough monthly snapshot is the goal** (decided 2026-12-15). A balance counts as current for 31 days by default, linked or manual (Settings → Staleness; previously 3 and 30). Anything not from today still says when it is from: linked and imported balances show “Linked · as of Nov 20”, manual ones “Manual · as of …”, Overview totals “Balances from … to …”, and Net Worth changes “to Nov 23”. Older than the cutoff, a balance is stale. Saved settings are kept; only the defaults changed.
- Stale values are included in totals but counted (“includes 1 stale”); unknowns are excluded and counted.
- A derived figure is unknown if any input is unknown and stale if any input is stale.
- Change columns on Net Worth show “—” when the current value was recorded before the comparison window (a 61-day-old manual balance has no meaningful 1-month change).
- Demo “linked” accounts carry `source: plaid` (so they show no badge, like real linked accounts) under a `demo` institution.

## Missing and old transactions

A month without data must never look like a month without spending.

- **Coverage.** Each account has a window of dates its transactions cover. Linked: from the institution's first transaction to its last successful sync. Imported: the dates the file covers, which default to its first and last transaction and can be changed in the import preview. They can be widened, never narrowed: dates that would leave out some of the file's own transactions are widened to include them. They never reach past today, even when the file lists a scheduled payment dated later. Older imports without recorded dates use the span of every account imported from the same file at the same time.
- **Display rule** (checking, savings, cash, cards and lines together). *Complete*: show everything. *Partial*: show amounts with their limit, but no pace or comparison, and no verdict except **over**: when the spending already seen is more than what's available (the budget plus any rollover), it is over (only a refund in the days not covered could change that). Overview, the Budgets page and the weekly review all compare with what's available, and the weekly review labels such an overage “in the dates covered”. Overview's month verdict uses the same budget lines as the Budgets page: it adds up the budgets shown there and compares them only with spending in those budgeted categories, so spending with no budget never makes the month “over” or “ahead of pace”. The Budgets page header and the weekly review do the same: they show spending in budgeted categories against the budget, and the total for all categories beside it when it differs. *None*: Unknown, with the reason. Amounts are `null` in the API, never 0. A covered period with no transactions is a real `$0.00`.
- A **rollover budget** whose earlier months aren't fully covered has an unknown amount available and no verdict, because unseen spending must not look unspent.
- A window that ends within 3 days of today counts as current (the normal wait between syncs). This is fixed and separate from the balance cutoff, though the Overview alert “Transactions stop at …” stays low priority until the transactions are more than the cutoff (31 days by default) behind, then becomes high priority: a month-old balance is still roughly right, but a month of missing transactions would read as a month of no spending. A month whose transactions stop partway still shows its spending as a number, labelled with the dates it covers, with no pace and no verdict except a proven overage.
- **Gaps**: days inside a window that no sync or import covers are missing data. Stretches that touch or overlap are continuous. A period containing a gap is partial and its note names the days; periods on either side keep their own status.
  - CSV and OFX files cover their first to last transaction by default, so quiet days between two monthly files read as a gap. Set *Covers from* and *Covers through* to the statement dates to close it; importing the same file again with wider dates works too. Covered dates can widen a file's own dates, never narrow them, and can't run past today. Dates an earlier import of the account already covers are not recorded again.
  - A manual account and the linked account that replaced it are joined even when their dates don't meet, with the days between them as a gap.
  - A recurring bill isn't called late, stopped or new on the strength of days nobody saw.
- **A newly opened account** makes earlier months partial, because the app can't tell a new account from missing history. Add an *Originated* date under the account's terms to say it was new. After a merge the date moves to the linked account and still applies to the combined history. Retired accounts aren't missing later months.
- "Given in full" and a payment that was seen are shown even when coverage is partial: more data can't undo them.
- **Changes over time** compare only balances recorded on both sides of the start date. An old balance carried forward is an unknown change, not zero, and a newly added account is not a gain. Charts end at the last recorded balance. A linked account's changes, on Overview and in the Net Worth table, continue from the balances of the manual copy it replaced.
- Accounts that are and stay at $0 are no evidence about the rest: re-checking only them gives no change, no fresher date and no longer chart line.
- **Paydays** follow the usual rhythm when the last paycheck landed a day or so off (a bank holiday). Two in a row on a new day move the schedule.
- **Payments**: not seeing a payment means "unpaid" only if the paying account is covered for the whole payment window; otherwise the app says it can't tell.
- A **derived** figure is as certain as its weakest input and as old as its oldest.
- **After linking an account**, its manual copy counts only up to the bank's first transaction. Nothing is deleted, and "Not the same account" restores it.

## Accounting rules

- **Transfers**: a matched pair/group, or any transaction in a transfer category (Transfer, Card payment, Loan payment), is neither income nor spending. Auto-matching requires opposite signs, different own accounts, totals equal to the cent, dates within 5 days, and **every leg** looking like a transfer (transfer category or transfer-like text). The stricter “every leg” rule was added after a test showed a same-amount grocery purchase could pair with a loan credit. One-to-many groups are searched up to 4 counterparts in one account. Manual matching (Transactions → select → Match as transfer) requires legs that net to exactly $0.00. Unmatching records the legs as *not a transfer pair*; automatic matching never pairs them again, and matching them by hand clears that. The pair is remembered by the bank's transaction id or the imported file row, not the app's row id, so it holds after undoing an import and importing the same file again. A transaction entered by hand, or a split part, has neither, so its rejection lasts only as long as that row and is deleted with it (re-splitting, unsplitting, undoing the import). Automatic rules run after every sync and import, and at startup only once after the rules change.
- **Loan payments**: the cash-side debit is a transfer; interest appears as an *Interest & fees* expense when the servicer reports it (linked loans post an interest charge). For manual loans the split is unknown, so nothing is invented.
- **Uncategorized** outflows count as spending (so totals are never understated); uncategorized inflows are *not* treated as income.
- **Splits**: children must sum exactly to the parent (checked in the UI and the API); reporting uses the children, balances use the parent.
- **Paycheck recognition**: payroll-pattern deposits within three days of each other (banks split them around holidays) where the fixed leg equals the configured split ($1,750.00 → savings) and the remainder leg is within ±15% of the expected remainder (allows raises/benefit changes). Payroll deposits that aren’t part of a recognized paycheck are **irregular** and excluded from typical income. A flag the user set or cleared is never recomputed. Flags that existed before the app recorded who set them are kept as the user’s, but listed on Overview (“irregular-income flags to check”) until each one is kept or marked as regular income, since some may have been automatic. Next payday = the last recognized paycheck’s scheduled date + 14 days × n, the first date **strictly after today**. The scheduled date is the paycheck’s own date, unless it landed a day or so off the usual rhythm (a holiday or weekend), in which case it is the usual date; two in a row on a new day move the schedule (see *Paydays* above).
- **Manual → linked merge**: on link, an account whose last 4 and side match a manual account supersedes it immediately (excluded from totals), its manual terms move to the linked account, and a prompt offers *Retire manual copy* or *Not the same account*.
- **Margin**: negative brokerage cash is margin, already inside brokerage equity. Net worth always uses the account balance; the gross view splits it into gross holdings + a margin liability with the same net. Margin is **excluded from the Debt KPI** (with the amount in its tooltip) and shown as a debt card only in the gross view.
- **Crypto** never counts toward cash, Safe to spend or the emergency reserve.

## Safe to spend

`cash in Safe-to-spend accounts − unpaid obligations due from today until (not including) next payday − planned sinking-fund set-asides to date`.

Whenever the cash balance isn't from today, the note says so (“Cash as of Nov 23. Spending since then isn’t included.”), adding “older than the staleness setting” once any cash balance is past its own setting (linked or manual). When the cash is old, or the cash accounts' transactions don't reach today, it is **still a number**, dated by the oldest cash balance ("Cash as of Nov 23") and as certain as its weakest input. A note says what it can't account for: spending since that date isn't included, and bills that can't be confirmed as paid are still subtracted, so it errs low rather than high. Chosen on 2026-12-15 over showing Unknown, because with imported data that would be most days.

- **Emergency reserve**: the gap between the target and the dedicated reserve accounts is shown beside the figure and **never subtracted**. Changed on purpose: subtracting it turned healthy cash into a large negative number that read as overdrawn. A Settings switch hides the line.
- Obligations come from fixed commitments, giving gifts and card payment due dates. An occurrence counts as paid when a matching outflow appears within 10 days before its due date.
- **A monthly commitment with no known due day** (e.g. a loan or utility bill) is counted as owed this month until a matching payment appears — conservative.
- Card payment amount: the planned promo payment for a promo card; the statement balance for a card paid in full; otherwise the minimum.
- A sinking fund whose bill is itself due before payday isn’t reserved twice.
- Any unknown input (a pool balance, the reserve target, a reserve account balance, or payday) makes the result **Unknown**.

## Essential expenses and goals

- Essential monthly = essential fixed commitments at their monthly equivalent (rent, loan payments, giving, utilities, monthly insurance reserve) + the average of essential variable categories not already covered by a commitment (groceries, transportation, health). Giving is treated as essential because it is a non-negotiable priority.
- Emergency target = 2 × essential monthly; “strong” = 4 ×.
- Sinking funds without a linked account show a *plan*, labelled “Assumed, not verified”, never “On track”. Their planned amount is treated as set aside in cash at the monthly accrual (target ÷ months from cycle start to due date); that accrued amount is held back from Safe to spend.
- Goal pace for account-backed goals = change over the last 90 days ÷ 3.

## Promo tracker

- Due dates counted are those **strictly after today** and on/before expiry. A due date that is today is not counted (if unpaid, the required payment is slightly higher — the safe direction). The worked example (today 2026-12-13, due on the 3rd, ends 2027-10-08) gives 10 payments and $880.00/month, as tested.
- When only the card total is known, the promo portion is **inferred** as the balance minus purchases since the last statement (or the last 30 days), capped at original transfer + fee, and shown with a dotted underline and explanation.
- Status uses the **effective paydown** = recent average payment − recent average new purchases (up to 3 fully covered months after the promo started; fewer than 2 gives no verdict), because under the CARD Act payments above the minimum generally go to the higher-APR purchase balance first. *On track*: projected balance at expiry is $0; *At risk*: shortfall ≤ one required payment; *Will miss*: larger shortfall; *Expired* after the end date.
- **Unknown due day**: a due day taken from an assumption is recorded with confidence *inferred*, and the UI flags it.

## Debt planner

- Constant monthly budget (sum of minimums + extra); a paid-off debt’s minimum rolls to the next target. Avalanche = highest current rate first; snowball = smallest balance first; custom = your order. Rates are re-evaluated monthly, so a promo balance jumps to its post-promo rate after expiry.
- Unknown post-promo APR: the planner uses an explicit **assumed 24.99%** (editable, labelled as an assumption) and never shows it as the real rate. A promo card is split into “(promo)” and “(purchases)” balances; the purchase APR, if unknown, uses the same assumption.
- A rate **conflict** is modelled at the **higher** of the conflicting rates (conservative) and labelled.
- Cards paid in full (no interest charges and at least two payments in the last 100 days) and margin are excluded from the planner, with reasons listed. If a debt is left out because information is missing, results are labelled “Included debts paid off”, never “Debt-free”.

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
- **Debt change** in the weekly review counts a debt with no balance recorded since the start of the week as unchanged while its balance is within the staleness cutoff (31 days by default), and names it with its date (“carried forward”). A debt last recorded at $0 is taken to still be $0. If no debt was updated this week, the change is $0.00 with every debt listed as carried forward, not unknown. If any debt that owes something is older than the cutoff, the change is unknown and those debts are named.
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
- **Date coverage**: each account counts as covered from its first to its last transaction in the file, widened to the file's `dataCoverage` dates for the accounts it lists. If a file leaves days that neither it nor the app covers, the preview warns, and those days show as missing once it's imported.
- Recurring costs, investment trades and notes are not imported.

## UI

- Theme preference lives in `localStorage` so it applies before first paint (no flash). The `theme` field in stored settings is not used.
- The weakest quality determines the mark under a figure. In order, these are unknown (hatched gap), conflicting rate (warning and words), stale (dashes), inferred or conditional (dots), entered (solid), worked out (double) and linked or imported (plain). Missing provenance on a known target counts as entered. Tooltips and screen-reader labels explain the marks.
- Conditional inputs count toward `inferredCount` in totals, including Weekly Review. This changes the uncertainty label without changing cents. Excluded unknowns are named separately. A zero total with exclusions reads “Unknown” because the response cannot establish a known zero. Staleness takes precedence over inference.
- Current balances can still be weeks old. Keep older linked and imported dates visible when today is available, preserve entered dates and stale ages, and never guess today's date while metadata loads.
- Emergency reserve progress is a reference beside safe to spend. Only obligations and planned sinking-fund set-asides belong in held cash. Preserve the server cash caveat. Estimated bills depend on the shared `About, ` prefix, so rendering tests start from the server calculation.
- At 1280 px and wider, a 55–80% safe share and an amount of at most 11 characters allow proportional columns. Other splits use a scale bar and stacked text. Keeping the full calculation and notes takes priority over fitting two alerts above the fold.
- Bahnschrift uses the Windows system installation with DIN Alternate, Segoe UI and sans-serif fallbacks. No bundled or remote font is needed. The body uses 15 px text while the 14 px root preserves spacing.
- Magenta is the single alarm color for actions, errors, deletion and overages. Negative amounts use a true minus. Category colors are limited to comparison charts and the Settings picker. Other icons are neutral. Overview category bars share the accent.
- Keep uncertainty lines distinct from decoration. Separate sections by space, use alternating table tints, and avoid animating amounts through incorrect values. Paychecks are estimated events, so the timeline uses dotted bars.
- Tables collapse to stacked rows below 768px; the sidebar becomes a drawer.
- In empty mode (no accounts) the Overview and Weekly Review show a first-run state instead of `$0.00` totals.

## Out of scope / not verified here

- A **real Plaid Sandbox run was not possible** in this environment (no keys). The Plaid client is typed against the official SDK, sync logic is tested with Sandbox-shaped fixtures, and `npm run plaid:sandbox-smoke` performs the live end-to-end check once keys are present.
- Production Plaid access requirements are for you to confirm with Plaid (see README).
