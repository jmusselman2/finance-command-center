import { describe, expect, it } from 'vitest';
import { calendarDate } from '@shared/dates/calendar';
import { amortizationSchedule, standardPayment } from '@shared/finance/amortization';
import { simulatePayoff, type PayoffDebt } from '@shared/finance/payoff';
import { dueDatesBeforeExpiry, estimatePromoPortion, trackPromo } from '@shared/finance/promo';
import { cents } from '@shared/money/cents';
import { basisPoints } from '@shared/money/rates';

const d = calendarDate;

describe('promo tracker', () => {
  it('reproduces the worked example: $8,800, due on the 3rd, ends 2027-10-08, today 2026-12-13 → 10 payments, $880.00', () => {
    const result = trackPromo({
      today: d('2026-12-13'),
      expiresOn: d('2027-10-08'),
      dueDayOfMonth: 3,
      remaining: cents(880000),
      recentMonthlyPayments: [cents(90000), cents(90000), cents(90000)],
      recentMonthlyPurchases: [],
    });
    expect(result.paymentsRemaining).toBe(10);
    expect(result.dueDatesRemaining[0]).toBe('2027-01-03');
    expect(result.dueDatesRemaining[9]).toBe('2027-10-03');
    expect(result.requiredPayment).toBe(88000);
    expect(result.status).toBe('on_track');
    expect(result.daysLeft).toBe(299);
  });

  it('expiry mid-cycle: a due date after the expiry is not counted', () => {
    expect(dueDatesBeforeExpiry(d('2026-12-13'), d('2027-10-02'), 3)).toHaveLength(9);
    expect(dueDatesBeforeExpiry(d('2026-12-13'), d('2027-10-03'), 3)).toHaveLength(10);
  });

  it('a due date that is today is not counted (conservative)', () => {
    expect(dueDatesBeforeExpiry(d('2027-01-03'), d('2027-03-31'), 3)).toEqual(['2027-02-03', '2027-03-03']);
  });

  it('already expired with a balance', () => {
    const result = trackPromo({
      today: d('2027-10-10'),
      expiresOn: d('2027-10-08'),
      dueDayOfMonth: 3,
      remaining: cents(50000),
      recentMonthlyPayments: [cents(10000)],
      recentMonthlyPurchases: [],
    });
    expect(result.expired).toBe(true);
    expect(result.status).toBe('expired');
    expect(result.requiredPayment).toBeNull();
    expect(result.shortfall).toBe(50000);
  });

  it('zero balance is paid off', () => {
    const result = trackPromo({
      today: d('2026-12-13'),
      expiresOn: d('2027-10-08'),
      dueDayOfMonth: 3,
      remaining: cents(0),
      recentMonthlyPayments: [],
      recentMonthlyPurchases: [],
    });
    expect(result.status).toBe('paid_off');
    expect(result.requiredPayment).toBe(0);
  });

  it('promo + purchase balances on one card: purchases eat the payment first', () => {
    const result = trackPromo({
      today: d('2026-12-13'),
      expiresOn: d('2027-10-08'),
      dueDayOfMonth: 3,
      remaining: cents(880000),
      // Paying $1,000/month but charging $300/month of new purchases → only $700 reaches the promo.
      recentMonthlyPayments: [cents(100000), cents(100000), cents(100000)],
      recentMonthlyPurchases: [cents(30000), cents(30000), cents(30000)],
    });
    expect(result.requiredPayment).toBe(88000);
    expect(result.effectivePromoPaydown).toBe(70000);
    expect(result.projectedBalanceAtExpiry).toBe(180000);
    expect(result.shortfall).toBe(180000);
    expect(result.status).toBe('will_miss');
  });

  it('at risk when the shortfall is within one required payment', () => {
    const result = trackPromo({
      today: d('2026-12-13'),
      expiresOn: d('2027-10-08'),
      dueDayOfMonth: 3,
      remaining: cents(880000),
      recentMonthlyPayments: [cents(85000)],
      recentMonthlyPurchases: [],
    });
    expect(result.shortfall).toBe(30000);
    expect(result.status).toBe('at_risk');
  });

  it('estimates the promo portion and labels the method', () => {
    const { estimate, explanation } = estimatePromoPortion({
      totalBalance: cents(800000),
      purchasesSinceLastStatement: cents(42000),
      originalPromoAmount: cents(780000),
    });
    expect(estimate).toBe(758000);
    expect(explanation).toMatch(/Estimated/u);
    expect(
      estimatePromoPortion({ totalBalance: cents(990000), purchasesSinceLastStatement: cents(0), originalPromoAmount: cents(780000) })
        .estimate,
    ).toBe(780000);
  });
});

describe('amortization', () => {
  it('standard payment matches the closed-form formula within $0.01', () => {
    // $20,000 at 7.40% for 60 months. Closed form: 20000 * r / (1 - (1+r)^-60), r = 0.074/12 → 399.81
    const payment = standardPayment(cents(2000000), basisPoints(740), 60);
    const r = 0.074 / 12;
    const formula = (20000 * r) / (1 - Math.pow(1 + r, -60));
    expect(Math.abs(payment / 100 - formula)).toBeLessThanOrEqual(0.01);
    expect(payment).toBe(39981);
  });

  it('schedule at the standard payment pays off in n months; final payment within cents', () => {
    const payment = standardPayment(cents(1000000), basisPoints(949), 24);
    const result = amortizationSchedule({
      balance: cents(1000000),
      apr: basisPoints(949),
      payment,
      firstPaymentDate: d('2026-09-05'),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.months).toBe(24);
    const last = result.rows[result.rows.length - 1]!;
    expect(last.balance).toBe(0);
    expect(Math.abs(last.payment - payment)).toBeLessThanOrEqual(24);
    // Every row: payment = interest + principal exactly.
    for (const row of result.rows) expect(row.interest + row.principal).toBe(row.payment);
    expect(result.rows[1]!.date).toBe('2026-10-05');
  });

  it('refuses a payment that does not cover interest', () => {
    const result = amortizationSchedule({
      balance: cents(1000000),
      apr: basisPoints(2400),
      payment: cents(20000),
      firstPaymentDate: d('2027-01-05'),
    });
    expect(result.ok).toBe(false);
  });
});

describe('payoff strategies vs hand-computed fixture', () => {
  // A: $1,000.00 @ 12.00% (1%/mo), min $100. B: $300.00 @ 0%, min $50. Extra $50 → budget $200/mo.
  const debts: PayoffDebt[] = [
    { id: 'A', name: 'A', balance: cents(100000), apr: basisPoints(1200), minimumPayment: cents(10000) },
    { id: 'B', name: 'B', balance: cents(30000), apr: basisPoints(0), minimumPayment: cents(5000) },
  ];

  it('avalanche: interest $40.12, debt-free in month 7, B paid in month 6', () => {
    const result = simulatePayoff({ debts, extraMonthly: cents(5000), strategy: 'avalanche', startMonth: '2027-01' });
    expect(result.months.map((m) => m.interest)).toEqual([1000, 860, 719, 576, 432, 286, 139]);
    expect(result.totalInterest).toBe(4012);
    expect(result.debtFreeMonth).toBe('2027-07');
    expect(result.payoffMonthByDebt['B']).toBe('2027-06');
    expect(result.totalPaid).toBe(130000 + 4012);
  });

  it('snowball: interest $44.74, debt-free in month 7, B paid in month 3', () => {
    const result = simulatePayoff({ debts, extraMonthly: cents(5000), strategy: 'snowball', startMonth: '2027-01' });
    expect(result.months.map((m) => m.interest)).toEqual([1000, 910, 819, 727, 535, 340, 143]);
    expect(result.totalInterest).toBe(4474);
    expect(result.payoffMonthByDebt['B']).toBe('2027-03');
    expect(result.debtFreeMonth).toBe('2027-07');
  });

  it('custom order follows the caller', () => {
    const result = simulatePayoff({
      debts,
      extraMonthly: cents(5000),
      strategy: 'custom',
      customOrder: ['B', 'A'],
      startMonth: '2027-01',
    });
    expect(result.totalInterest).toBe(4474);
  });

  it('promo balance switches to the post-promo rate after expiry', () => {
    const result = simulatePayoff({
      debts: [
        {
          id: 'P',
          name: 'Promo',
          balance: cents(100000),
          apr: basisPoints(0),
          minimumPayment: cents(10000),
          promoExpiresOn: d('2027-02-28'),
          postPromoApr: basisPoints(2400),
        },
      ],
      extraMonthly: cents(0),
      strategy: 'avalanche',
      startMonth: '2027-01',
    });
    expect(result.months[0]!.interest).toBe(0);
    expect(result.months[1]!.interest).toBe(0);
    // March: $800.00 at 2%/mo = $16.00
    expect(result.months[2]!.interest).toBe(1600);
  });

  it('flags a budget that never pays off', () => {
    const result = simulatePayoff({
      debts: [{ id: 'X', name: 'X', balance: cents(1000000), apr: basisPoints(3000), minimumPayment: cents(10000) }],
      extraMonthly: cents(0),
      strategy: 'avalanche',
      startMonth: '2027-01',
    });
    expect(result.neverPaysOff).toBe(true);
    expect(result.debtFreeMonth).toBeNull();
  });
});
