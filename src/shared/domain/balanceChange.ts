/**
 * Change in balances between two dates. A balance counts only if it was recorded again after the
 * start date; carrying an old value forward would report "no change" that nobody observed.
 */
import { maxDate, minDate, type CalendarDate } from '../dates/calendar';
import { addCents, cents, negCents, subCents, type Cents } from '../money/cents';
import { balanceAsOf, isCounted, type SnapshotPoint } from './networth';
import type { DomainAccount } from './types';

export interface BalanceChange {
  /** Null when no account has balances on both sides of the start date. */
  amount: Cents | null;
  from: CalendarDate;
  /** The newest balance used. Null when there is none. */
  to: CalendarDate | null;
  /** Accounts compared. */
  compared: number;
  /** Accounts with a known balance that couldn't be compared. */
  leftOut: number;
}

/** One account: its balance as of `start` against its newest balance recorded after `start`. */
export function accountChange(points: readonly SnapshotPoint[], start: CalendarDate): { amount: Cents; to: CalendarDate } | null {
  const before = balanceAsOf(points, start);
  const latest = points.reduce<SnapshotPoint | null>((best, p) => (p.date > start && (best === null || p.date > best.date) ? p : best), null);
  if (before === null || before.amount === null || latest === null || latest.amount === null) return null;
  return { amount: subCents(latest.amount, before.amount), to: latest.date };
}

/** A linked account continues the history of the manual copy it replaced. */
export function historyOf(account: DomainAccount, accounts: readonly DomainAccount[], byAccount: ReadonlyMap<string, readonly SnapshotPoint[]>): SnapshotPoint[] {
  const own = byAccount.get(account.id) ?? [];
  const first = own.reduce<CalendarDate | null>((min, p) => (min === null || p.date < min ? p.date : min), null);
  const replaced = accounts.filter((a) => a.supersededByAccountId === account.id).flatMap((a) => byAccount.get(a.id) ?? []);
  return [...replaced.filter((p) => first === null || p.date < first), ...own];
}

/** Assets add, liabilities subtract with `as: 'net_worth'`; liabilities add with `as: 'owed'`. */
export function totalChange(
  accounts: readonly DomainAccount[],
  snapshots: readonly SnapshotPoint[],
  start: CalendarDate,
  as: 'net_worth' | 'owed',
): BalanceChange {
  const byAccount = new Map<string, SnapshotPoint[]>();
  for (const s of snapshots) byAccount.set(s.accountId, [...(byAccount.get(s.accountId) ?? []), s]);
  let amount: Cents | null = null;
  let to: CalendarDate | null = null;
  let compared = 0;
  let leftOut = 0;
  let sawMoney = false;
  for (const account of accounts) {
    if (!isCounted(account) || (as === 'owed' && account.side !== 'liability')) continue;
    const history = historyOf(account, accounts, byAccount);
    const change = accountChange(history, start);
    if (change === null) {
      if (history.some((p) => p.amount !== null)) leftOut += 1;
      continue;
    }
    const signed = as === 'net_worth' && account.side === 'liability' ? negCents(change.amount) : change.amount;
    amount = addCents(amount ?? cents(0), signed);
    to = to === null ? change.to : maxDate(to, change.to);
    compared += 1;
    if (change.amount !== 0 || balanceAsOf(history, start)?.amount !== 0) sawMoney = true;
  }
  // Re-checking empty accounts is no evidence that the ones holding the money didn't change.
  if (!sawMoney && leftOut > 0) return { amount: null, from: start, to: null, compared: 0, leftOut };
  return { amount, from: start, to, compared, leftOut };
}

export interface RecordedRange {
  oldest: CalendarDate;
  newest: CalendarDate;
}

/** When the balances behind a total were recorded. Empty accounts don't count: they add nothing to it. */
export function recordedRange(figures: ReadonlyArray<{ cents: Cents | null; provenance: { asOf: CalendarDate } | null }>): RecordedRange | null {
  const dates = figures.flatMap((f) => (f.cents !== null && f.cents !== 0 && f.provenance ? [f.provenance.asOf] : []));
  return dates.length === 0 ? null : { oldest: dates.reduce(minDate), newest: dates.reduce(maxDate) };
}
