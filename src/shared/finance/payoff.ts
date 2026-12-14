import { addMonthsToKey, monthStart, type CalendarDate, type MonthKey } from '../dates/calendar';
import { addCents, cents, compareCents, minCents, subCents, sumCents, type Cents } from '../money/cents';
import type { BasisPoints } from '../money/rates';
import { monthlyInterest } from './rounding';

export type PayoffStrategy = 'avalanche' | 'snowball' | 'custom';

export interface PayoffDebt {
  id: string;
  name: string;
  balance: Cents;
  /** Rate charged now. For a promo balance, the promo rate. */
  apr: BasisPoints;
  minimumPayment: Cents;
  /** Promo balances: after this date the rate becomes `postPromoApr`. */
  promoExpiresOn?: CalendarDate | undefined;
  postPromoApr?: BasisPoints | undefined;
}

export interface PayoffMonth {
  month: MonthKey;
  balances: Record<string, Cents>;
  interest: Cents;
  total: Cents;
}

export interface PayoffResult {
  strategy: PayoffStrategy;
  months: PayoffMonth[];
  totalInterest: Cents;
  totalPaid: Cents;
  /** Month the last balance reaches zero, or null if not within the horizon. */
  debtFreeMonth: MonthKey | null;
  payoffMonthByDebt: Record<string, MonthKey | null>;
  /** True if the budget never covers interest (balances grow or stall). */
  neverPaysOff: boolean;
}

export interface PayoffInput {
  debts: readonly PayoffDebt[];
  extraMonthly: Cents;
  strategy: PayoffStrategy;
  /** Debt ids in priority order, for 'custom'. */
  customOrder?: readonly string[];
  /** First simulated month; interest accrues and payments post in this month. */
  startMonth: MonthKey;
  maxMonths?: number;
}

function currentApr(debt: PayoffDebt, month: MonthKey): BasisPoints {
  if (debt.promoExpiresOn && debt.postPromoApr !== undefined && monthStart(month) > debt.promoExpiresOn) {
    return debt.postPromoApr;
  }
  return debt.apr;
}

/**
 * Monthly simulation with a constant total budget (sum of minimums + extra), so a paid-off
 * debt's minimum rolls into the next target. Each month: accrue interest (posted, half-even),
 * pay every minimum, then send what is left to the highest-priority debt.
 *   avalanche: highest current APR first (ties: smaller balance)
 *   snowball:  smallest current balance first (ties: higher APR)
 *   custom:    caller's order
 */
export function simulatePayoff(input: PayoffInput): PayoffResult {
  const maxMonths = input.maxMonths ?? 600;
  const balances = new Map<string, Cents>(input.debts.map((d) => [d.id, d.balance]));
  const budget = addCents(sumCents(input.debts.map((d) => d.minimumPayment)), input.extraMonthly);
  const months: PayoffMonth[] = [];
  const payoffMonthByDebt: Record<string, MonthKey | null> = {};
  for (const d of input.debts) payoffMonthByDebt[d.id] = d.balance <= 0 ? input.startMonth : null;
  let totalInterest = cents(0);
  let totalPaid = cents(0);
  let month = input.startMonth;
  let previousTotal = sumCents([...balances.values()]);
  let stalledMonths = 0;

  for (let i = 0; i < maxMonths; i += 1) {
    if (sumCents([...balances.values()]) <= 0) break;
    let monthInterest = cents(0);
    for (const debt of input.debts) {
      const balance = balances.get(debt.id) ?? cents(0);
      if (balance <= 0) continue;
      const interest = monthlyInterest(balance, currentApr(debt, month));
      balances.set(debt.id, addCents(balance, interest));
      monthInterest = addCents(monthInterest, interest);
    }
    let remaining = budget;
    for (const debt of input.debts) {
      const balance = balances.get(debt.id) ?? cents(0);
      if (balance <= 0) continue;
      const pay = minCents(minCents(debt.minimumPayment, balance), remaining);
      balances.set(debt.id, subCents(balance, pay));
      remaining = subCents(remaining, pay);
      totalPaid = addCents(totalPaid, pay);
    }
    for (const debt of orderDebts(input, balances, month)) {
      if (remaining <= 0) break;
      const balance = balances.get(debt.id) ?? cents(0);
      if (balance <= 0) continue;
      const pay = minCents(balance, remaining);
      balances.set(debt.id, subCents(balance, pay));
      remaining = subCents(remaining, pay);
      totalPaid = addCents(totalPaid, pay);
    }
    totalInterest = addCents(totalInterest, monthInterest);
    const snapshot: Record<string, Cents> = {};
    for (const debt of input.debts) {
      const balance = balances.get(debt.id) ?? cents(0);
      snapshot[debt.id] = balance;
      if (balance <= 0 && payoffMonthByDebt[debt.id] === null) payoffMonthByDebt[debt.id] = month;
    }
    const total = sumCents(Object.values(snapshot));
    months.push({ month, balances: snapshot, interest: monthInterest, total });
    stalledMonths = total >= previousTotal ? stalledMonths + 1 : 0;
    previousTotal = total;
    if (stalledMonths >= 12) break;
    month = addMonthsToKey(month, 1);
  }

  const last = months[months.length - 1];
  const finished = last !== undefined ? last.total <= 0 : sumCents(input.debts.map((d) => d.balance)) <= 0;
  return {
    strategy: input.strategy,
    months,
    totalInterest,
    totalPaid,
    debtFreeMonth: finished ? (last?.month ?? input.startMonth) : null,
    payoffMonthByDebt,
    neverPaysOff: !finished,
  };
}

function orderDebts(input: PayoffInput, balances: Map<string, Cents>, month: MonthKey): PayoffDebt[] {
  const debts = [...input.debts];
  const balanceOf = (d: PayoffDebt): Cents => balances.get(d.id) ?? cents(0);
  if (input.strategy === 'custom') {
    const order = input.customOrder ?? [];
    const rank = (d: PayoffDebt): number => {
      const index = order.indexOf(d.id);
      return index === -1 ? Number.MAX_SAFE_INTEGER : index;
    };
    return debts.sort((a, b) => rank(a) - rank(b));
  }
  if (input.strategy === 'avalanche') {
    return debts.sort((a, b) => currentApr(b, month) - currentApr(a, month) || compareCents(balanceOf(a), balanceOf(b)));
  }
  return debts.sort((a, b) => compareCents(balanceOf(a), balanceOf(b)) || currentApr(b, month) - currentApr(a, month));
}
