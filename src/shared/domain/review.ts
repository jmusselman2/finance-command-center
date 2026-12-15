/**
 * Weekly review window and Markdown export.
 */
import { addDays, dayOfWeek, formatLongDate, formatMonthKeyLong, formatShortDate, parts, type CalendarDate } from '../dates/calendar';
import { formatMoney, type Cents } from '../money/cents';
import type { WeeklyReview } from '../schemas/api';
import type { Figure, Total } from '../schemas/primitives';

/**
 * The review week ends on the most recent day that closes a week (Sunday when weeks start on
 * Monday) — today counts if it is that day — and starts six days earlier.
 * weekStartDay: 0 = Sunday … 6 = Saturday.
 */
export function reviewWindow(today: CalendarDate, weekStartDay: number): { start: CalendarDate; end: CalendarDate } {
  const weekEndDay = (weekStartDay + 6) % 7;
  let end = today;
  while (dayOfWeek(end) !== weekEndDay) end = addDays(end, -1);
  return { start: addDays(end, -6), end };
}

export function formatWeekRange(start: CalendarDate, end: CalendarDate): string {
  const a = parts(start);
  const b = parts(end);
  if (a.year !== b.year) return `${formatLongDate(start)} – ${formatLongDate(end)}`;
  if (a.month === b.month) return `${formatShortDate(start)}–${b.day}, ${b.year}`;
  return `${formatShortDate(start)} – ${formatShortDate(end)}, ${b.year}`;
}

/** Provenance tag for a figure, in the style of the written report. */
export function provenanceTag(figure: Figure): string {
  if (figure.status === 'unknown' || figure.cents === null) return `[unknown${figure.explanation ? `: ${figure.explanation}` : ''}]`;
  const p = figure.provenance;
  if (figure.status === 'stale') {
    const base = p?.source === 'manual' ? 'manual' : p?.source === 'plaid' ? 'linked' : (p?.source ?? 'value');
    return `[${base}, stale ${figure.staleDays ?? 0} days]`;
  }
  if (p?.confidence === 'inferred') return '[inferred]';
  switch (p?.source) {
    case 'plaid':
      return '[linked]';
    case 'manual':
      return `[manual, as of ${formatShortDate(p.asOf)}]`;
    case 'import':
      return '[imported]';
    case 'derived':
      return '[derived]';
    default:
      return '[derived]';
  }
}

export function figureText(figure: Figure): string {
  return figure.cents === null ? `Unknown ${provenanceTag(figure)}` : `${formatMoney(figure.cents)} ${provenanceTag(figure)}`;
}

function totalText(total: Total): string {
  const parts: string[] = [];
  if (total.unknownCount > 0) parts.push(`excludes ${total.unknownCount} unknown${total.unknownCount === 1 ? '' : 's'}`);
  if (total.staleCount > 0) parts.push(`includes ${total.staleCount} stale`);
  if (total.inferredCount > 0) parts.push(`includes ${total.inferredCount} inferred`);
  return `${formatMoney(total.cents)} [derived]${parts.length > 0 ? ` (${parts.join('; ')})` : ''}`;
}

function signed(amount: Cents | null): string {
  return amount === null ? 'n/a' : formatMoney(amount, { signed: true });
}

/** Both balances are known, but nothing was recorded after the baseline, so the change is unknown. */
export function isNotUpdated(row: WeeklyReview['balanceChanges'][number]): boolean {
  return row.change === null && row.before.cents !== null && row.after.cents !== null;
}

export interface ReviewNames {
  categories: Record<string, string>;
  accounts: Record<string, string>;
}

export function buildReviewMarkdown(review: WeeklyReview, names: ReviewNames, variant: 'standard' | 'detailed'): string {
  const lines: string[] = [];
  const typical = (amount: Cents | null) => (amount === null ? 'no typical week yet' : `typical week ${formatMoney(amount)} [derived]`);
  const limited = review.coverage.status === 'partial' ? `; ${review.coverage.note ?? 'incomplete'}` : '';
  /** A total from transactions: unknown when no data covers the week, and labelled with its source. */
  const flow = (amount: Cents | null, suffix = '') => (amount === null ? `Unknown [unknown: ${review.coverage.note ?? 'no data'}]` : `${formatMoney(amount)}${suffix}`);
  const tag = review.moneySource ? ` [${review.moneySource}${limited}]` : '';

  lines.push(`# Weekly review — ${formatWeekRange(review.weekStart, review.weekEnd)}`);
  lines.push('');
  lines.push(`_Generated ${formatLongDate(review.generatedOn)}${variant === 'detailed' ? ' · Detailed' : ''}. Labels: [linked] [manual] [stale] [derived] [inferred] [unknown]._`);
  if (variant === 'detailed' && review.significantReasons.length > 0) {
    lines.push('');
    lines.push(`**Why detailed:** ${review.significantReasons.join('; ')}.`);
  }
  lines.push('');
  lines.push('## Summary');
  lines.push(`- Money in: ${flow(review.moneyIn, tag)} (${typical(review.typicalIn)})`);
  if (review.irregularIn > 0) lines.push(`  - Includes irregular income of ${formatMoney(review.irregularIn)}; not extrapolated.`);
  lines.push(`- Spending: ${flow(review.moneyOut, tag)} (${typical(review.typicalOut)})`);
  lines.push(`- Transfers between own accounts: ${flow(review.transfersOut)} (not spending)`);
  lines.push(`- Loan payments: ${flow(review.loanPayments)} (transfers to loan accounts; not spending)`);
  lines.push(`- Tracked net worth: ${totalText(review.netWorth)}`);
  lines.push('');
  lines.push('## Top spends');
  if (review.coverage.status === 'none') lines.push(`- Unknown. ${review.coverage.note ?? ''}`.trimEnd());
  else if (review.topSpends.length === 0) lines.push('- None this week.');
  else {
    lines.push('| Date | Merchant | Category | Amount |');
    lines.push('| --- | --- | --- | ---: |');
    for (const spend of review.topSpends) {
      lines.push(`| ${formatShortDate(spend.date)} | ${spend.merchant} | ${spend.categoryId ? (names.categories[spend.categoryId] ?? spend.categoryId) : 'Uncategorized'} | ${formatMoney(spend.amount)} |`);
    }
  }
  lines.push('');
  lines.push(`## Budget — ${formatMonthKeyLong(review.budget.month)}`);
  const budgetLimit = review.budget.coverage.status === 'partial' ? ` (${review.budget.coverage.note ?? 'incomplete'})` : '';
  if (review.budget.spent === null) {
    lines.push(`- Spent: Unknown [unknown: ${review.budget.coverage.note ?? 'no data'}]; ${review.budget.budget === null ? 'no budget set' : `budget ${formatMoney(review.budget.budget)}`}.`);
  } else if (review.budget.budget === null) {
    lines.push(`- Spent ${formatMoney(review.budget.spent)} [${review.moneySource ?? 'imported'}]${budgetLimit}; no budget set.`);
  } else {
    // Only spending in budgeted categories is measured against the budget; the rest is said separately.
    const measured = review.budget.budgetedSpent ?? review.budget.spent;
    const rest = measured === review.budget.spent ? '' : ` (${formatMoney(review.budget.spent)} in all categories)`;
    lines.push(`- Spent ${formatMoney(measured)} of ${formatMoney(review.budget.budget)} in budgeted categories [derived]${rest}${budgetLimit}.`);
  }
  // In a partly covered month the spending seen already proves the overage, but it isn't the month's total.
  const overLabel = review.budget.coverage.status === 'complete' ? 'Over' : 'Over in the dates covered';
  for (const over of review.budget.overCategories) {
    lines.push(`- ${overLabel}: ${names.categories[over.categoryId] ?? over.categoryId} ${formatMoney(over.spent)} of ${formatMoney(over.available)}.`);
  }
  lines.push('');
  lines.push('## Debt');
  const carried = review.debt.carriedForward.length > 0 ? ` (carried forward: ${review.debt.carriedForward.join(', ')})` : '';
  const debtChange = review.debt.tooOld.length > 0 ? `unknown: too old to carry forward: ${review.debt.tooOld.join(', ')}` : `${signed(review.debt.change)}${review.debt.change === null ? '' : carried}`;
  lines.push(`- Non-mortgage debt: ${totalText(review.debt.total)}; change since last review ${debtChange}.`);
  if (review.debt.promo) {
    lines.push(`- Promo (${review.debt.promo.label}): ${review.debt.promo.status}${review.debt.promo.requiredPayment === null ? '' : `; requires ${formatMoney(review.debt.promo.requiredPayment)}/month`}.`);
  }
  lines.push('');
  lines.push('## Balance changes since last review');
  const notUpdated = review.balanceChanges.filter(isNotUpdated);
  const balanceRows = variant === 'detailed' ? review.balanceChanges : review.balanceChanges.filter((b) => !isNotUpdated(b) && b.change !== 0);
  if (balanceRows.length === 0) lines.push(notUpdated.length > 0 ? '- No recorded changes.' : '- No changes.');
  else {
    lines.push('| Account | Before | After | Change |');
    lines.push('| --- | ---: | ---: | ---: |');
    for (const b of balanceRows) {
      lines.push(`| ${b.label}${b.side === 'liability' ? ' (owed)' : ''} | ${figureText(b.before)} | ${figureText(b.after)} | ${signed(b.change)} |`);
    }
  }
  if (notUpdated.length > 0) {
    lines.push('');
    lines.push(`Not updated since then: ${notUpdated.map((b) => b.label).join(', ')}.`);
  }
  lines.push('');
  lines.push('## Data quality');
  if (review.dataQuality.length === 0) lines.push('- No issues.');
  for (const issue of review.dataQuality) lines.push(`- ${issue.label}: ${issue.detail}`);
  lines.push('');
  lines.push('## Next actions');
  for (const action of review.actions) lines.push(`- [${action.done ? 'x' : ' '}] ${action.label}`);
  lines.push('');
  lines.push('## Unresolved questions');
  if (review.unresolvedQuestions.length === 0) lines.push('- None.');
  for (const question of review.unresolvedQuestions) lines.push(`- ${question}`);
  lines.push('');
  return lines.join('\n');
}
