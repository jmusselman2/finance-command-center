import { describe, expect, it } from 'vitest';
import { calendarDate, type CalendarDate } from '@shared/dates/calendar';
import { classify, classifyAll, spendingByCategory, totalIncome, totalSpending, validateSplit } from '@shared/domain/classification';
import { computeNetWorth } from '@shared/domain/networth';
import { inferPaydays, recognizePaychecks, recurringMonthlyIncome, type PaycheckConfig } from '@shared/domain/paychecks';
import { knownFigure, unknownFigure } from '@shared/domain/provenance';
import { detectRecurring } from '@shared/domain/recurring';
import { buildReviewMarkdown, provenanceTag, reviewWindow } from '@shared/domain/review';
import { computeSafeToSpend } from '@shared/domain/safeToSpend';
import { proposeTransferMatches } from '@shared/domain/transfers';
import type { DomainAccount, DomainCategory, DomainTransaction } from '@shared/domain/types';
import { cents, sumCents, type Cents } from '@shared/money/cents';
import type { WeeklyReview } from '@shared/schemas/api';
import type { Provenance } from '@shared/schemas/primitives';

const d = calendarDate;
let seq = 0;
function txn(partial: Partial<DomainTransaction> & { accountId: string; amount: Cents; date: CalendarDate }): DomainTransaction {
  seq += 1;
  return {
    id: partial.id ?? `t${seq}`,
    providerTransactionId: null,
    pending: false,
    merchantName: 'Merchant',
    description: 'DESC',
    categoryId: null,
    parentId: null,
    isSplitParent: false,
    transferMatchId: null,
    irregular: false,
    reviewedAt: null,
    ...partial,
  };
}
const cat = (id: string, treatment: DomainCategory['treatment'], extra: Partial<DomainCategory> = {}): DomainCategory => ({ id, name: id, groupName: 'g', treatment, colorIndex: 0, icon: 'tag', isEssential: false, isGiving: false, ...extra });
const categories = new Map<string, DomainCategory>([
  ['groceries', cat('groceries', 'expense', { isEssential: true })],
  ['shopping', cat('shopping', 'expense')],
  ['paycheck', cat('paycheck', 'income')],
  ['transfer', cat('transfer', 'transfer')],
  ['card-payment', cat('card-payment', 'transfer')],
  ['loan-payment', cat('loan-payment', 'transfer')],
  ['interest-fees', cat('interest-fees', 'expense')],
]);
const TRANSFER_IDS = new Set(['transfer', 'card-payment', 'loan-payment']);
const prov = (asOf: string, source: Provenance['source'] = 'plaid'): Provenance => ({ source, asOf: d(asOf), retrievedAt: asOf, confidence: 'verified', evidenceNote: null });
const account = (id: string, side: 'asset' | 'liability', role: DomainAccount['role'], extra: Partial<DomainAccount> = {}): DomainAccount => ({
  id,
  institutionName: 'Bank',
  name: id,
  mask: '1234',
  type: side === 'asset' ? 'depository' : 'credit',
  role,
  side,
  isManual: false,
  includeInSafeToSpend: false,
  includeInEmergencyReserve: false,
  supersededByAccountId: null,
  retiredAt: null,
  linkPrompt: false,
  ...extra,
});

describe('accounting invariants', () => {
  it('1. one balance per account: holdings are never added on top of brokerage equity', () => {
    const brokerage = account('brk', 'asset', 'brokerage');
    const result = computeNetWorth([{ account: brokerage, figure: knownFigure(cents(1000000), prov('2026-12-13')), margin: cents(0) }], 'net');
    expect(result.net).toBe(1000000);
    expect(result.lines).toHaveLength(1);
  });

  it('2. transfers (incl. card and loan payments) are never income or spending', () => {
    const rows = classifyAll(
      [
        txn({ accountId: 'chk', amount: cents(-50000), date: d('2026-12-01'), categoryId: 'card-payment' }),
        txn({ accountId: 'card', amount: cents(50000), date: d('2026-12-01'), categoryId: 'card-payment' }),
        txn({ accountId: 'sav', amount: cents(-62000), date: d('2026-12-01'), categoryId: 'loan-payment' }),
        txn({ accountId: 'chk', amount: cents(-2000), date: d('2026-12-02'), transferMatchId: 'm1', categoryId: 'groceries' }),
      ],
      categories,
    );
    expect(totalSpending(rows)).toBe(0);
    expect(totalIncome(rows)).toBe(0);
  });

  it('2b. a loan payment is a transfer; its interest (when the split is known) is an expense', () => {
    const rows = classifyAll(
      [
        txn({ accountId: 'sav', amount: cents(-62000), date: d('2026-12-05'), categoryId: 'loan-payment' }),
        txn({ accountId: 'loan', amount: cents(62000), date: d('2026-12-05'), categoryId: 'loan-payment' }),
        txn({ accountId: 'loan', amount: cents(-6531), date: d('2026-12-05'), categoryId: 'interest-fees' }),
      ],
      categories,
    );
    expect(totalSpending(rows)).toBe(6531);
  });

  it('3. a payment matches its counterparts once, including one-to-many ($620.00 = $618.75 + $1.25)', () => {
    const debit = txn({ id: 'debit', accountId: 'sav', amount: cents(-62000), date: d('2026-12-15'), description: 'AUTO LOAN PMT' });
    const a = txn({ id: 'a', accountId: 'loan', amount: cents(61875), date: d('2026-12-16'), description: 'PAYMENT' });
    const b = txn({ id: 'b', accountId: 'loan', amount: cents(125), date: d('2026-12-16'), description: 'ADDITIONAL PRINCIPAL' });
    const unrelated = txn({ id: 'u', accountId: 'chk', amount: cents(-61875), date: d('2026-12-16'), description: 'GROCER' });
    const proposals = proposeTransferMatches([debit, a, b, unrelated], TRANSFER_IDS);
    expect(proposals).toHaveLength(1);
    expect(new Set(proposals[0]?.legIds)).toEqual(new Set(['debit', 'a', 'b']));
    // Once matched, nothing is proposed again.
    const matched = [debit, a, b].map((t) => ({ ...t, transferMatchId: 'm' }));
    expect(proposeTransferMatches([...matched, unrelated], TRANSFER_IDS)).toHaveLength(0);
    // Both sides are excluded from spending.
    expect(totalSpending(classifyAll(matched, categories))).toBe(0);
  });

  it('4. refunds reduce spending in their category and are not income', () => {
    const rows = classifyAll(
      [
        txn({ accountId: 'card', amount: cents(-12999), date: d('2026-11-01'), categoryId: 'shopping' }),
        txn({ accountId: 'card', amount: cents(4500), date: d('2026-11-08'), categoryId: 'shopping' }),
      ],
      categories,
    );
    expect(spendingByCategory(rows).get('shopping')).toBe(8499);
    expect(totalIncome(rows)).toBe(0);
  });

  it('5. margin is netted once: gross and net views produce the same net worth', () => {
    const brokerage = account('brk', 'asset', 'brokerage');
    const card = account('card', 'liability', 'credit_card');
    const inputs = [
      { account: brokerage, figure: knownFigure(cents(1229540), prov('2026-12-13')), margin: cents(215000) },
      { account: card, figure: knownFigure(cents(50000), prov('2026-12-13')), margin: cents(0) },
    ];
    const net = computeNetWorth(inputs, 'net');
    const gross = computeNetWorth(inputs, 'gross');
    expect(net.net).toBe(1179540);
    expect(gross.net).toBe(net.net);
    expect(gross.assets.cents).toBe(1444540);
    expect(gross.liabilities.cents).toBe(265000);
  });

  it('6. a manual account superseded by a linked one is not double-counted', () => {
    const linked = account('linked', 'liability', 'installment_loan');
    const manual = account('manual', 'liability', 'installment_loan', { isManual: true, supersededByAccountId: 'linked' });
    const result = computeNetWorth(
      [
        { account: linked, figure: knownFigure(cents(1200000), prov('2026-12-13')), margin: cents(0) },
        { account: manual, figure: knownFigure(cents(1210000), prov('2026-12-01', 'manual')), margin: cents(0) },
      ],
      'net',
    );
    expect(result.liabilities.cents).toBe(1200000);
    expect(result.excludedAccountIds).toEqual(['manual']);
  });

  it('7. pending card transactions count as spending but never move balances', async () => {
    const { balanceTransactions } = await import('@shared/domain/classification');
    const pending = txn({ accountId: 'card', amount: cents(-645), date: d('2026-12-13'), pending: true, categoryId: 'groceries' });
    const posted = txn({ accountId: 'card', amount: cents(-4000), date: d('2026-12-12'), categoryId: 'groceries' });
    expect(balanceTransactions([pending, posted]).map((t) => t.id)).toEqual([posted.id]);
    expect(totalSpending(classifyAll([pending, posted], categories))).toBe(4645);
  });

  it('8. split children sum exactly to the parent and replace it in reporting', () => {
    expect(validateSplit(cents(-18640), [cents(-11215), cents(-7425)])).toEqual({ ok: true });
    expect(validateSplit(cents(-18640), [cents(-11215), cents(-7424)])).toEqual({ ok: false, difference: -1 });
    const parent = txn({ id: 'p', accountId: 'chk', amount: cents(-18640), date: d('2026-11-17'), isSplitParent: true });
    const c1 = txn({ accountId: 'chk', amount: cents(-11215), date: d('2026-11-17'), parentId: 'p', categoryId: 'groceries' });
    const c2 = txn({ accountId: 'chk', amount: cents(-7425), date: d('2026-11-17'), parentId: 'p', categoryId: 'shopping' });
    const rows = classifyAll([parent, c1, c2], categories);
    expect(totalSpending(rows)).toBe(18640);
    expect(spendingByCategory(rows).get('groceries')).toBe(11215);
  });

  it('9. irregular income is never extrapolated into recurring income', () => {
    expect(recurringMonthlyIncome(cents(281550), 14)).toBe(610025);
    const config: PaycheckConfig = { netAmount: cents(281550), fixedSplits: [{ accountId: 'sav', amount: cents(175000) }], remainderAccountId: 'chk', payrollPattern: 'PAYROLL', cadenceDays: 14 };
    const deposits = [
      txn({ accountId: 'sav', amount: cents(175000), date: d('2026-11-20'), description: 'ACME PAYROLL' }),
      txn({ accountId: 'chk', amount: cents(106550), date: d('2026-11-20'), description: 'ACME PAYROLL' }),
      txn({ id: 'annual', accountId: 'chk', amount: cents(333325), date: d('2026-12-11'), description: 'ACME PAYROLL' }),
    ];
    const analysis = recognizePaychecks(deposits, config);
    expect(analysis.irregularIds).toEqual(['annual']);
    expect(analysis.paychecks).toHaveLength(1);
  });
});

describe('paychecks', () => {
  const config: PaycheckConfig = { netAmount: cents(281550), fixedSplits: [{ accountId: 'sav', amount: cents(175000) }], remainderAccountId: 'chk', payrollPattern: 'PAYROLL|DIR DEP', cadenceDays: 14 };
  it('recognises both legs of a split paycheck as one paycheck, even a day apart', () => {
    const analysis = recognizePaychecks(
      [
        txn({ accountId: 'sav', amount: cents(175000), date: d('2026-12-04'), description: 'ACME DIR DEP' }),
        txn({ accountId: 'chk', amount: cents(106550), date: d('2026-12-05'), description: 'ACME DIR DEP' }),
      ],
      config,
    );
    expect(analysis.paychecks).toEqual([expect.objectContaining({ date: '2026-12-04', total: 281550, matchesExpectedNet: true })]);
    expect(analysis.irregularIds).toEqual([]);
  });
  it('does not treat a lone $1,750 deposit as a paycheck', () => {
    const analysis = recognizePaychecks([txn({ accountId: 'sav', amount: cents(175000), date: d('2026-12-04'), description: 'ACME PAYROLL' })], config);
    expect(analysis.paychecks).toHaveLength(0);
    expect(analysis.irregularIds).toHaveLength(1);
  });
  it('infers the next payday strictly after today', () => {
    const paychecks = [{ date: d('2026-12-04'), total: cents(281550), legIds: [], matchesExpectedNet: true }];
    expect(inferPaydays(paychecks, d('2026-12-13'), 14)?.nextPayday).toBe('2026-12-18');
    expect(inferPaydays(paychecks, d('2026-12-18'), 14)?.nextPayday).toBe('2027-01-01');
    expect(inferPaydays([], d('2026-12-13'), 14)).toBeNull();
  });
});

describe('safe to spend', () => {
  const pool = [
    { label: 'Checking', figure: knownFigure(cents(250000), prov('2026-12-13')) },
    { label: 'Savings', figure: knownFigure(cents(400000), prov('2026-12-13')) },
  ];
  it('subtracts bills before payday, accrued reserves and the unfunded emergency target', () => {
    const result = computeSafeToSpend({
      today: d('2026-12-13'),
      nextPayday: d('2026-12-18'),
      pool,
      obligations: [{ label: 'Auto loan', date: d('2026-12-15'), amount: cents(62000), approximate: false }],
      sinkingReserves: [{ label: 'Insurance', accrued: cents(24900) }],
      emergencyTarget: cents(800000),
      emergencyHeldElsewhere: [{ label: 'Emergency Fund', figure: knownFigure(cents(540000), prov('2026-12-13')) }],
    });
    // 650,000 − 62,000 − 24,900 − (800,000 − 540,000) = 303,100
    expect(result.figure.cents).toBe(303100);
    expect(result.daysUntilPayday).toBe(5);
    expect(result.lines.at(-1)?.amount).toBe(303100);
  });
  it('across the payday boundary: the day after payday sees the next cycle’s bills', () => {
    const before = computeSafeToSpend({ today: d('2026-12-17'), nextPayday: d('2026-12-18'), pool, obligations: [], sinkingReserves: [], emergencyTarget: cents(0), emergencyHeldElsewhere: [] });
    const after = computeSafeToSpend({
      today: d('2026-12-18'),
      nextPayday: d('2027-01-01'),
      pool,
      obligations: [
        { label: 'Giving', date: d('2027-01-01'), amount: cents(12500), approximate: false },
        { label: 'Rent', date: d('2026-12-28'), amount: cents(165000), approximate: true },
      ].filter((o) => o.date < d('2027-01-01')),
      sinkingReserves: [],
      emergencyTarget: cents(0),
      emergencyHeldElsewhere: [],
    });
    expect(before.figure.cents).toBe(650000);
    expect(after.figure.cents).toBe(485000);
    expect(after.daysUntilPayday).toBe(14);
  });
  it('is Unknown (never a number) when a pool balance or payday is unknown', () => {
    const unknownPool = computeSafeToSpend({ today: d('2026-12-13'), nextPayday: d('2026-12-18'), pool: [...pool, { label: 'PeerPay', figure: unknownFigure('Not reported') }], obligations: [], sinkingReserves: [], emergencyTarget: cents(0), emergencyHeldElsewhere: [] });
    expect(unknownPool.figure.status).toBe('unknown');
    expect(unknownPool.figure.cents).toBeNull();
    const noPayday = computeSafeToSpend({ today: d('2026-12-13'), nextPayday: null, pool, obligations: [], sinkingReserves: [], emergencyTarget: cents(0), emergencyHeldElsewhere: [] });
    expect(noPayday.figure.status).toBe('unknown');
  });
});

describe('recurring detection', () => {
  const months = (amounts: number[], day: number, merchant: string, startMonth = 1) =>
    amounts.map((amount, i) => txn({ accountId: 'card', amount: cents(-amount), date: d(`2026-${String(startMonth + i).padStart(2, '0')}-${String(day).padStart(2, '0')}`), merchantName: merchant }));
  it('detects monthly, flags a price increase, annualizes', () => {
    const series = detectRecurring(months([1099, 1099, 1099, 1199], 14, 'Tunewave'), d('2026-04-20'));
    expect(series[0]).toEqual(expect.objectContaining({ cadence: 'monthly', priceIncrease: { from: 1099, to: 1199 }, annualized: 14388 }));
  });
  it('detects on/off subscriptions and stopped charges', () => {
    const onOff = [1, 2, 4, 6, 7].map((m) => txn({ accountId: 'card', amount: cents(-2000), date: d(`2026-${String(m).padStart(2, '0')}-09`), merchantName: 'ModelWorks' }));
    expect(detectRecurring(onOff, d('2026-07-20'))[0]?.cadence).toBe('on_off');
    const stopped = detectRecurring(months([799, 799, 799], 21, 'AnimeStream'), d('2026-08-30'));
    expect(stopped[0]?.stopped).toBe(true);
    expect(stopped[0]?.annualized).toBe(0);
  });
  it('detects usage-based bills with variable amounts', () => {
    const series = detectRecurring(months([7200, 9100, 6400, 8300, 10100], 18, 'Prairie Power'), d('2026-05-25'));
    expect(series[0]?.cadence).toBe('usage');
  });
});

describe('provenance and unknowns', () => {
  it('tags figures like the written report', () => {
    expect(provenanceTag(knownFigure(cents(100), prov('2026-12-13')))).toBe('[linked]');
    expect(provenanceTag(knownFigure(cents(100), prov('2026-11-19', 'manual')))).toBe('[manual, as of Nov 19]');
    expect(provenanceTag({ ...knownFigure(cents(100), prov('2026-10-13', 'manual')), status: 'stale', staleDays: 61 })).toBe('[manual, stale 61 days]');
    expect(provenanceTag(unknownFigure('Not linked yet'))).toBe('[unknown: Not linked yet]');
  });
  it('sums exclude unknowns and count them', () => {
    const total = computeNetWorth(
      [
        { account: account('a', 'asset', 'checking'), figure: knownFigure(cents(1000), prov('2026-12-13')), margin: cents(0) },
        { account: account('car', 'asset', 'asset'), figure: unknownFigure('No value'), margin: cents(0) },
      ],
      'net',
    );
    expect(total.net).toBe(1000);
    expect(total.unknownCount).toBe(1);
  });
});

describe('weekly review window', () => {
  it('Monday–Sunday, ending today when today is Sunday', () => {
    expect(reviewWindow(d('2026-12-13'), 1)).toEqual({ start: '2026-12-07', end: '2026-12-13' });
  });
  it('on Saturday the window is the previous full week', () => {
    expect(reviewWindow(d('2026-12-12'), 1)).toEqual({ start: '2026-11-30', end: '2026-12-06' });
  });
  it('on Monday the window is the week that just ended', () => {
    expect(reviewWindow(d('2026-12-14'), 1)).toEqual({ start: '2026-12-07', end: '2026-12-13' });
  });
  it('honours a configurable week start (Sunday–Saturday)', () => {
    expect(reviewWindow(d('2026-12-13'), 0)).toEqual({ start: '2026-12-06', end: '2026-12-12' });
  });
});

describe('weekly review Markdown export', () => {
  const total = { cents: cents(6335470), unknownCount: 3, staleCount: 1, inferredCount: 0, unknownLabels: ['Car', 'Store card', '401(k) loan'] };
  const review: WeeklyReview = {
    weekStart: d('2026-12-07'),
    weekEnd: d('2026-12-13'),
    generatedOn: d('2026-12-13'),
    lastReview: null,
    moneyIn: cents(615952),
    moneyOut: cents(212345),
    typicalIn: cents(247432),
    typicalOut: cents(98000),
    irregularIn: cents(361520),
    transfersOut: cents(0),
    loanPayments: cents(0),
    topSpends: [{ id: 'x', date: d('2026-12-12'), merchant: 'Greenleaf Grocery', categoryId: 'groceries', amount: cents(13790) }],
    budget: { month: '2026-12', spent: cents(413459), budget: cents(371800), overCategories: [{ categoryId: 'shopping', spent: cents(129963), available: cents(15000) }] },
    debt: { total: { cents: cents(2811296), unknownCount: 2, staleCount: 0, inferredCount: 0, unknownLabels: [] }, change: cents(-12345), promo: { label: 'Arcadia Rewards ••5531', status: 'Will miss', requiredPayment: cents(61153) } },
    balanceChanges: [
      { accountId: 'a', label: 'Everyday Checking ••4821', side: 'asset', before: knownFigure(cents(500000), prov('2026-12-06')), after: knownFigure(cents(861208), prov('2026-12-13')), change: cents(361208) },
      { accountId: 'b', label: '401(k) ••6045', side: 'asset', before: knownFigure(cents(1843210), prov('2026-10-13', 'manual')), after: { ...knownFigure(cents(1843210), prov('2026-10-13', 'manual')), status: 'stale', staleDays: 61 }, change: cents(0) },
      { accountId: 'c', label: 'Store Card ••5367', side: 'liability', before: unknownFigure('Not checked'), after: unknownFigure('Not checked'), change: null },
    ],
    dataQuality: [{ label: '401(k) ••6045', detail: 'Balance is stale (61 days old).' }],
    actions: [
      { id: '1', label: 'Resolve: Interest rate conflict', href: '/accounts', done: true },
      { id: '2', label: 'Open promo tracker: Promo will miss', href: '/debt', done: false },
      { id: '3', label: 'Categorize: 3 uncategorized', href: '/transactions', done: false },
    ],
    significant: true,
    significantReasons: ['spending differs from a typical week by 116.7%'],
    unresolvedQuestions: ['Which interest rate is correct for Personal Loan ••1177: 10.24% or 9.49%?'],
    netWorth: total,
  };
  const names = { categories: { groceries: 'Groceries', shopping: 'Shopping' }, accounts: {} };
  it('standard variant matches the snapshot', () => {
    expect(buildReviewMarkdown(review, names, 'standard')).toMatchSnapshot();
  });
  it('detailed variant includes the reason and every balance row', () => {
    const md = buildReviewMarkdown(review, names, 'detailed');
    expect(md).toContain('**Why detailed:**');
    expect(md).toContain('401(k) ••6045');
    expect(md).toContain('[manual, stale 61 days]');
  });
  it('never renders unknown as $0.00', () => {
    const md = buildReviewMarkdown(review, names, 'standard');
    expect(md).toContain('Unknown [unknown: Not checked]');
    expect(md).not.toMatch(/\$0\.00 \[unknown/u);
    expect(md).toContain('excludes 3 unknowns');
  });
});

describe('sums are exact', () => {
  it('sumCents over many small values has no float drift', () => {
    expect(sumCents(Array.from({ length: 1000 }, () => cents(10)))).toBe(10000);
    expect(classify(txn({ accountId: 'x', amount: cents(-1), date: d('2026-01-01'), categoryId: 'groceries' }), categories).spending).toBe(1);
  });
});
