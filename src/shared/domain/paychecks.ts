/**
 * Split-paycheck recognition and irregular income (invariant 9).
 * A paycheck is a set of payroll deposits within three days of each other whose legs match the
 * configured split (e.g. exactly $1,750.00 to savings + the remainder to checking).
 * Payroll deposits that are not part of a recognised paycheck are irregular and are never
 * extrapolated into recurring income.
 */
import { addDays, daysBetween, type CalendarDate } from '../dates/calendar';
import { divideCentsFloor, absCents, multiplyCents, subCents, sumCents, type Cents } from '../money/cents';
import type { AccountWindow, DateSpan } from './coverage';
import type { DomainTransaction } from './types';

export interface PaycheckConfig {
  /** Expected net pay per paycheck. */
  netAmount: Cents;
  /** Fixed-amount legs, e.g. $1,750.00 → savings. */
  fixedSplits: ReadonlyArray<{ accountId: string; amount: Cents }>;
  /** Account receiving the remainder. */
  remainderAccountId: string | null;
  /** Case-insensitive regex source matched against merchant + description. */
  payrollPattern: string;
  cadenceDays: number;
}

export interface RecognizedPaycheck {
  date: CalendarDate;
  total: Cents;
  legIds: string[];
  matchesExpectedNet: boolean;
}

export interface PaycheckAnalysis {
  paychecks: RecognizedPaycheck[];
  irregularIds: string[];
}

/** Banks post the two halves of a split deposit on different days, more so around a holiday. */
export const PAYCHECK_WINDOW_DAYS = 3;

/** The dates an account's transactions cover, or null when it has none. */
export type CoveredDates = (accountId: string) => (DateSpan & Pick<AccountWindow, 'gaps'>) | null;

export function isPayrollDeposit(txn: DomainTransaction, pattern: RegExp): boolean {
  return txn.amount > 0 && txn.parentId === null && pattern.test(`${txn.merchantName} ${txn.description}`);
}

/**
 * Without `coveredDates`, every account is taken as fully covered. With it, one half of a split
 * paycheck is left alone (not irregular) when the other half could fall where there is no data.
 */
export function recognizePaychecks(transactions: readonly DomainTransaction[], config: PaycheckConfig, coveredDates?: CoveredDates): PaycheckAnalysis {
  const pattern = new RegExp(config.payrollPattern, 'iu');
  const deposits = transactions
    .filter((t) => !t.pending && isPayrollDeposit(t, pattern))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const used = new Set<string>();
  const paychecks: RecognizedPaycheck[] = [];

  for (const deposit of deposits) {
    if (used.has(deposit.id) || deposit.irregular) continue;
    const nearby = deposits.filter(
      (d) => !used.has(d.id) && !d.irregular && Math.abs(daysBetween(deposit.date, d.date)) <= PAYCHECK_WINDOW_DAYS,
    );
    const legs = matchSplit(nearby, config);
    if (legs) {
      for (const leg of legs) used.add(leg.id);
      const total = sumCents(legs.map((l) => l.amount));
      const date = legs.map((l) => l.date).sort()[0] ?? deposit.date;
      paychecks.push({ date, total, legIds: legs.map((l) => l.id), matchesExpectedNet: total === config.netAmount });
    }
  }
  const irregularIds = deposits.filter((d) => !used.has(d.id) && !(coveredDates && otherHalfMayBeMissing(d, config, coveredDates))).map((d) => d.id);
  return { paychecks, irregularIds };
}

function isRemainderLeg(txn: DomainTransaction, config: PaycheckConfig): boolean {
  if (config.remainderAccountId === null || txn.accountId !== config.remainderAccountId) return false;
  const expected = subCents(config.netAmount, sumCents(config.fixedSplits.map((s) => s.amount)));
  // Within ±15% of the expected remainder (raises, benefit changes).
  return absCents(subCents(txn.amount, expected)) <= divideCentsFloor(multiplyCents(absCents(expected), 15), 100);
}

/** True for a deposit that looks like one half of a paycheck whose other half we couldn't have seen. */
function otherHalfMayBeMissing(txn: DomainTransaction, config: PaycheckConfig, coveredDates: CoveredDates): boolean {
  const isFixedLeg = config.fixedSplits.some((s) => s.accountId === txn.accountId && s.amount === txn.amount);
  if (!isFixedLeg && !isRemainderLeg(txn, config)) return false;
  const legAccounts = [...config.fixedSplits.map((s) => s.accountId), ...(config.remainderAccountId ? [config.remainderAccountId] : [])];
  return legAccounts
    .filter((id) => id !== txn.accountId)
    .some((id) => {
      const covered = coveredDates(id);
      if (covered === null) return true;
      const earliest = addDays(txn.date, -PAYCHECK_WINDOW_DAYS);
      const latest = addDays(txn.date, PAYCHECK_WINDOW_DAYS);
      return earliest < covered.from || latest > covered.through || (covered.gaps ?? []).some((gap) => gap.from <= latest && gap.through >= earliest);
    });
}

function matchSplit(nearby: readonly DomainTransaction[], config: PaycheckConfig): DomainTransaction[] | null {
  if (config.fixedSplits.length === 0) {
    const single = nearby.find((d) => d.amount === config.netAmount);
    return single ? [single] : null;
  }
  const legs: DomainTransaction[] = [];
  for (const split of config.fixedSplits) {
    const leg = nearby.find((d) => d.accountId === split.accountId && d.amount === split.amount && !legs.includes(d));
    if (!leg) return null;
    legs.push(leg);
  }
  if (config.remainderAccountId) {
    const remainder = nearby.find((d) => !legs.includes(d) && isRemainderLeg(d, config));
    if (!remainder) return null;
    legs.push(remainder);
  }
  return legs;
}

export interface PaydayInference {
  lastPayday: CalendarDate;
  nextPayday: CalendarDate;
  /** Paydays after `today`, for timelines. */
  upcoming: CalendarDate[];
}

/**
 * The date the pay schedule puts the last paycheck on. One that lands a day off (a bank holiday)
 * follows the usual rhythm; two in a row on a new day mean the schedule moved.
 */
function scheduledDate(dates: readonly CalendarDate[], last: CalendarDate, cadenceDays: number): CalendarDate {
  /** Days from `last` to the nearest date with the same position in the pay cycle as `date`. */
  const offsetOf = (date: CalendarDate) => {
    const offset = ((daysBetween(last, date) % cadenceDays) + cadenceDays) % cadenceDays;
    return offset > cadenceDays / 2 ? offset - cadenceDays : offset;
  };
  const offsets = dates.slice(-6).map(offsetOf).reverse();
  if (offsets.length < 3 || offsets[1] === 0) return last;
  const count = (offset: number) => offsets.filter((o) => o === offset).length;
  const usual = offsets.reduce((best, offset) => (count(offset) > count(best) ? offset : best), 0);
  return Math.abs(usual) <= PAYCHECK_WINDOW_DAYS ? addDays(last, usual) : last;
}

/** Next payday = last recognised paycheck (on its scheduled date) + N × cadence, the first strictly after today. */
export function inferPaydays(
  paychecks: readonly RecognizedPaycheck[],
  today: CalendarDate,
  cadenceDays: number,
  horizonDays = 60,
): PaydayInference | null {
  const past = paychecks.filter((p) => p.date <= today).map((p) => p.date).sort();
  const lastPayday = past[past.length - 1];
  if (!lastPayday) return null;
  let next = addDays(scheduledDate(past, lastPayday, cadenceDays), cadenceDays);
  while (next <= today) next = addDays(next, cadenceDays);
  const upcoming: CalendarDate[] = [];
  let cursor = next;
  while (daysBetween(today, cursor) <= horizonDays) {
    upcoming.push(cursor);
    cursor = addDays(cursor, cadenceDays);
  }
  return { lastPayday, nextPayday: next, upcoming };
}

/**
 * Typical monthly recurring income from recognised paychecks only (26 per year ÷ 12).
 * Irregular deposits are excluded by construction.
 */
export function recurringMonthlyIncome(netPerPaycheck: Cents, cadenceDays: number): Cents {
  const perYear = Math.round(364 / cadenceDays);
  return divideCentsFloor(multiplyCents(netPerPaycheck, perYear), 12);
}
