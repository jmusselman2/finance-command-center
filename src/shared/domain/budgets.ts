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
  carriedIn: Cents;
  available: Cents | null;
  spent: Cents;
  remaining: Cents | null;
  /** Percent used in basis points of a percent (10000 = 100%). */
  usedBps: number | null;
  /** Where spending "should" be by today if spent evenly. Null for past/future months. */
  paceTarget: Cents | null;
  status: 'under' | 'on_pace' | 'over_pace' | 'over' | 'no_budget';
  sixMonthAverage: Cents | null;
  lastMonth: Cents;
}

const MAX_ROLLOVER_MONTHS = 12;

function spentIn(spending: SpendingByMonth, month: MonthKey, categoryId: string): Cents {
  return spending.get(month)?.get(categoryId) ?? cents(0);
}

/**
 * Rollover carry into `month`: walk back while the previous month has a rollover budget,
 * carrying (available − spent). Can be negative (overspending reduces next month).
 */
export function rolloverCarry(
  budgets: readonly BudgetEntry[],
  spending: SpendingByMonth,
  categoryId: string,
  month: MonthKey,
): Cents {
  const byMonth = new Map(budgets.filter((b) => b.categoryId === categoryId).map((b) => [b.month, b]));
  const chain: BudgetEntry[] = [];
  let cursor = addMonthsToKey(month, -1);
  for (let i = 0; i < MAX_ROLLOVER_MONTHS; i += 1) {
    const entry = byMonth.get(cursor);
    if (!entry || !entry.rollover) break;
    chain.unshift(entry);
    cursor = addMonthsToKey(cursor, -1);
  }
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
  paceToleranceBps?: number;
  /** Fixed bills (rent, giving, loan interest) are paid on a date, not spent evenly: no pace marker. */
  fixedCategoryIds?: ReadonlySet<string>;
}): BudgetLine[] {
  const { month, today } = args;
  const isCurrent = monthKey(today) === month;
  const { year, month: m, day } = parts(today);
  const days = daysInMonth(year, m);
  const tolerance = args.paceToleranceBps ?? 500;

  return args.categoryIds.map((categoryId) => {
    const entry = args.budgets.find((b) => b.month === month && b.categoryId === categoryId);
    const spent = spentIn(args.spending, month, categoryId);
    const lastMonth = spentIn(args.spending, addMonthsToKey(month, -1), categoryId);
    const history: Cents[] = [];
    for (let i = 1; i <= 6; i += 1) {
      const key = addMonthsToKey(month, -i);
      if (args.spending.has(key)) history.push(spentIn(args.spending, key, categoryId));
    }
    const sixMonthAverage = averageCents(history);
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
        lastMonth,
      };
    }
    const carriedIn = entry.rollover ? rolloverCarry(args.budgets, args.spending, categoryId, month) : cents(0);
    const available = addCents(entry.amount, carriedIn);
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
    return {
      categoryId,
      budget: entry.amount,
      rollover: entry.rollover,
      carriedIn,
      available,
      spent,
      remaining,
      usedBps,
      paceTarget,
      status,
      sixMonthAverage,
      lastMonth,
    };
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
  /** Funded amount if held in a linked account (known), else null → accrual is assumed held in cash. */
  linkedBalance: Cents | null;
}

export interface SinkingFundStatus {
  id: string;
  name: string;
  target: Cents | null;
  dueDate: CalendarDate | null;
  monthlyAccrual: Cents | null;
  accruedToDate: Cents | null;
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
  const funded = fund.linkedBalance ?? accruedToDate;
  const neededByDue = subCents(fund.target, funded) > 0 ? subCents(fund.target, funded) : cents(0);
  return {
    id: fund.id,
    name: fund.name,
    target: fund.target,
    dueDate: due,
    monthlyAccrual,
    accruedToDate,
    funded,
    fundedSource: fund.linkedBalance === null ? 'accrual' : 'linked_account',
    neededByDue,
    monthsRemaining: Math.max(0, totalMonths - elapsed),
    onTrack: funded >= accruedToDate,
  };
}

function addMonthsKeyDate(date: CalendarDate, months: number): CalendarDate {
  const p = parts(date);
  const key = addMonthsToKey(`${p.year.toString().padStart(4, '0')}-${p.month.toString().padStart(2, '0')}`, months);
  const [y, mo] = key.split('-').map(Number) as [number, number];
  const clamped = Math.min(p.day, daysInMonth(y, mo));
  return `${key}-${clamped.toString().padStart(2, '0')}` as CalendarDate;
}
