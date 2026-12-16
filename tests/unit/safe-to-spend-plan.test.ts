import { describe, expect, it } from 'vitest';
import { calendarDate } from '@shared/dates/calendar';
import { knownFigure, unknownFigure } from '@shared/domain/provenance';
import { computeSafeToSpend, type SafeToSpendInput } from '@shared/domain/safeToSpend';
import { safeToSpendPlan } from '@shared/domain/safeToSpendPlan';
import { cents } from '@shared/money/cents';
import type { SafeToSpend } from '@shared/schemas/api';

type Line = SafeToSpend['lines'][number];
const line = (kind: Line['kind'], label: string, amount: number, detail: string | null = null): Line => ({ kind, label, detail, amount: cents(amount) });

function safe(result: number, lines: readonly Line[], overrides: Partial<SafeToSpend> = {}): SafeToSpend {
  return {
    figure: { status: 'known', cents: cents(result), explanation: null, provenance: { source: 'derived', asOf: calendarDate('2026-12-14'), retrievedAt: '2026-12-14', confidence: 'verified', evidenceNote: null }, staleDays: null },
    nextPayday: calendarDate('2026-12-18'),
    daysUntilPayday: 4, cashAsOf: null, caveat: null, reserve: null,
    lines: [...lines, line('result', 'Safe to spend', result)],
    ...overrides,
  };
}

const demo = safe(1596477, [
  line('cash', 'Lakeshore Bank Everyday Checking ••4821', 861208),
  line('cash', 'Meridian Online High-Yield Savings ••7402', 1188791),
  line('obligation', 'Auto loan', -52000, 'Due Dec 15'),
  line('reserve', 'Auto insurance reserve', -24900, 'Accrued to date'),
  line('reserve', 'Seminary tuition reserve', -99200, 'Accrued to date'),
  line('obligation', 'Rent', -277422, 'Due Dec 16'),
]);

/** Cash with a single held amount, so `safeCents` of it is left. */
const split = (cashCents: number, safeCents: number) => safeToSpendPlan(safe(safeCents, [line('cash', 'Checking', cashCents), line('obligation', 'Rent', safeCents - cashCents)]));

describe('safe to spend plan', () => {
  it('splits the demo cash into what is free and what is held back', () => {
    const plan = safeToSpendPlan(demo);
    expect(plan).toMatchObject({ kind: 'split', heading: 'Safe to spend until Friday’s paycheck', amount: 1596477, heldTotal: 453522, safeShareBps: 7788, sideBySide: true });
    if (plan.kind !== 'split') throw new Error('expected a split');
    expect(plan.held.lines.map((l) => l.amount)).toEqual([277422, 99200, 52000, 24900]);
    expect(plan.held.lines[2]).toEqual({ label: 'Auto loan', detail: 'Due Dec 15', amount: 52000, estimated: false });
    expect(plan.source).toBe('From $20,499.99 in Lakeshore Bank Everyday Checking ••4821 and Meridian Online High-Yield Savings ••7402.');
  });

  it.each([
    [549900, false],
    [550000, true],
    [800000, true],
    [800100, false],
  ])('%i cents free of $10,000.00 sits side by side: %s', (safeCents, sideBySide) => {
    expect(split(1000000, safeCents)).toMatchObject({ kind: 'split', sideBySide });
  });

  it('stacks an amount too long for the side-by-side layout', () => {
    expect(split(160000000, 99999999)).toMatchObject({ kind: 'split', sideBySide: true });
    expect(split(160000000, 100000000)).toMatchObject({ kind: 'split', sideBySide: false });
  });

  it('lists the five largest held amounts and sums the rest', () => {
    const held = [100, 200, 300, 400, 500, 600, 700, 0].map((amount, i) => line('reserve', `Reserve ${i}`, -amount));
    const plan = safeToSpendPlan(safe(7200, [line('cash', 'Checking', 10000), ...held]));
    if (plan.kind !== 'split') throw new Error('expected a split');
    expect(plan.held.lines.map((l) => l.amount)).toEqual([700, 600, 500, 400, 300]);
    expect(plan.held).toMatchObject({ moreCount: 2, moreTotal: 300 });
    expect(plan.heldTotal).toBe(2800);
  });

  it('names one account, or counts three or more', () => {
    expect(split(1000000, 600000)).toMatchObject({ source: 'From $10,000.00 in Checking.' });
    const three = safe(20000, [line('cash', 'A', 10000), line('cash', 'B', 10000), line('cash', 'C', 10000), line('obligation', 'Rent', -10000)]);
    expect(safeToSpendPlan(three)).toMatchObject({ source: 'From $300.00 in 3 accounts.' });
  });

  it('has nothing held back', () => {
    expect(safeToSpendPlan(safe(10000, [line('cash', 'Checking', 10000), line('reserve', 'Set-aside', 0)]))).toMatchObject({ kind: 'open', amount: 10000 });
  });

  it('is short when bills and reserves exceed cash', () => {
    expect(safeToSpendPlan(safe(-31000, [line('cash', 'Checking', 100000), line('obligation', 'Rent', -131000)]))).toMatchObject({
      kind: 'short',
      heading: 'Nothing is safe to spend until Friday’s paycheck',
      amount: -31000,
      heldTotal: 131000,
      note: 'Bills and reserves are $310.00 more than your cash.',
    });
  });

  it('is short at exactly zero', () => {
    expect(split(100000, 0)).toMatchObject({ kind: 'short', amount: 0, note: 'Bills and reserves use all of your cash.' });
  });

  it('blames the overdraft, not the bills, when cash itself is negative', () => {
    expect(safeToSpendPlan(safe(-5000, [line('cash', 'Checking', -5000)]))).toMatchObject({ kind: 'short', note: 'Your accounts are overdrawn by $50.00.' });
    expect(safeToSpendPlan(safe(-15000, [line('cash', 'Checking', -5000), line('obligation', 'Rent', -10000)]))).toMatchObject({ kind: 'short', amount: -15000, note: 'Your accounts are overdrawn by $50.00.' });
  });

  it('keeps the known lines when the result is unknown, and gives no total', () => {
    const input = safe(0, [line('cash', 'Checking', 10000), line('obligation', 'Rent', -4000)]);
    const plan = safeToSpendPlan({ ...input, figure: { status: 'unknown', cents: null, explanation: 'Balance unknown for Savings.', provenance: null, staleDays: null } });
    expect(plan).toMatchObject({ kind: 'unknown', reason: 'Balance unknown for Savings.', held: { lines: [{ label: 'Rent', amount: 4000 }] } });
    expect(plan).not.toHaveProperty('heldTotal');
  });

  it('lists every held amount for the explanation, not only the five largest', () => {
    const held = [100, 200, 300, 400, 500, 600, 700].map((amount, i) => line('reserve', `Reserve ${i}`, -amount));
    const plan = safeToSpendPlan(safe(7200, [line('cash', 'Checking', 10000), ...held]));
    if (plan.kind !== 'split') throw new Error('expected a split');
    expect(plan.held.all).toHaveLength(7);
  });

  it('says there is no cash, not that bills used it, when nothing is held back', () => {
    expect(safeToSpendPlan(safe(0, [line('cash', 'Checking', 0)]))).toMatchObject({ kind: 'short', note: 'There is no cash in your accounts.' });
  });

  it('is unknown, not zero or negative, when no account counts toward it', () => {
    const reason = 'No account counts toward Safe to spend. Choose one in Accounts & Sync.';
    expect(safeToSpendPlan(safe(0, []))).toMatchObject({ kind: 'unknown', reason });
    const withBills = safeToSpendPlan(safe(-52000, [line('obligation', 'Auto loan', -52000)]));
    expect(withBills).toMatchObject({ kind: 'unknown', reason, held: { lines: [{ label: 'Auto loan' }] } });
    expect(withBills).not.toHaveProperty('amount');
  });

  it.each([
    ['2026-12-14', 0, 'Safe to spend until today’s paycheck'],
    ['2026-12-15', 1, 'Safe to spend until Tuesday’s paycheck'],
    ['2026-12-20', 6, 'Safe to spend until Sunday’s paycheck'],
    ['2027-01-01', 18, 'Safe to spend until the Jan 1 paycheck'],
    ['2026-12-21', 7, 'Safe to spend until the Dec 21 paycheck'],
  ])('payday %s in %i days reads "%s"', (date, days, heading) => {
    expect(safeToSpendPlan({ ...demo, nextPayday: calendarDate(date), daysUntilPayday: days }).heading).toBe(heading);
  });

  it('does not mention a paycheck when none is known', () => {
    const plan = safeToSpendPlan({ figure: { status: 'unknown', cents: null, explanation: 'Next payday is unknown.', provenance: null, staleDays: null }, nextPayday: null, daysUntilPayday: null, cashAsOf: null, caveat: null, reserve: null, lines: [] });
    expect(plan).toMatchObject({ kind: 'unknown', heading: 'Safe to spend', held: { lines: [], moreCount: 0 } });
  });
});

describe('how certain the safe-to-spend figures are', () => {
  const today = calendarDate('2026-12-14');
  const plaid = { source: 'plaid' as const, asOf: today, retrievedAt: '2026-12-14', confidence: 'verified' as const, evidenceNote: null };
  const stale = { ...knownFigure(cents(500000), plaid), status: 'stale' as const, staleDays: 40 };
  /** Through the server's own calculation, so the lines are the real ones. */
  const plan = (overrides: Partial<SafeToSpendInput>) => {
    const nextPayday = calendarDate('2026-12-18');
    return safeToSpendPlan(
      computeSafeToSpend({
        today,
        nextPayday,
        pool: [{ label: 'Checking', figure: knownFigure(cents(2000000), plaid) }],
        obligations: [{ label: 'Auto loan', date: calendarDate('2026-12-15'), amount: cents(52000), paid: false, approximate: false }],
        sinkingReserves: [],
        transactionsGap: null,
        emergency: { target: cents(817422), heldElsewhere: [{ label: 'Emergency Fund', figure: knownFigure(cents(540000), plaid) }] },
        ...overrides,
      }),
    );
  };

  it('is worked out from known amounts', () => {
    expect(plan({})).toMatchObject({ kind: 'split', certainty: 'worked_out', doubt: null });
  });
  it('leaves out the emergency reserve when the balance behind it is unknown', () => {
    const result = plan({ emergency: { target: cents(817422), heldElsewhere: [{ label: 'Emergency Fund', figure: unknownFigure('Not checked yet.') }] } });
    expect(result.kind).toBe('split');
    if (result.kind !== 'split') throw new Error('expected split');
    expect(result.held.lines.map((l) => l.label)).toEqual(['Auto loan']);
  });
  it('an estimated bill makes the result an estimate', () => {
    const result = plan({ obligations: [{ label: 'Electric', date: calendarDate('2026-12-16'), amount: cents(7500), paid: false, approximate: true }] });
    expect(result).toMatchObject({ certainty: 'inferred', doubt: 'Includes estimated bills.' });
    if (result.kind !== 'split') throw new Error('expected a split');
    expect(result.held.lines.find((l) => l.label === 'Electric')).toMatchObject({ estimated: true });
    expect(result.held.lines.find((l) => l.label === 'Emergency reserve')).toBeUndefined();
  });
  it('a stale emergency balance does not weaken spendable cash', () => {
    expect(plan({ emergency: { target: cents(817422), heldElsewhere: [{ label: 'Emergency Fund', figure: stale }] } })).toMatchObject({ certainty: 'worked_out', doubt: null });
  });
});
