import {
  addMonthsToKey,
  daysInMonth,
  monthKey,
  parts,
  type CalendarDate,
  type MonthKey,
} from '../dates/calendar';
import {
  addCents,
  averageCents,
  cents,
  divideCentsFloor,
  multiplyCents,
  ratioBasisPoints,
  subCents,
  type Cents,
} from '../money/cents';
import type { CoverageStatus } from './coverage';

export interface BudgetEntry {
  month: MonthKey;
  categoryId: string;
  amount: Cents;
  rollover: boolean;
}

/** spendingByMonth.get(month)?.get(categoryId) → net spending (refunds already subtracted). */
export type SpendingByMonth = ReadonlyMap<MonthKey, ReadonlyMap<string, Cents>>;

export interface BudgetLine {
  categoryId: string;
  budget: Cents | null;
  rollover: boolean;
  /** Null when an earlier month isn't fully covered, so what is left to carry is unknown. */
  carriedIn: Cents | null;
  available: Cents | null;
  /** Null when no transactions cover the month. */
  spent: Cents | null;
  remaining: Cents | null;
  /** Percent used in basis points of a percent (10000 = 100%). */
  usedBps: number | null;
  /** Where spending "should" be by today if spent evenly. Null for past/future months. */
  paceTarget: Cents | null;
  /**
   * Unknown unless the month is completely covered to date, except 'over', which the spending
   * already seen can show (only a refund in the uncovered days could undo it). Unknown whenever a
   * rollover budget's carry is unknown.
   */
  status: 'under' | 'on_pace' | 'over_pace' | 'over' | 'no_budget' | 'unknown';
  /** Average of the completely covered months among the last six. */
  sixMonthAverage: Cents | null;
  averageMonths: number;
  lastMonth: Cents | null;
}

export type MonthStatus = (month: MonthKey) => CoverageStatus;

const MAX_ROLLOVER_MONTHS = 12;

function spentIn(spending: SpendingByMonth, month: MonthKey, categoryId: string): Cents {
  return spending.get(month)?.get(categoryId) ?? cents(0);
}

/**
 * Rollover carry into `month`: walk back while the previous month has a rollover budget,
 * carrying (available − spent). Can be negative (overspending reduces next month).
 * Null when any of those months isn't fully covered: unseen spending must not look unspent.
 */
export function rolloverCarry(
  budgets: readonly BudgetEntry[],
  spending: SpendingByMonth,
  categoryId: string,
  month: MonthKey,
  statusOf: MonthStatus,
): Cents | null {
  const byMonth = new Map(budgets.filter((b) => b.categoryId === categoryId).map((b) => [b.month, b]));
  const chain: BudgetEntry[] = [];
  let cursor = addMonthsToKey(month, -1);
  for (let i = 0; i < MAX_ROLLOVER_MONTHS; i += 1) {
    const entry = byMonth.get(cursor);
    if (!entry || !entry.rollover) break;
    chain.unshift(entry);
    cursor = addMonthsToKey(cursor, -1);
  }
  if (chain.some((entry) => statusOf(entry.month) !== 'complete')) return null;
  let carry = cents(0);
  for (const entry of chain) {
    const available = addCents(entry.amount, carry);
    carry = subCents(available, spentIn(spending, entry.month, categoryId));
  }
  return carry;
}

export function computeBudgetLines(args: {
  month: MonthKey;
  today: CalendarDate;
  categoryIds: readonly string[];
  budgets: readonly BudgetEntry[];
  spending: SpendingByMonth;
  statusOf: MonthStatus;
  paceToleranceBps?: number;
  /** Fixed bills (rent, giving, loan interest) are paid on a date, not spent evenly: no pace marker. */
  fixedCategoryIds?: ReadonlySet<string>;
}): BudgetLine[] {
  const { month, today } = args;
  const isCurrent = monthKey(today) === month;
  const { year, month: m, day } = parts(today);
  const days = daysInMonth(year, m);
  const tolerance = args.paceToleranceBps ?? 500;
  const coverage = args.statusOf(month);
  const previous = addMonthsToKey(month, -1);
  const averageMonths = Array.from({ length: 6 }, (_, i) => addMonthsToKey(month, -(i + 1))).filter((key) => args.statusOf(key) === 'complete');

  return args.categoryIds.map((categoryId) => {
    const entry = args.budgets.find((b) => b.month === month && b.categoryId === categoryId);
    const spent = coverage === 'none' ? null : spentIn(args.spending, month, categoryId);
    const lastMonth = args.statusOf(previous) === 'complete' ? spentIn(args.spending, previous, categoryId) : null;
    const sixMonthAverage = averageCents(averageMonths.map((key) => spentIn(args.spending, key, categoryId)));
    if (!entry) {
      return {
        categoryId,
        budget: null,
        rollover: false,
        carriedIn: cents(0),
        available: null,
        spent,
        remaining: null,
        usedBps: null,
        paceTarget: null,
        status: 'no_budget',
        sixMonthAverage,
        averageMonths: averageMonths.length,
        lastMonth,
      };
    }
    const carriedIn = entry.rollover ? rolloverCarry(args.budgets, args.spending, categoryId, month, args.statusOf) : cents(0);
    // Unknown carry means the amount available is unknown too: no figure, no verdict.
    const available = carriedIn === null ? null : addCents(entry.amount, carriedIn);
    const base = { categoryId, budget: entry.amount, rollover: entry.rollover, carriedIn, available, sixMonthAverage, averageMonths: averageMonths.length, lastMonth };
    if (spent === null || available === null || coverage !== 'complete') {
      const shownOver = spent !== null && available !== null && coverage === 'partial' && spent > available;
      return { ...base, spent, remaining: null, usedBps: null, paceTarget: null, status: shownOver ? 'over' : 'unknown' };
    }
    const remaining = subCents(available, spent);
    const usedBps = available > 0 ? ratioBasisPoints(spent, available) : spent > 0 ? 10000 : 0;
    const fixed = args.fixedCategoryIds?.has(categoryId) === true;
    const paceTarget = isCurrent && !fixed ? divideCentsFloor(multiplyCents(available, day), days) : null;
    let status: BudgetLine['status'] = 'under';
    if (spent > available) status = 'over';
    else if (fixed && isCurrent) status = 'on_pace';
    else if (paceTarget !== null) {
      const paceBps = ratioBasisPoints(spent, paceTarget > 0 ? paceTarget : cents(1)) ?? 0;
      status = paceBps > 10000 + tolerance ? 'over_pace' : 'on_pace';
    }
    return { ...base, spent, remaining, usedBps, paceTarget, status };
  });
}

/** Days left in the month after today (today excluded). */
export function daysLeftInMonth(today: CalendarDate): number {
  const { year, month, day } = parts(today);
  return daysInMonth(year, month) - day;
}

export interface SinkingFundInput {
  id: string;
  name: string;
  target: Cents | null;
  dueDate: CalendarDate | null;
  cadenceMonths: number | null;
  startDate: CalendarDate;
  /** Funded amount if held in a linked account (known), else null: there is a plan but no evidence. */
  linkedBalance: Cents | null;
}

export interface SinkingFundStatus {
  id: string;
  name: string;
  target: Cents | null;
  dueDate: CalendarDate | null;
  monthlyAccrual: Cents | null;
  /** What the plan says should be set aside by now. */
  accruedToDate: Cents | null;
  /** What is actually known to be set aside. Null when no account holds it. */
  funded: Cents | null;
  fundedSource: 'linked_account' | 'accrual';
  neededByDue: Cents | null;
  monthsRemaining: number | null;
  onTrack: boolean | null;
}

function monthsBetween(from: CalendarDate, to: CalendarDate): number {
  const a = parts(from);
  const b = parts(to);
  return (b.year - a.year) * 12 + (b.month - a.month);
}

/**
 * Accrual: target spread evenly over the months from start (or the previous due date for
 * recurring funds) to the due date. Accrued to date counts whole months elapsed.
 */
export function sinkingFundStatus(fund: SinkingFundInput, today: CalendarDate): SinkingFundStatus {
  if (fund.target === null || fund.dueDate === null) {
    return {
      id: fund.id,
      name: fund.name,
      target: fund.target,
      dueDate: fund.dueDate,
      monthlyAccrual: null,
      accruedToDate: null,
      funded: fund.linkedBalance,
      fundedSource: fund.linkedBalance === null ? 'accrual' : 'linked_account',
      neededByDue: null,
      monthsRemaining: fund.dueDate ? Math.max(0, monthsBetween(today, fund.dueDate)) : null,
      onTrack: null,
    };
  }
  let cycleStart = fund.startDate;
  let due = fund.dueDate;
  if (fund.cadenceMonths) {
    while (due < today) {
      cycleStart = due;
      due = addMonthsKeyDate(due, fund.cadenceMonths);
    }
    const previousDue = addMonthsKeyDate(due, -fund.cadenceMonths);
    if (previousDue > cycleStart) cycleStart = previousDue;
  }
  const totalMonths = Math.max(1, monthsBetween(cycleStart, due));
  const elapsed = Math.min(totalMonths, Math.max(0, monthsBetween(cycleStart, today)));
  const monthlyAccrual = divideCentsFloor(fund.target, totalMonths);
  const accruedToDate = elapsed >= totalMonths ? fund.target : multiplyCents(monthlyAccrual, elapsed);
  const setAside = fund.linkedBalance ?? accruedToDate;
  const neededByDue = subCents(fund.target, setAside) > 0 ? subCents(fund.target, setAside) : cents(0);
  return {
    id: fund.id,
    name: fund.name,
    target: fund.target,
    dueDate: due,
    monthlyAccrual,
    accruedToDate,
    funded: fund.linkedBalance,
    fundedSource: fund.linkedBalance === null ? 'accrual' : 'linked_account',
    neededByDue,
    monthsRemaining: Math.max(0, totalMonths - elapsed),
    // Comparing the plan with itself would always say "on track".
    onTrack: fund.linkedBalance === null ? null : fund.linkedBalance >= accruedToDate,
  };
}

function addMonthsKeyDate(date: CalendarDate, months: number): CalendarDate {
  const p = parts(date);
  const key = addMonthsToKey(`${p.year.toString().padStart(4, '0')}-${p.month.toString().padStart(2, '0')}`, months);
  const [y, mo] = key.split('-').map(Number) as [number, number];
  const clamped = Math.min(p.day, daysInMonth(y, mo));
  return `${key}-${clamped.toString().padStart(2, '0')}` as CalendarDate;
}
