/**
 * APR / APY are integer basis points: 27.99% → 2799.
 */
declare const bpsBrand: unique symbol;
export type BasisPoints = number & { readonly [bpsBrand]: 'BasisPoints' };

export function basisPoints(value: number): BasisPoints {
  if (!Number.isSafeInteger(value) || value < 0 || value > 100_000) {
    throw new RangeError(`basisPoints() needs an integer 0..100000, got ${String(value)}`);
  }
  return value as BasisPoints;
}

const RATE_PATTERN = /^(?<whole>\d{1,3})(?:\.(?<frac>\d{1,2}))?\s*%?$/u;

/** Parse "27.99", "27.99%", "7.4" into basis points. Rejects more than 2 decimals. */
export function parseRate(input: string): BasisPoints {
  const match = RATE_PATTERN.exec(input.trim());
  if (!match?.groups) throw new RangeError(`Not a rate: "${input}"`);
  const whole = Number.parseInt(match.groups['whole'] ?? '0', 10);
  const frac = Number.parseInt((match.groups['frac'] ?? '').padEnd(2, '0') || '0', 10);
  return basisPoints(whole * 100 + frac);
}

/** "27.99%". Rates keep their contracted precision (two decimals), trailing zeros kept for alignment. */
export function formatRate(rate: BasisPoints): string {
  const whole = Math.trunc(rate / 100);
  const frac = rate % 100;
  return `${whole}.${frac.toString().padStart(2, '0')}%`;
}

/** Basis points of a percent → percent number for display/CSS (9000 → 90). Not money. */
export function basisPointsToPercent(bps: number): number {
  return bps / 100;
}

/** Percent number → basis points (90.5 → 9050), rounded to the nearest integer. Not money. */
export function percentToBasisPointsNumber(percent: number): number {
  return Math.round(percent * 100);
}

/** Percent from a ratio in basis points (1 = 0.01%), shown with ONE decimal: 1234 → "12.3%". */
export function formatPercentFromBasisPoints(value: number, options: { signed?: boolean } = {}): string {
  const negative = value < 0;
  const magnitude = Math.abs(value);
  // Round to tenths of a percent (10 bps), half-even.
  const quotient = Math.trunc(magnitude / 10);
  const remainder = magnitude % 10;
  let tenths = quotient;
  if (remainder > 5 || (remainder === 5 && quotient % 2 === 1)) tenths = quotient + 1;
  const sign = negative && tenths > 0 ? '−' : options.signed && tenths > 0 ? '+' : '';
  return `${sign}${Math.trunc(tenths / 10)}.${tenths % 10}%`;
}
