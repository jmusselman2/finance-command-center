/**
 * Money is integer cents behind a brand. The only ways to create a Cents value are
 * `cents()` (from an integer count of cents) and `parseMoney()` (from text).
 *
 * All arithmetic goes through the helpers in this file. The `money/no-float-money`
 * ESLint rule rejects raw operators on Cents everywhere else.
 */
declare const centsBrand: unique symbol;
export type Cents = number & { readonly [centsBrand]: 'Cents' };

export class MoneyError extends Error {
  override name = 'MoneyError';
}

/** Create Cents from an integer number of cents. Throws on fractions, NaN or unsafe integers. */
export function cents(value: number): Cents {
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError(`cents() needs a safe integer, got ${String(value)}`);
  }
  // Normalise -0 so it can never render as "$-0.00".
  return (value === 0 ? 0 : value) as Cents;
}

export const ZERO_CENTS: Cents = cents(0);

const MONEY_PATTERN = /^(?<neg1>[-−])?\s*(?<open>\()?\s*(?<neg2>[-−])?\s*\$?\s*(?<whole>\d{1,3}(?:,\d{3})+|\d+)?(?:\.(?<frac>\d{0,2}))?\s*(?<close>\))?$/u;

/**
 * Parse human or file money text into Cents without floating point.
 * Accepts "$1,234.56", "-12.5", "(45.00)", "−$3", "1234". Rejects more than two decimals.
 */
export function parseMoney(input: string): Cents {
  const trimmed = input.trim();
  const match = MONEY_PATTERN.exec(trimmed);
  const groups = match?.groups;
  if (!groups || (groups['whole'] === undefined && (groups['frac'] === undefined || groups['frac'] === ''))) {
    throw new MoneyError(`Not a money amount: "${input}"`);
  }
  const hasOpen = groups['open'] !== undefined;
  const hasClose = groups['close'] !== undefined;
  if (hasOpen !== hasClose) {
    throw new MoneyError(`Unbalanced parentheses in "${input}"`);
  }
  const signCount = (groups['neg1'] ? 1 : 0) + (groups['neg2'] ? 1 : 0) + (hasOpen ? 1 : 0);
  if (signCount > 1) {
    throw new MoneyError(`Ambiguous sign in "${input}"`);
  }
  const whole = (groups['whole'] ?? '0').replaceAll(',', '');
  const frac = (groups['frac'] ?? '').padEnd(2, '0');
  const magnitude = Number.parseInt(whole, 10) * 100 + Number.parseInt(frac === '' ? '0' : frac, 10);
  return cents(signCount === 1 ? -magnitude : magnitude);
}

/** Like parseMoney but returns null instead of throwing. */
export function tryParseMoney(input: string): Cents | null {
  try {
    return parseMoney(input);
  } catch {
    return null;
  }
}

export function addCents(...values: readonly Cents[]): Cents {
  return sumCents(values);
}

export function sumCents(values: readonly Cents[]): Cents {
  let total = 0;
  for (const value of values) total += value;
  return cents(total);
}

export function subCents(a: Cents, b: Cents): Cents {
  return cents(a - b);
}

export function negCents(a: Cents): Cents {
  return cents(0 - a);
}

export function absCents(a: Cents): Cents {
  return cents(Math.abs(a));
}

/** Multiply by an integer count (e.g. 12 months). Fractions are not allowed here; use shared/finance. */
export function multiplyCents(a: Cents, factor: number): Cents {
  if (!Number.isSafeInteger(factor)) {
    throw new MoneyError(`multiplyCents() factor must be an integer, got ${String(factor)}`);
  }
  return cents(a * factor);
}

/**
 * Divide by a positive integer, rounding UP (away from zero for positives) to the next cent.
 * Used for "required payment" style planning, where rounding down would leave a shortfall.
 */
export function divideCentsCeil(a: Cents, divisor: number): Cents {
  if (!Number.isSafeInteger(divisor) || divisor <= 0) {
    throw new MoneyError(`divideCentsCeil() divisor must be a positive integer, got ${String(divisor)}`);
  }
  const quotient = Math.trunc(a / divisor);
  const remainder = a % divisor;
  return cents(remainder > 0 ? quotient + 1 : quotient);
}

/** Integer division that truncates toward zero. Used for averages that are labelled as such. */
export function divideCentsFloor(a: Cents, divisor: number): Cents {
  if (!Number.isSafeInteger(divisor) || divisor <= 0) {
    throw new MoneyError(`divideCentsFloor() divisor must be a positive integer, got ${String(divisor)}`);
  }
  return cents(Math.trunc(a / divisor));
}

/**
 * Average of integer cents with half-even rounding to the cent, done in integer math
 * (no float division of money).
 */
export function averageCents(values: readonly Cents[]): Cents | null {
  if (values.length === 0) return null;
  const total = sumCents(values);
  const n = values.length;
  const negative = total < 0;
  const magnitude = Math.abs(total);
  const quotient = Math.trunc(magnitude / n);
  const remainder = magnitude % n;
  let rounded = quotient;
  if (remainder * 2 > n || (remainder * 2 === n && quotient % 2 === 1)) rounded = quotient + 1;
  return cents(negative ? -rounded : rounded);
}

/** Median of cents values; for even counts the half-even average of the two middle values. */
export function medianCents(values: readonly Cents[]): Cents | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort(compareCents);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  const a = sorted[mid - 1];
  const b = sorted[mid];
  if (a === undefined || b === undefined) return null;
  return averageCents([a, b]);
}

/** How many whole periods of `perPeriod` it takes to cover `total` (ceiling). Null if perPeriod <= 0. */
export function periodsToCover(total: Cents, perPeriod: Cents): number | null {
  if (perPeriod <= 0) return null;
  if (total <= 0) return 0;
  return Math.ceil(total / perPeriod);
}

/** Animation only: a fraction (0–1) of an amount, rounded to the cent. Never use for accounting. */
export function interpolateCentsForDisplay(target: Cents, fraction: number): Cents {
  return cents(Math.round(target * Math.max(0, Math.min(1, fraction))));
}

export function compareCents(a: Cents, b: Cents): -1 | 0 | 1 {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function minCents(a: Cents, b: Cents): Cents {
  return a <= b ? a : b;
}

export function maxCents(a: Cents, b: Cents): Cents {
  return a >= b ? a : b;
}

export function isZeroCents(a: Cents): boolean {
  return a === 0;
}

export function isNegativeCents(a: Cents): boolean {
  return a < 0;
}

export function isPositiveCents(a: Cents): boolean {
  return a > 0;
}

/** Integer ratio a/b expressed in basis points of a percent (1 = 0.01%), rounded half-even. For display ratios only. */
export function ratioBasisPoints(numerator: Cents, denominator: Cents): number | null {
  if (denominator === 0) return null;
  const scaled = numerator * 10000;
  const negative = (scaled < 0) !== (denominator < 0);
  const n = Math.abs(scaled);
  const d = Math.abs(denominator);
  const quotient = Math.trunc(n / d);
  const remainder = n % d;
  let rounded = quotient;
  if (remainder * 2 > d || (remainder * 2 === d && quotient % 2 === 1)) rounded = quotient + 1;
  return negative ? -rounded : rounded;
}

/** "1234.56" / "-0.05": exact decimal string, for decimal.js, CSV export and Markdown. */
export function centsToDecimalString(a: Cents): string {
  const negative = a < 0;
  const magnitude = Math.abs(a);
  const whole = Math.trunc(magnitude / 100);
  const frac = magnitude % 100;
  return `${negative ? '-' : ''}${whole}.${frac.toString().padStart(2, '0')}`;
}

export const MINUS_SIGN = '−';

function groupThousands(whole: number): string {
  const digits = whole.toString();
  let out = '';
  for (let i = 0; i < digits.length; i += 1) {
    const fromEnd = digits.length - i;
    out += digits[i];
    if (fromEnd > 1 && fromEnd % 3 === 1) out += ',';
  }
  return out;
}

export interface FormatMoneyOptions {
  /** "$12.4k" style for chart axes. */
  compact?: boolean;
  /** Show "+" for positives (used for changes). */
  signed?: boolean;
  /** Drop ".00" — never used for figures, only for compact contexts. */
  wholeDollars?: boolean;
}

/** `$1,234.56`, negatives `−$1,234.56` with a true minus sign. Never "-0.00". */
export function formatMoney(a: Cents, options: FormatMoneyOptions = {}): string {
  const negative = a < 0;
  const magnitude = Math.abs(a);
  const sign = negative ? MINUS_SIGN : options.signed && magnitude > 0 ? '+' : '';
  if (options.compact) return `${sign}$${formatCompactMagnitude(magnitude)}`;
  const whole = Math.trunc(magnitude / 100);
  const frac = magnitude % 100;
  if (options.wholeDollars) {
    const roundedWhole = frac >= 50 ? whole + 1 : whole;
    return `${roundedWhole === 0 ? '' : sign}$${groupThousands(roundedWhole)}`;
  }
  return `${sign}$${groupThousands(whole)}.${frac.toString().padStart(2, '0')}`;
}

function formatCompactMagnitude(magnitude: number): string {
  // magnitude is integer cents.
  const dollars = Math.round(magnitude / 100);
  if (dollars < 1000) return groupThousands(dollars);
  const units: ReadonlyArray<[number, string]> = [
    [1_000_000_000, 'B'],
    [1_000_000, 'M'],
    [1_000, 'k'],
  ];
  for (const [size, suffix] of units) {
    if (dollars >= size) {
      const tenths = Math.round((dollars * 10) / size);
      const whole = Math.trunc(tenths / 10);
      const rest = tenths % 10;
      return rest === 0 ? `${whole}${suffix}` : `${whole}.${rest}${suffix}`;
    }
  }
  return groupThousands(dollars);
}
