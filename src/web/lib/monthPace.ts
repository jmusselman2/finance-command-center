/** The Overview spending card's verdict line. */
import { cents, formatMoney, ratioBasisPoints, subCents } from '@shared/money/cents';
import type { Overview } from '@shared/schemas/api';

export function monthPaceText(month: Overview['monthSpending']): string | null {
  const spent = month.spent ?? cents(0);
  // Measured against what can be spent this month: the budget plus anything rolled over into it.
  const limit = month.available;
  // Only spending in budgeted categories counts against the budget.
  const measured = month.budgetedSpent ?? spent;
  return month.coverage.status !== 'complete'
    ? month.paceStatus === 'over'
      ? `Over budget by ${formatMoney(subCents(measured, limit ?? measured))} in the dates covered. ${month.coverage.note}`
      : month.coverage.note
    : month.paceStatus === 'no_budget'
      ? 'No budget set for this month'
      : month.paceStatus === 'unknown'
        ? 'Pace unknown: a rollover amount isn’t known yet.'
        : month.paceStatus === 'over'
          ? `Over budget by ${formatMoney(subCents(measured, limit ?? measured))}`
          : month.paceStatus === 'over_pace'
            ? `Ahead of pace by ${formatMoney(subCents(measured, month.paceTarget ?? measured))}`
            : 'On pace for the month';
}

/**
 * The spending bar: budgeted spending against what is available, as basis points. Null when the
 * amount available isn't known: measuring against the bare budget would draw a share of the wrong amount.
 */
export function monthPaceBar(month: Overview['monthSpending']): { valueBps: number; markerBps: number | null } | null {
  const limit = month.available;
  if (limit === null) return null;
  const measured = month.budgetedSpent ?? month.spent ?? cents(0);
  return { valueBps: limit > 0 ? (ratioBasisPoints(measured, limit) ?? 0) : 0, markerBps: limit > 0 && month.paceTarget !== null ? (ratioBasisPoints(month.paceTarget, limit) ?? 0) : null };
}
