import { addMonths, type CalendarDate } from '../dates/calendar';
import { minCents, subCents, sumCents, addCents, type Cents } from '../money/cents';
import type { BasisPoints } from '../money/rates';
import { decimalCents, FinanceDecimal, monthlyInterest, monthlyRate, roundHalfEvenToCents } from './rounding';

export interface AmortizationRow {
  number: number;
  date: CalendarDate;
  payment: Cents;
  interest: Cents;
  principal: Cents;
  balance: Cents;
}

export type AmortizationResult =
  | {
      ok: true;
      rows: AmortizationRow[];
      totalInterest: Cents;
      totalPaid: Cents;
      payoffDate: CalendarDate | null;
      months: number;
    }
  | { ok: false; reason: 'payment_does_not_cover_interest' | 'too_long'; message: string };

/**
 * Standard level-payment formula: P·r / (1 − (1 + r)^−n), rounded half-even to cents.
 * For r = 0 it is P / n.
 */
export function standardPayment(principal: Cents, apr: BasisPoints, months: number): Cents {
  if (months <= 0) throw new RangeError('months must be positive');
  const r = monthlyRate(apr);
  const p = decimalCents(principal);
  if (r.isZero()) return roundHalfEvenToCents(p.div(months));
  const onePlusR = r.plus(1);
  const factor = r.div(new FinanceDecimal(1).minus(onePlusR.pow(-months)));
  return roundHalfEvenToCents(p.mul(factor));
}

/**
 * Month-by-month schedule from a current balance at a fixed payment. Interest accrues monthly
 * (APR/12) and is posted (rounded half-even) each month. The last payment is balance + interest.
 */
export function amortizationSchedule(input: {
  balance: Cents;
  apr: BasisPoints;
  payment: Cents;
  firstPaymentDate: CalendarDate;
  maxMonths?: number;
}): AmortizationResult {
  const maxMonths = input.maxMonths ?? 600;
  const rows: AmortizationRow[] = [];
  let balance = input.balance;
  const firstInterest = monthlyInterest(balance, input.apr);
  if (balance > 0 && input.payment <= firstInterest) {
    return {
      ok: false,
      reason: 'payment_does_not_cover_interest',
      message: 'The payment does not cover the monthly interest, so the balance never falls.',
    };
  }
  let n = 0;
  while (balance > 0) {
    if (n >= maxMonths) {
      return { ok: false, reason: 'too_long', message: `Payoff takes more than ${maxMonths} months.` };
    }
    const interest = monthlyInterest(balance, input.apr);
    const owed = addCents(balance, interest);
    const payment = minCents(input.payment, owed);
    const principal = subCents(payment, interest);
    balance = subCents(owed, payment);
    rows.push({
      number: n + 1,
      date: addMonths(input.firstPaymentDate, n),
      payment,
      interest,
      principal,
      balance,
    });
    n += 1;
  }
  const last = rows[rows.length - 1];
  return {
    ok: true,
    rows,
    totalInterest: sumCents(rows.map((r) => r.interest)),
    totalPaid: sumCents(rows.map((r) => r.payment)),
    payoffDate: last ? last.date : null,
    months: rows.length,
  };
}
