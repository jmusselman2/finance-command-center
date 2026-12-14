/**
 * decimal.js is allowed ONLY inside src/shared/finance (enforced by ESLint).
 *
 * THE rounding rule for this app: intermediate interest/amortization math runs in decimal
 * at full precision, then rounds to whole cents with ROUND_HALF_EVEN ("banker's rounding")
 * exactly once, at a posting boundary (an interest charge, a scheduled payment).
 */
import Decimal from 'decimal.js';
import { cents, type Cents } from '../money/cents';
import type { BasisPoints } from '../money/rates';

export const FinanceDecimal = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_EVEN });
export type FinanceDecimalValue = InstanceType<typeof FinanceDecimal>;

/** Wrap integer cents (or a decimal string in cents units) as a decimal in CENTS units. */
export function decimalCents(value: Cents | string): FinanceDecimalValue {
  return new FinanceDecimal(value);
}

/** Round a decimal amount expressed in cents to whole cents, half-even. The one rounding function. */
export function roundHalfEvenToCents(valueInCents: FinanceDecimalValue): Cents {
  const rounded = valueInCents.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN);
  return cents(rounded.toNumber());
}

/** APR basis points → monthly periodic rate as a decimal fraction (2799 → 0.023325). */
export function monthlyRate(apr: BasisPoints): FinanceDecimalValue {
  return new FinanceDecimal(apr).div(10000).div(12);
}

/** One month of interest on a balance, posted (rounded half-even) to cents. */
export function monthlyInterest(balance: Cents, apr: BasisPoints): Cents {
  if (balance <= 0 || apr === 0) return cents(0);
  return roundHalfEvenToCents(decimalCents(balance).mul(monthlyRate(apr)));
}

/** Multiply cents by a decimal factor given as a string (e.g. "1.5"), rounding half-even. */
export function scaleCents(amount: Cents, factor: string): Cents {
  return roundHalfEvenToCents(decimalCents(amount).mul(new FinanceDecimal(factor)));
}

/** quantity × price, both decimal strings (holdings), to cents. Price is in DOLLARS. */
export function holdingValueCents(quantity: string, priceDollars: string): Cents {
  return roundHalfEvenToCents(new FinanceDecimal(quantity).mul(new FinanceDecimal(priceDollars)).mul(100));
}

/** Convert a provider float amount in dollars (Plaid returns JSON numbers) to cents, half-even. */
export function dollarsToCents(dollars: number | string): Cents {
  return roundHalfEvenToCents(new FinanceDecimal(dollars).mul(100));
}

/** Convert a provider rate percentage (Plaid: 27.99) to basis points, half-even. */
export function percentToBasisPoints(percent: number | string): number {
  return new FinanceDecimal(percent).mul(100).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toNumber();
}

/** Validate & normalise a decimal string (quantities, prices). */
export function normalizeDecimalString(value: number | string): string {
  return new FinanceDecimal(value).toString();
}
