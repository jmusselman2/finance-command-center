import { describe, expect, it } from 'vitest';
import {
  absCents,
  addCents,
  averageCents,
  cents,
  centsToDecimalString,
  divideCentsCeil,
  formatMoney,
  medianCents,
  MINUS_SIGN,
  multiplyCents,
  negCents,
  parseMoney,
  ratioBasisPoints,
  subCents,
  sumCents,
  tryParseMoney,
} from '@shared/money/cents';
import { formatPercentFromBasisPoints, formatRate, parseRate } from '@shared/money/rates';
import {
  dollarsToCents,
  holdingValueCents,
  monthlyInterest,
  roundHalfEvenToCents,
  decimalCents,
} from '@shared/finance/rounding';
import { basisPoints } from '@shared/money/rates';

describe('cents()', () => {
  it('accepts safe integers and normalises -0', () => {
    expect(cents(123)).toBe(123);
    expect(Object.is(cents(-0), 0)).toBe(true);
  });
  it('rejects fractions, NaN and unsafe integers', () => {
    expect(() => cents(1.5)).toThrow();
    expect(() => cents(Number.NaN)).toThrow();
    expect(() => cents(Number.MAX_SAFE_INTEGER + 1)).toThrow();
  });
});

describe('parseMoney()', () => {
  it.each([
    ['$1,234.56', 123456],
    ['1234.56', 123456],
    ['-12.5', -1250],
    ['(45.00)', -4500],
    [`${MINUS_SIGN}$3`, -300],
    ['$0.07', 7],
    ['.5', 50],
    ['0', 0],
    ['  620.00 ', 62000],
    ['2,815.50', 281550],
  ])('%s → %i', (input, expected) => {
    expect(parseMoney(input)).toBe(expected);
  });
  it.each(['', 'abc', '1.234', '12,34.00', '--5', '(5', '$', '1e5'])('rejects %s', (input) => {
    expect(() => parseMoney(input)).toThrow();
    expect(tryParseMoney(input)).toBeNull();
  });
  it('never produces float artifacts: 0.1 + 0.2 style sums are exact', () => {
    expect(addCents(parseMoney('0.10'), parseMoney('0.20'))).toBe(30);
  });
});

describe('arithmetic', () => {
  it('adds, subtracts, negates, sums', () => {
    expect(addCents(cents(61875), cents(125))).toBe(62000);
    expect(subCents(cents(100), cents(250))).toBe(-150);
    expect(negCents(cents(5))).toBe(-5);
    expect(Object.is(negCents(cents(0)), 0)).toBe(true);
    expect(absCents(cents(-5))).toBe(5);
    expect(sumCents([cents(1), cents(2), cents(3)])).toBe(6);
    expect(multiplyCents(cents(8300), 6)).toBe(49800);
    expect(() => multiplyCents(cents(1), 1.5)).toThrow();
  });
  it('divideCentsCeil rounds up to the next cent', () => {
    expect(divideCentsCeil(cents(880000), 10)).toBe(88000);
    expect(divideCentsCeil(cents(100), 3)).toBe(34);
    expect(divideCentsCeil(cents(-100), 3)).toBe(-33);
    expect(() => divideCentsCeil(cents(1), 0)).toThrow();
  });
  it('averageCents and medianCents round half-even', () => {
    expect(averageCents([cents(1), cents(2)])).toBe(2); // 1.5 → 2 (even)
    expect(averageCents([cents(2), cents(3)])).toBe(2); // 2.5 → 2 (even)
    expect(averageCents([cents(-1), cents(-2)])).toBe(-2);
    expect(averageCents([])).toBeNull();
    expect(medianCents([cents(5), cents(1), cents(3)])).toBe(3);
    expect(medianCents([cents(1), cents(4)])).toBe(2); // 2.5 → 2
  });
  it('ratioBasisPoints', () => {
    expect(ratioBasisPoints(cents(40000), cents(281550))).toBe(1421);
    expect(ratioBasisPoints(cents(1), cents(0))).toBeNull();
  });
});

describe('formatMoney()', () => {
  it('formats with grouping and two decimals', () => {
    expect(formatMoney(cents(123456))).toBe('$1,234.56');
    expect(formatMoney(cents(5))).toBe('$0.05');
    expect(formatMoney(cents(100000000))).toBe('$1,000,000.00');
  });
  it('uses a true minus sign and never -0.00', () => {
    expect(formatMoney(cents(-123456))).toBe(`${MINUS_SIGN}$1,234.56`);
    expect(formatMoney(cents(-0))).toBe('$0.00');
    expect(formatMoney(cents(0), { signed: true })).toBe('$0.00');
    expect(formatMoney(cents(250), { signed: true })).toBe('+$2.50');
  });
  it('compact form for axes', () => {
    expect(formatMoney(cents(1240000), { compact: true })).toBe('$12.4k');
    expect(formatMoney(cents(1200000), { compact: true })).toBe('$12k');
    expect(formatMoney(cents(85000), { compact: true })).toBe('$850');
    expect(formatMoney(cents(-250000000), { compact: true })).toBe(`${MINUS_SIGN}$2.5M`);
    expect(formatMoney(cents(0), { compact: true })).toBe('$0');
  });
  it('decimal strings are exact', () => {
    expect(centsToDecimalString(cents(-5))).toBe('-0.05');
    expect(centsToDecimalString(cents(281550))).toBe('2815.50');
  });
});

describe('rates', () => {
  it('parses and formats basis points', () => {
    expect(parseRate('27.99%')).toBe(2799);
    expect(parseRate('7.4')).toBe(740);
    expect(parseRate('0')).toBe(0);
    expect(formatRate(basisPoints(2799))).toBe('27.99%');
    expect(formatRate(basisPoints(740))).toBe('7.40%');
    expect(() => parseRate('8.125')).toThrow();
  });
  it('percent display uses one decimal, half-even', () => {
    expect(formatPercentFromBasisPoints(1433)).toBe('14.3%');
    expect(formatPercentFromBasisPoints(1435)).toBe('14.4%');
    expect(formatPercentFromBasisPoints(1425)).toBe('14.2%');
    expect(formatPercentFromBasisPoints(-250)).toBe(`${MINUS_SIGN}2.5%`);
    expect(formatPercentFromBasisPoints(0)).toBe('0.0%');
  });
});

describe('half-even rounding helper', () => {
  it('rounds .5 to even and everything else to nearest', () => {
    expect(roundHalfEvenToCents(decimalCents('718.5'))).toBe(718);
    expect(roundHalfEvenToCents(decimalCents('719.5'))).toBe(720);
    expect(roundHalfEvenToCents(decimalCents('718.6'))).toBe(719);
    expect(roundHalfEvenToCents(decimalCents('-2.5'))).toBe(-2);
    expect(roundHalfEvenToCents(decimalCents('-3.5'))).toBe(-4);
  });
  it('monthly interest posts once, half-even', () => {
    // $718.60 at 12% → 718.6 cents → 719
    expect(monthlyInterest(cents(71860), basisPoints(1200))).toBe(719);
    expect(monthlyInterest(cents(0), basisPoints(2799))).toBe(0);
    expect(monthlyInterest(cents(100000), basisPoints(0))).toBe(0);
  });
  it('converts provider floats without artifacts', () => {
    expect(dollarsToCents(0.1 + 0.2)).toBe(30);
    expect(dollarsToCents(2815.50)).toBe(281550);
    expect(dollarsToCents(-618.75)).toBe(-61875);
    expect(holdingValueCents('0.12345678', '43210.55')).toBe(533464);
  });
});
