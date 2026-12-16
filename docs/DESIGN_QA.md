# Design QA log

Method: `npm run qa:screens` captures all 14 pages at 1440×900 and 390×844, light and dark, with
demo data, plus the same matrix with an empty database (112 full-page screenshots in
`qa/screenshots/`). Each run fails on any browser console error or warning. Screenshots were
reviewed by eye against the checklist below; `npm run qa:axe` runs axe (WCAG 2.0/2.1 A + AA) on
every page in both themes; `npm run lint:design` checks spacing/type tokens in code.

Checklist: token type sizes only · tabular figures align · no truncation/overflow · consistent
padding · category colors match everywhere · contrast · consistent provenance badges · no unstyled
defaults · loading and empty states present.

## Pass 1 — first full capture (112 screenshots)

| # | Finding | Fix |
| --- | --- | --- |
| 1 | **Systemic:** badges and captions rendered at the parent’s font size (e.g. “Manual · as of Dec 1” at 20px on Debt cards). `tailwind-merge` didn’t know the custom tokens and dropped `text-caption` when a color class like `text-fg-2` followed. | `extendTailwindMerge` taught the type, color and radius tokens (`lib/cn.ts`). |
| 2 | Fixed sidebar background stopped at the viewport height on long pages. | Sidebar is now an in-flow column with a sticky inner panel. |
| 3 | Overview “Next 30 days” clipped by a max-height with a half-visible date at the bottom. | Removed the inner scroll; the list shows all 30 days. |
| 4 | Overview “Spending by category” showed a bar chart *and* a duplicate list. | One list: category chip, amount, and a bar in the category’s color. |
| 5 | Needs attention was an 11-item wall. | Top 6 by rank, then “Show N more (lower priority)”. |
| 6 | Transactions rows rendered unstyled (grid class built at runtime wasn’t generated). | Literal responsive grid classes. |
| 7 | Budgets: rollover switch and budget input overlapped “Last month”. | Wider action column; status badge shown on all sizes. |
| 8 | Investments: tabular figures didn’t line up between account tables. | `table-fixed` with a shared `colgroup`. |
| 9 | Net Worth: “$0.00” 1-month change for a 61-day-old manual balance (misleading); “Excludes” capitalized in one tile. | “—” when the value predates the window; consistent caption case. |
| 10 | Accounts: “Last synced Dec 14 … UTC” (wrong local day). | Shown in America/Chicago. |
| 11 | Car listed under a pseudo-institution “Owned”. | “Other assets”. |
| 12 | Goals: giving appeared as three separate essential lines. | Combined into one line (“Monthly, several gifts”). |
| 13 | Cash Flow Sankey: destination labels drawn off-canvas; hairline nodes unreadable. | Labels placed by side; groups under 3% merged into “Other spending”; more node padding. |
| 14 | Income series green collided with the Food/Groceries hue in stacked bars. | Income uses a neutral series color; the net line uses the accent. |
| 15 | Mobile: attention buttons squeezed text into a narrow column; 24px card padding too heavy; keyboard hints irrelevant on phones. | Buttons stack below the text; 16px card padding below 768px; hints hidden on mobile. |
| 16 | Empty database: Overview showed **$0.00 net worth** and “Nothing needs your attention”; Weekly Review showed $0.00 everywhere. Numbers implied knowledge we don’t have. | First-run state (“Nothing is tracked yet … it is simply unknown”) with three next steps; Review empty state; Budgets says “No budgets set”. |
| 17 | Weekly Review “typical week” used a median, which is ~half a paycheck with biweekly pay; the car appeared as a data-quality issue. | Average of 8 weeks; known unvalued assets excluded from data quality. |
| 18 | Debt cards started with $0.00 lines. | Ordered by balance; zero and unknown last. |
| 19 | Payday on the timeline showed “~+$2,474.32”. | Paychecks shown without the approximate marker. |

## Pass 2

| # | Finding | Fix |
| --- | --- | --- |
| 20 | Rent and giving showed “Ahead of pace” on the 13th (they’re paid on the 1st–3rd). | Pace applies to variable categories only; fixed bills show “Fixed bill”; the Overview pace marker is bill-aware. |
| 21 | Sankey “Debt payments” node used the same blue as Home & utilities. | Neutral node color. |
| 22 | Payoff strategy table wrapped “November 2028” on phones. | Compact month format and a minimum table width with horizontal scroll. |
| 23 | Settings: the 4th weekly-review field wrapped alone onto a new row. | 4-column grid on large screens. |
| 24 | Screenshots picked up rows created by the e2e flows (shared server). | E2E flows run against their own server. |
| 25 | Final pass: the new desktop status badge truncated “Subscriptions” and “Transportation” on Budgets. | Wider category column; re-captured and re-checked. |

Functional issue found during QA: after choosing a category with the mouse, focus stayed on the
select, so `j`/`k`/`c` stopped working and `c` triggered the select’s type-ahead. The table select
no longer returns focus on close, and shortcuts are ignored while a listbox is open (covered by an
e2e test).

## Accessibility (axe)

| Finding | Fix |
| --- | --- |
| `label-content-name-mismatch` (serious): command-palette button’s aria-label didn’t contain its visible text. | Removed the aria-label (visible text is the name), added `aria-keyshortcuts`. |
| `label-content-name-mismatch`: “Accept price” button labelled “Accept new price for …”. | Label now starts with the visible text. |
| `definition-list` (serious) on Debt, Goals, Investments: `dl` contained `div > div`. | `StatRow` renders `dt`/`dd`. |

Final: **0 serious or critical violations** across 14 pages × 2 themes.

## Final pass

All 112 screenshots re-captured after the fixes; no console errors or warnings; the checklist items
above re-checked on Overview, Transactions, Debt, Budgets, Cash Flow, Net Worth, Investments, Goals,
Accounts and Settings (both themes, both widths) and on the empty-database set. No further findings.

Known limitation: chart axis ticks in very narrow viewports skip some month labels by design
(Recharts `minTickGap`), never overlapping.

## Survey chart port · December 16, 2026

The port retains the two design passes from December 14. The earlier reserve examples used a different calculation. The current server reports the emergency gap separately. The held list now reflects only bills and planned set-asides.

| Check | Result |
| --- | --- |
| Light and dark, 1440 × 900 and 390 × 844 | Reviewed the demo and empty route matrices as contact sheets, with closer inspection of Overview and the synthetic JSON preview. This checks presentation in Chromium. It does not replace owner review. |
| Overview density | The demo safe share is 91.41%. The regions stack under the scale bar and the attention list requires scrolling. The owner approved scrolling to preserve the content. Six ranked items precede expansion. |
| Certainty and dates | The key distinguishes marks without relying on color. The old-cash example displays its date and missing-spending caveat. Balance ranges and account counts remain beside changes. Unknowns use words and hatching. |
| Grayscale | Checked both desktop themes. The tints are similar in brightness, but a gap, labels, amount marks and signs distinguish the regions. |
| Extra captures | Seven Overview states at both widths in both themes cover older cash, partial coverage, irregular flags, a shortfall, unknown cash, stale cash and a small share. A long account name and an in-memory JSON preview complete the 142 cases. |
| Corrective pass | Six new dark captures originally used the light theme. Set the theme before navigation, assert it on the document, and return to the top after expanding attention items. Recheck background pixels independently. |
| Accessibility | All 28 page and theme combinations passed the serious and critical axe threshold. Touch, keyboard and timeline interactions also have browser coverage. |

The capture suite checks browser errors and warnings and exercises overflow, but does not compare against stored image baselines. Visual acceptance is a separate owner decision.
