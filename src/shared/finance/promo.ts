import {
  addMonths,
  dateInMonth,
  daysBetween,
  parts,
  type CalendarDate,
} from '../dates/calendar';
import {
  averageCents,
  cents,
  divideCentsCeil,
  maxCents,
  multiplyCents,
  subCents,
  type Cents,
} from '../money/cents';

export type PromoStatus = 'paid_off' | 'on_track' | 'at_risk' | 'will_miss' | 'expired' | 'insufficient_history';

export interface PromoTrackerInput {
  today: CalendarDate;
  expiresOn: CalendarDate;
  /** Statement due day of month (1–31; clamped to month length). */
  dueDayOfMonth: number;
  /** Remaining promo balance. `inferred` when estimated from the card's total balance. */
  remaining: Cents;
  /** Payments made to the card in recent statement cycles (positive cents), newest last. */
  recentMonthlyPayments: readonly Cents[];
  /** New purchases charged to the card in the same cycles (positive cents). */
  recentMonthlyPurchases: readonly Cents[];
}

export interface PromoTrackerResult {
  daysLeft: number;
  expired: boolean;
  dueDatesRemaining: CalendarDate[];
  paymentsRemaining: number;
  /** remaining ÷ payments remaining, rounded UP to the cent. Null when no payments remain. */
  requiredPayment: Cents | null;
  recentAveragePayment: Cents | null;
  recentAveragePurchases: Cents | null;
  /** Average payment minus average new purchases: what actually reaches the promo balance. */
  effectivePromoPaydown: Cents | null;
  projectedBalanceAtExpiry: Cents | null;
  shortfall: Cents;
  status: PromoStatus;
}

/**
 * Statement due dates strictly after `today` and on/before `expiresOn`.
 * A due date that is today is NOT counted: if it has not been paid yet the required
 * payment is slightly higher, which is the conservative direction.
 */
export function dueDatesBeforeExpiry(today: CalendarDate, expiresOn: CalendarDate, dueDayOfMonth: number): CalendarDate[] {
  const result: CalendarDate[] = [];
  const { year, month } = parts(today);
  let candidate = dateInMonth(year, month, dueDayOfMonth);
  let index = 0;
  while (candidate <= expiresOn) {
    if (candidate > today) result.push(candidate);
    index += 1;
    const base = dateInMonth(year, month, 1);
    const next = addMonths(base, index);
    const p = parts(next);
    candidate = dateInMonth(p.year, p.month, dueDayOfMonth);
    if (index > 1200) break;
  }
  return result;
}

export function trackPromo(input: PromoTrackerInput): PromoTrackerResult {
  const daysLeft = daysBetween(input.today, input.expiresOn);
  const expired = daysLeft < 0;
  const dueDatesRemaining = expired ? [] : dueDatesBeforeExpiry(input.today, input.expiresOn, input.dueDayOfMonth);
  const paymentsRemaining = dueDatesRemaining.length;
  const recentAveragePayment = averageCents(input.recentMonthlyPayments);
  const recentAveragePurchases = averageCents(input.recentMonthlyPurchases) ?? (recentAveragePayment === null ? null : cents(0));
  const effectivePromoPaydown =
    recentAveragePayment === null ? null : maxCents(cents(0), subCents(recentAveragePayment, recentAveragePurchases ?? cents(0)));

  const base = {
    daysLeft,
    expired,
    dueDatesRemaining,
    paymentsRemaining,
    recentAveragePayment,
    recentAveragePurchases,
    effectivePromoPaydown,
  };

  if (input.remaining <= 0) {
    return { ...base, requiredPayment: cents(0), projectedBalanceAtExpiry: cents(0), shortfall: cents(0), status: 'paid_off' };
  }
  if (expired || paymentsRemaining === 0) {
    return {
      ...base,
      requiredPayment: null,
      projectedBalanceAtExpiry: input.remaining,
      shortfall: input.remaining,
      status: expired ? 'expired' : 'will_miss',
    };
  }
  const requiredPayment = divideCentsCeil(input.remaining, paymentsRemaining);
  if (effectivePromoPaydown === null) {
    return { ...base, requiredPayment, projectedBalanceAtExpiry: null, shortfall: cents(0), status: 'insufficient_history' };
  }
  const projectedPaid = multiplyCents(effectivePromoPaydown, paymentsRemaining);
  const projectedBalanceAtExpiry = maxCents(cents(0), subCents(input.remaining, projectedPaid));
  const shortfall = projectedBalanceAtExpiry;
  let status: PromoStatus = 'on_track';
  if (shortfall > 0) status = shortfall <= requiredPayment ? 'at_risk' : 'will_miss';
  return { ...base, requiredPayment, projectedBalanceAtExpiry, shortfall, status };
}

/**
 * When only a card's TOTAL balance is known, estimate the promo portion. Payments above the
 * minimum generally go to the highest-APR balance first, so recent purchases are assumed to be
 * the non-promo part. The estimate is capped by the original promo amount (+ fee).
 * The result is always labelled "inferred".
 */
export function estimatePromoPortion(input: {
  totalBalance: Cents;
  purchasesSinceLastStatement: Cents;
  originalPromoAmount: Cents;
}): { estimate: Cents; explanation: string } {
  const withoutPurchases = maxCents(cents(0), subCents(input.totalBalance, input.purchasesSinceLastStatement));
  const estimate = withoutPurchases > input.originalPromoAmount ? input.originalPromoAmount : withoutPurchases;
  return {
    estimate,
    explanation:
      'Estimated as the card balance minus purchases since the last statement, capped at the original transfer plus fee. Your statement shows the exact promo balance.',
  };
}
