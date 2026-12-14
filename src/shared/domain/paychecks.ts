/**
 * Split-paycheck recognition and irregular income (invariant 9).
 * A paycheck is a set of payroll deposits within one day of each other whose legs match the
 * configured split (e.g. exactly $1,750.00 to savings + the remainder to checking).
 * Payroll deposits that are not part of a recognised paycheck are irregular and are never
 * extrapolated into recurring income.
 */
import { addDays, daysBetween, type CalendarDate } from '../dates/calendar';
import { absCents, divideCentsFloor, multiplyCents, subCents, sumCents, type Cents } from '../money/cents';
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

export function isPayrollDeposit(txn: DomainTransaction, pattern: RegExp): boolean {
  return txn.amount > 0 && txn.parentId === null && pattern.test(`${txn.merchantName} ${txn.description}`);
}

export function recognizePaychecks(transactions: readonly DomainTransaction[], config: PaycheckConfig): PaycheckAnalysis {
  const pattern = new RegExp(config.payrollPattern, 'iu');
  const deposits = transactions
    .filter((t) => !t.pending && isPayrollDeposit(t, pattern))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const used = new Set<string>();
  const paychecks: RecognizedPaycheck[] = [];

  for (const deposit of deposits) {
    if (used.has(deposit.id) || deposit.irregular) continue;
    const nearby = deposits.filter(
      (d) => !used.has(d.id) && !d.irregular && Math.abs(daysBetween(deposit.date, d.date)) <= 1,
    );
    const legs = matchSplit(nearby, config);
    if (legs) {
      for (const leg of legs) used.add(leg.id);
      const total = sumCents(legs.map((l) => l.amount));
      const date = legs.map((l) => l.date).sort()[0] ?? deposit.date;
      paychecks.push({ date, total, legIds: legs.map((l) => l.id), matchesExpectedNet: total === config.netAmount });
    }
  }
  const irregularIds = deposits.filter((d) => !used.has(d.id)).map((d) => d.id);
  return { paychecks, irregularIds };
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
    const fixedTotal = sumCents(config.fixedSplits.map((s) => s.amount));
    const expectedRemainder = subCents(config.netAmount, fixedTotal);
    // Accept the remainder leg if it is within ±15% of the expected remainder (raises, benefit changes).
    const tolerance = divideCentsFloor(multiplyCents(absCents(expectedRemainder), 15), 100);
    const remainder = nearby.find(
      (d) =>
        d.accountId === config.remainderAccountId &&
        !legs.includes(d) &&
        absCents(subCents(d.amount, expectedRemainder)) <= tolerance,
    );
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

/** Next payday = last recognised paycheck + N × cadence, the first strictly after today. */
export function inferPaydays(
  paychecks: readonly RecognizedPaycheck[],
  today: CalendarDate,
  cadenceDays: number,
  horizonDays = 60,
): PaydayInference | null {
  const past = paychecks.filter((p) => p.date <= today).map((p) => p.date).sort();
  const lastPayday = past[past.length - 1];
  if (!lastPayday) return null;
  let next = addDays(lastPayday, cadenceDays);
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
