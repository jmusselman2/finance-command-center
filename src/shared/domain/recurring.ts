/**
 * Recurring charge detection: same merchant, amount within ±10%, regular cadence.
 * Cadences: biweekly, monthly, quarterly, semiannual, annual, and two irregular kinds:
 *   - "usage": regular monthly cadence but the amount varies (utilities)
 *   - "on_off": a fixed amount charged in some months and not others (toggled subscriptions)
 */
import { addDays, daysBetween, minDate, type CalendarDate } from '../dates/calendar';
import {
  absCents,
  cents,
  divideCentsFloor,
  medianCents,
  multiplyCents,
  negCents,
  subCents,
  sumCents,
  type Cents,
} from '../money/cents';
import type { DomainTransaction } from './types';

export type Cadence = 'biweekly' | 'monthly' | 'quarterly' | 'semiannual' | 'annual' | 'usage' | 'on_off';

export const CADENCE_DAYS: Record<Cadence, number> = {
  biweekly: 14,
  monthly: 30,
  quarterly: 91,
  semiannual: 182,
  annual: 365,
  usage: 30,
  on_off: 30,
};

export const CADENCE_LABELS: Record<Cadence, string> = {
  biweekly: 'Every 2 weeks',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  semiannual: 'Every 6 months',
  annual: 'Yearly',
  usage: 'Monthly, usage-based',
  on_off: 'On/off',
};

export interface RecurringSeries {
  merchantKey: string;
  displayName: string;
  categoryId: string | null;
  cadence: Cadence;
  occurrences: number;
  transactionIds: string[];
  /** Positive cents per charge (median). */
  typicalAmount: Cents;
  lastAmount: Cents;
  lastDate: CalendarDate;
  firstDate: CalendarDate;
  nextExpected: CalendarDate | null;
  /** Previous typical → latest amount, when the latest charge is higher by >1% and >$0.50. */
  priceIncrease: { from: Cents; to: Cents } | null;
  stopped: boolean;
  /** Positive cents per year. Stopped series annualize to zero. */
  annualized: Cents;
  amountMin: Cents;
  amountMax: Cents;
}

export function merchantKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[#*]\s*\d+/gu, ' ')
    .replace(/\b\d{3,}\b/gu, ' ')
    .replace(/[^a-z0-9 ]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function cadenceFromMedian(days: number): Cadence | null {
  if (days >= 12 && days <= 17) return 'biweekly';
  if (days >= 25 && days <= 35) return 'monthly';
  if (days >= 80 && days <= 100) return 'quarterly';
  if (days >= 170 && days <= 195) return 'semiannual';
  if (days >= 350 && days <= 380) return 'annual';
  return null;
}

function withinPercent(value: Cents, reference: Cents, percent: number): boolean {
  const tolerance = divideCentsFloor(multiplyCents(absCents(reference), percent), 100);
  return absCents(subCents(value, reference)) <= tolerance;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/**
 * @param charges posted outflows that are spending (transfers already excluded), any account
 * @param knownThrough last day an account's charges would have been seen. Silence after it proves nothing.
 * @param unseenDays days in a range with no data for the account. Silence on those proves nothing either.
 */
export function detectRecurring(
  charges: readonly DomainTransaction[],
  today: CalendarDate,
  knownThrough: (accountId: string) => CalendarDate = () => today,
  unseenDays: (accountId: string, from: CalendarDate, through: CalendarDate) => number = () => 0,
): RecurringSeries[] {
  const groups = new Map<string, DomainTransaction[]>();
  for (const t of charges) {
    if (t.pending || t.amount >= 0) continue;
    const key = merchantKey(t.merchantName);
    if (key === '') continue;
    const list = groups.get(key) ?? [];
    list.push(t);
    groups.set(key, list);
  }

  const series: RecurringSeries[] = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const amounts = sorted.map((t) => negCents(t.amount));
    const intervals: number[] = [];
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      if (prev && cur) intervals.push(daysBetween(prev.date, cur.date));
    }
    const typical = medianCents(amounts) ?? cents(0);
    const consistentAmounts = amounts.filter((a) => withinPercent(a, typical, 10)).length / amounts.length >= 0.8;
    const medianInterval = median(intervals);
    let cadence = cadenceFromMedian(medianInterval);

    if (cadence !== null) {
      const expected = CADENCE_DAYS[cadence];
      const tolerance = cadence === 'biweekly' ? 3 : cadence === 'monthly' ? 6 : 15;
      const regular = intervals.filter((i) => Math.abs(i - expected) <= tolerance).length / intervals.length >= 0.75;
      if (!regular) {
        cadence = consistentAmounts && isMonthlyWithGaps(intervals) ? 'on_off' : null;
      } else if (!consistentAmounts) {
        const variable = cadence === 'monthly' && sorted.length >= 4 && amounts.every((a) => withinPercent(a, typical, 60));
        cadence = variable ? 'usage' : null;
      }
    } else if (consistentAmounts && isMonthlyWithGaps(intervals)) {
      cadence = 'on_off';
    }
    if (cadence === null) continue;
    if ((cadence === 'annual' || cadence === 'semiannual') && sorted.length < 2) continue;

    const last = sorted[sorted.length - 1];
    const first = sorted[0];
    if (!last || !first) continue;
    const lastAmount = negCents(last.amount);
    const previous = amounts.slice(0, -1);
    const previousTypical = medianCents(previous) ?? lastAmount;
    const increaseThreshold = cents(50);
    const priceIncrease =
      cadence !== 'usage' &&
      previous.length >= 1 &&
      subCents(lastAmount, previousTypical) > increaseThreshold &&
      !withinPercent(lastAmount, previousTypical, 1)
        ? { from: previousTypical, to: lastAmount }
        : null;

    const cadenceDays = CADENCE_DAYS[cadence];
    const seenThrough = minDate(today, knownThrough(last.accountId));
    const sinceLast = daysBetween(last.date, seenThrough) - unseenDays(last.accountId, last.date, seenThrough);
    const stopped = cadence === 'on_off' ? sinceLast > 75 : sinceLast > Math.round(cadenceDays * 1.5) + 5;
    const nextExpected = stopped || cadence === 'on_off' ? null : addDays(last.date, cadenceDays);
    const yearAgo = addDays(today, -365);

    let annualized: Cents;
    if (stopped) annualized = cents(0);
    else if (cadence === 'usage' || cadence === 'on_off')
      annualized = sumCents(sorted.filter((t) => t.date > yearAgo).map((t) => negCents(t.amount)));
    else annualized = multiplyCents(priceIncrease ? lastAmount : typical, periodsPerYear(cadence));

    series.push({
      merchantKey: key,
      displayName: last.merchantName,
      categoryId: last.categoryId,
      cadence,
      occurrences: sorted.length,
      transactionIds: sorted.map((t) => t.id),
      typicalAmount: typical,
      lastAmount,
      lastDate: last.date,
      firstDate: first.date,
      nextExpected,
      priceIncrease,
      stopped,
      annualized,
      amountMin: amounts.reduce((m, a) => (a < m ? a : m), lastAmount),
      amountMax: amounts.reduce((m, a) => (a > m ? a : m), lastAmount),
    });
  }
  return series.sort((a, b) => (b.annualized > a.annualized ? 1 : b.annualized < a.annualized ? -1 : a.displayName.localeCompare(b.displayName)));
}

function periodsPerYear(cadence: Cadence): number {
  switch (cadence) {
    case 'biweekly':
      return 26;
    case 'monthly':
    case 'usage':
    case 'on_off':
      return 12;
    case 'quarterly':
      return 4;
    case 'semiannual':
      return 2;
    case 'annual':
      return 1;
  }
}

/** Every interval is a whole number of months (±6 days) and at least one skips a month. */
function isMonthlyWithGaps(intervals: readonly number[]): boolean {
  if (intervals.length < 2) return false;
  let skipped = false;
  for (const interval of intervals) {
    const months = Math.round(interval / 30.44);
    if (months < 1 || months > 6) return false;
    if (Math.abs(interval - months * 30.44) > 6 + months) return false;
    if (months >= 2) skipped = true;
  }
  return skipped;
}
