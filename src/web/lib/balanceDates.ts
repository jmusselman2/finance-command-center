/**
 * How Overview dates balances that aren't today's. A balance up to a month old still counts as current,
 * so anything not from today shows when it is from rather than passing as today's.
 */
import { formatShortDate, type CalendarDate } from '@shared/dates/calendar';
import type { BalanceChangeDto, Overview } from '@shared/schemas/api';

/** "in 30 days" only when the change runs to today; otherwise, or while today isn't known yet, its real dates. */
export function changePeriodText(change: BalanceChangeDto, today: CalendarDate | null, period: string): string {
  return change.to === today ? period : `from ${formatShortDate(change.from)} to ${formatShortDate(change.to ?? change.from)}`;
}

/** Null when every balance behind the total is from today. */
export function recordedNoteText(recorded: Overview['netWorth']['recorded'], today: CalendarDate): string | null {
  if (!recorded || recorded.oldest >= today) return null;
  return recorded.oldest === recorded.newest ? `Balances as of ${formatShortDate(recorded.oldest)}` : `Balances from ${formatShortDate(recorded.oldest)} to ${formatShortDate(recorded.newest)}`;
}

/** Why a change counts fewer accounts than the total: each left-out one lacks a balance on one of the two dates. */
export function comparedNoteText(change: BalanceChangeDto): string | null {
  if (change.leftOut === 0) return null;
  return `Based on ${change.compared} of ${change.compared + change.leftOut} accounts; the rest don’t have a balance on both dates`;
}
