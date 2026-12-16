import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { computeSafeToSpend } from '@shared/domain/safeToSpend';
import { totalDetail } from '@shared/domain/certainty';
import { knownFigure, sumFigures, unknownFigure } from '@shared/domain/provenance';
import { cents, formatMoney } from '@shared/money/cents';
import type { AttentionItem, Overview, SafeToSpend, TimelineEvent } from '@shared/schemas/api';
import type { Figure, Total } from '@shared/schemas/primitives';
import { MemoryRouter } from 'react-router';
import { calendarDate } from '@shared/dates/calendar';
import { basisPoints } from '@shared/money/rates';
import { CategoryIconTile } from '@web/components/category';
import { CertaintyKey } from '@web/components/certainty';
import { NeedsAttention } from '@web/components/overview/needs-attention';
import { NetWorthPanel } from '@web/components/overview/net-worth-panel';
import { ThisMonth } from '@web/components/overview/this-month';
import { NextThirtyDays } from '@web/components/overview/next-thirty-days';
import { SafeToSpendPanel } from '@web/components/overview/safe-to-spend';
import { certaintyDetail, CertainMoney, FigureValue, TodayContext, Money, RateValue, TotalNote, TotalValue } from '@web/components/money';
import { Badge } from '@web/components/ui/badge';
import { Button } from '@web/components/ui/button';
import { Card } from '@web/components/ui/card';
import { ProgressBar } from '@web/components/ui/controls';
import { TooltipProvider } from '@web/components/ui/tooltip';

const render = (node: React.ReactNode) => renderToStaticMarkup(<TooltipProvider>{node}</TooltipProvider>);
const prov = (source: 'plaid' | 'manual', asOf: string, confidence: 'verified' | 'inferred' = 'verified') => ({ source, asOf: calendarDate(asOf), retrievedAt: asOf, confidence, evidenceNote: null });

describe('shared controls', () => {
  it('only urgent buttons and flagged badges use the flag fill', () => {
    expect(render(<Button variant="urgent">Resolve</Button>)).toContain('bg-flag');
    expect(render(<Button>Review</Button>)).not.toContain('flag');
    expect(render(<Badge tone="flag">Over</Badge>)).toContain('text-flag');
    expect(render(<Badge>On track</Badge>)).not.toContain('flag');
  });
  it('sections have no card chrome', () => {
    expect(render(<Card>x</Card>)).not.toMatch(/border|shadow|bg-surface|rounded/u);
  });
  it('category icons are neutral outside charts', () => {
    const html = render(<CategoryIconTile icon="home" />);
    expect(html).toContain('<svg');
    expect(html).not.toContain('--cat-');
  });
  it('progress is drawn with square ends', () => {
    const html = render(<ProgressBar valueBps={5000} label="Half" />);
    expect(html).toContain('width:50%');
    expect(html).not.toContain('rounded');
  });
});

describe('safe to spend panel', () => {
  const data = (figure: Partial<Figure>, overrides: Partial<SafeToSpend> = {}): SafeToSpend => ({
    figure: { status: 'known', cents: cents(1596477), explanation: 'Cash minus bills.', provenance: { ...prov('manual', '2026-12-14'), source: 'derived' }, staleDays: null, ...figure },
    nextPayday: calendarDate('2026-12-18'),
    daysUntilPayday: 4, cashAsOf: null, caveat: null, reserve: null,
    lines: [
      { kind: 'cash', label: 'Everyday Checking', detail: null, amount: cents(2049999) },
      { kind: 'obligation', label: 'Auto loan', detail: 'Due Dec 15', amount: cents(-52000) },
      { kind: 'reserve', label: 'Auto insurance reserve', detail: null, amount: cents(-24900) },
      { kind: 'reserve', label: 'Seminary tuition reserve', detail: null, amount: cents(-99200) },
      { kind: 'obligation', label: 'Rent', detail: null, amount: cents(-277422) },
    ],
    ...overrides,
  });
  it('keeps real estimated bills uncertain and the emergency gap outside held cash', () => {
    const today = calendarDate('2026-12-13');
    const result = computeSafeToSpend({
      today, nextPayday: calendarDate('2026-12-18'), transactionsGap: null, sinkingReserves: [],
      pool: [{ label: 'Cash', figure: knownFigure(cents(10000), prov('plaid', '2026-11-23')) }],
      obligations: [{ label: 'Bill', date: today, amount: cents(2500), paid: null, approximate: true }],
      emergency: { target: cents(6000), heldElsewhere: [{ label: 'Reserve', figure: knownFigure(cents(1000), null) }] },
    });
    const html = render(<SafeToSpendPanel data={result} />);
    for (const text of ['line-inferred', 'Includes estimated bills', 'Cash as of Nov 23', '$75.00', '$25.00', '$50.00 short of target']) expect(html).toContain(text);
  });
  it('shows the amount, what is held back and why', () => {
    const html = render(<SafeToSpendPanel data={data({})} />);
    expect(html).toMatch(/<h2[^>]*>Safe to spend until Friday’s paycheck/u);
    expect(html).toContain('line-worked-out');
    for (const text of ['$15,964.77', '$4,535.22', 'Auto loan', 'Auto insurance reserve', 'Seminary tuition reserve', 'Rent', 'drawn to scale']) expect(html).toContain(text);
  });
  it('an unknown result is a gap with its reason, never $0.00', () => {
    const html = render(<SafeToSpendPanel data={data({ status: 'unknown', cents: null, explanation: 'Balance unknown for Savings.' })} />);
    expect(html).toContain('hatch-unknown');
    expect(html).toContain('Balance unknown for Savings.');
    expect(html).toContain('Auto loan');
    expect(html).not.toContain('$0.00');
    expect(html).not.toContain('drawn to scale');
  });
  it('a stale or inferred result says so in words and in its line', () => {
    const stale = render(<SafeToSpendPanel data={data({ status: 'stale', staleDays: 5 })} />);
    expect(stale).toContain('line-stale');
    expect(stale).toContain('Uses a stale balance');
    const inferred = render(<SafeToSpendPanel data={data({ provenance: prov('manual', '2026-12-14', 'inferred') })} />);
    expect(inferred).toContain('line-inferred');
    expect(inferred).toContain('Uses an inferred balance');
  });
  it('keeps the missing payday explanation even with no amount', () => {
    const html = render(<SafeToSpendPanel data={data({ status: 'unknown', cents: null, explanation: 'Next payday is unknown.' }, { nextPayday: null, daysUntilPayday: null, lines: [] })} />);
    expect(html).toContain('Payday not detected yet');
    expect(html).toContain('Next payday is unknown.');
  });
  it('a shortfall has no usable-money region', () => {
    const html = render(<SafeToSpendPanel data={data({ cents: cents(-31000) }, { lines: [{ kind: 'cash', label: 'Checking', detail: null, amount: cents(100000) }, { kind: 'obligation', label: 'Rent', detail: null, amount: cents(-131000) }] })} />);
    expect(html).toContain('−$310.00');
    expect(html).toContain('Bills and reserves are $310.00 more than your cash.');
    expect(html).not.toContain('bg-water');
  });
});

describe('next 30 days', () => {
  const today = calendarDate('2026-12-14');
  const event = (date: string, label: string, amount: number | null, kind: TimelineEvent['kind'] = 'bill'): TimelineEvent => ({ date: calendarDate(date), kind, label, amount: amount === null ? null : cents(amount), approximate: kind === 'payday', paid: false });
  it('lists every event for screen readers and hides the drawing from them', () => {
    const html = render(<NextThirtyDays today={today} nextPayday={calendarDate('2026-12-18')} events={[event('2026-12-15', 'Auto loan', 52000), event('2026-12-18', 'Payday', 247432, 'payday'), event('2026-12-20', 'Water', null)]} />);
    expect(html).toContain('id="timeline"');
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/u);
    const list = html.slice(html.indexOf('<ol'));
    for (const text of ['Auto loan', '$520.00', 'Payday', '+$2,474.32', 'Water', 'Unknown', 'Tue, Dec 15']) expect(list).toContain(text);
    expect(list).not.toContain('$0.00');
    expect(list, 'the list can be hidden, so it holds no tab stops').not.toContain('tabindex');
  });
  it('distinguishes unknown payment status from an unpaid bill', () => {
    const html = render(<NextThirtyDays today={today} nextPayday={null} events={[{ ...event(today, 'Bill', 500), paid: null }]} />);
    expect(html).toContain('Can’t tell if paid');
  });
  it('keeps commitments with no date or amount visible beside an empty schedule', () => {
    const html = render(<NextThirtyDays today={today} events={[]} nextPayday={null} undated={[{ label: 'Electric', kind: 'bill', amount: null, approximate: false, paid: null }]} />);
    for (const words of ['Due date not set', 'Electric', 'Can’t tell if paid', 'Unknown']) expect(html).toContain(words);
  });
  it('says when nothing is scheduled', () => {
    expect(render(<NextThirtyDays today={today} nextPayday={null} events={[]} />)).toContain('Nothing scheduled');
  });
});

describe('needs attention', () => {
  const item = (severity: AttentionItem['severity'], title: string): AttentionItem => ({ id: title, kind: 'conflict', severity, title, reason: 'Because.', action: { label: 'Open', href: '/debt' }, rank: 1 });
  it('only high severity gets the urgent button, and every severity is spoken', () => {
    const row = (severity: AttentionItem['severity']) => render(<MemoryRouter><NeedsAttention items={[item(severity, 'Rate conflict')]} /></MemoryRouter>);
    expect(row('high')).toContain('bg-flag');
    expect(row('high')).toContain('High priority:');
    expect(row('medium')).not.toContain('bg-flag');
    expect(row('medium')).toContain('Medium priority:');
  });
});

describe('net worth panel', () => {
  const total = (overrides: Partial<Total>): Total => ({ cents: cents(100000), unknownCount: 0, staleCount: 0, inferredCount: 0, unknownLabels: [], ...overrides });
  const today = calendarDate('2026-12-13');
  const change = { from: calendarDate('2026-11-13'), to: today, compared: 1, leftOut: 0, amount: null };
  const panel = (netWorth: Partial<Overview['netWorth']>, changeThisMonth: number | null = 0) =>
    render(<NetWorthPanel today={today} netWorth={{ total: total({}), assets: total({}), liabilities: total({ cents: cents(40000) }), net: cents(60000), recorded: null, change, ...netWorth }} debt={{ total: netWorth.liabilities ?? total({ cents: cents(40000) }), recorded: null, change: { ...change, amount: changeThisMonth === null ? null : cents(changeThisMonth) }, marginExcluded: cents(0) }} />);
  it('dates incomplete comparisons and names the accounts left out by count', () => {
    const last = calendarDate('2026-11-23');
    const html = panel({ recorded: { oldest: change.from, newest: last }, change: { ...change, amount: cents(42), leftOut: 1, to: last } });
    expect(html).toContain('Balances from Nov 13 to Nov 23');
    expect(html).toContain('Based on 1 of 2 accounts');
    expect(html).toContain('from Nov 13 to Nov 23');
  });
  it('lists four unknown balances, then counts the rest', () => {
    const labels = ['Car', 'Boat', 'Store card', 'Loan', 'Pension', 'Coins'];
    const html = panel({ total: total({ unknownCount: 6, unknownLabels: labels }) });
    for (const label of labels.slice(0, 4)) expect(html).toContain(`>${label}<`);
    expect(html).not.toContain('>Pension<');
    expect(html).toContain('and 2 more');
  });
  it('shows debts as money owed', () => {
    expect(panel({})).toContain('−$400.00');
  });
  it('does not claim $0.00 when every balance is unknown', () => {
    const nothing = total({ cents: cents(0), unknownCount: 1, unknownLabels: ['Car'] });
    // The server reports a change of 0 here: nothing was known then, and nothing is known now.
    const html = panel({ total: nothing, assets: nothing, liabilities: nothing, net: cents(0), change: { ...change, amount: cents(0) } }, 0);
    expect(html).not.toContain('$0.00');
    expect(html).not.toContain('Unchanged');
  });
  it.each([
    [84290, 'Up $842.90 this month'],
    [-84290, 'Down $842.90 this month'],
    [0, 'Unchanged this month'],
    [null, 'No balances recorded this month'],
  ])('a debt change of %s reads "%s"', (change, words) => {
    expect(panel({}, change)).toContain(words);
  });
});

describe('this month', () => {
  const month: Overview['monthSpending'] = { month: '2026-12', coverage: { status: 'complete', from: null, through: null, missing: [], note: null }, available: null, budgetedSpent: null, spent: cents(0), pendingIncluded: cents(0), budget: null, paceTarget: null, paceStatus: 'no_budget', dayOfMonth: 14, daysInMonth: 31 };
  it('is unknown, not $0.00, when no transactions have ever arrived', () => {
    const html = render(<ThisMonth month={{ ...month, spent: null, coverage: { ...month.coverage, status: 'none', note: 'No transactions yet' } }} categories={[]} />);
    expect(html).toContain('Unknown');
    expect(html).toContain('No transactions yet');
    expect(html).not.toContain('line-worked-out');
    expect(html).not.toMatch(/>\$0\.00</u);
  });
  it('only reports a proven budgeted overage during a partial month', () => {
    const partial = { ...month, coverage: { ...month.coverage, status: 'partial' as const, note: 'Through Dec 10' }, budget: cents(10000), available: cents(11000), spent: cents(24000) };
    const view = (over: boolean) => render(<ThisMonth categories={[]} month={{ ...partial, budgetedSpent: cents(over ? 12000 : 8000), paceStatus: over ? 'over' : 'unknown' }} />);
    expect(view(false)).toContain('Through Dec 10');
    expect(view(false)).not.toMatch(/\bpace\b|Over budget|progressbar/iu);
    expect(view(true)).toContain('Over budget by $10.00 in the dates covered');
    expect(view(true)).toContain('plus rollover');
    expect(view(true)).not.toContain('progressbar');
  });
  it('is a real zero once there is history', () => {
    expect(render(<ThisMonth month={month} categories={[]} />)).toMatch(/\$0\.00/u);
  });
});

describe('certainty key', () => {
  it('explains all six marks', () => {
    const html = render(<CertaintyKey />);
    for (const label of ['How well it’s known', 'Balances, rates and totals', 'Linked', 'Worked out', 'Entered by you', 'Stale', 'Inferred', 'Unknown']) expect(html).toContain(label);
    for (const line of ['line-worked-out', 'line-entered', 'line-stale', 'line-inferred', 'hatch-unknown']) expect(html).toContain(line);
  });
});

describe('provenance rendering rules', () => {
  it('unknown renders "Unknown" with its reason and never $0.00', () => {
    const html = render(<FigureValue figure={unknownFigure('Not linked yet')} />);
    expect(html).toContain('Unknown');
    expect(html).toContain('Not linked yet');
    expect(html).not.toContain('$0.00');
  });
  it('linked values have no line and no words', () => {
    const html = render(<FigureValue figure={knownFigure(cents(123456), prov('plaid', '2026-12-13'))} />);
    expect(html).toContain('$1,234.56');
    expect(html).not.toMatch(/line-(entered|stale|inferred|worked-out)/u);
    expect(html).not.toMatch(/Entered|Stale/u);
  });
  it('linked and imported values older than today show their date', () => {
    const at = (today: string, node: React.ReactNode) => render(<TodayContext.Provider value={calendarDate(today)}>{node}</TodayContext.Provider>);
    expect(at('2026-12-13', <FigureValue figure={knownFigure(cents(500), prov('plaid', '2026-11-20'))} />)).toContain('Linked · as of Nov 20');
    expect(at('2026-12-13', <FigureValue figure={knownFigure(cents(500), { ...prov('plaid', '2026-11-20'), source: 'import' })} />)).toContain('Imported · as of Nov 20');
    expect(at('2026-12-13', <FigureValue figure={knownFigure(cents(500), prov('plaid', '2026-12-13'))} />)).not.toContain('as of');
  });
  it('manual values get a solid line and say when you entered them', () => {
    const html = render(<FigureValue figure={knownFigure(cents(500), prov('manual', '2026-11-19'))} />);
    expect(html).toContain('Entered by you, Nov 19');
    expect(html).toContain('line-entered');
  });
  it('stale values get a dashed line and say how old they are', () => {
    const html = render(<FigureValue figure={{ ...knownFigure(cents(500), prov('manual', '2026-11-19')), status: 'stale', staleDays: 24 }} />);
    expect(html).toContain('Stale, 24 days old');
    expect(html).toContain('line-stale');
  });
  it('a stale estimate keeps its method in the tooltip', () => {
    const figure: Figure = { status: 'stale', cents: cents(500), explanation: 'Estimated from the card balance.', provenance: { ...prov('manual', '2026-12-14', 'inferred'), source: 'derived' }, staleDays: 9 };
    expect(certaintyDetail('stale', figure.explanation, figure.provenance)).toBe('Built from a balance older than the staleness threshold. Estimated from the card balance.');
  });
  it('inferred values get a dotted line', () => {
    const html = render(<FigureValue figure={{ ...knownFigure(cents(880000), prov('plaid', '2026-12-13', 'inferred')), explanation: 'Estimated' }} />);
    expect(html).toContain('line-inferred');
  });
  it('negatives use a true minus sign and no alarm color', () => {
    const html = render(<Money cents={cents(-123456)} />);
    expect(html).toContain('−$1,234.56');
    expect(html).not.toMatch(/text-(negative|flag)/u);
    expect(formatMoney(cents(0))).toBe('$0.00');
  });
  it('totals say what they exclude', () => {
    const html = render(<TotalNote total={{ cents: cents(100), unknownCount: 3, staleCount: 1, inferredCount: 0, unknownLabels: ['Car'] }} />);
    expect(html).toContain('excludes 3 unknowns');
    expect(html).toContain('includes 1 stale');
  });
  it('every line has matching screen-reader text', () => {
    const html = render(<CertainMoney cents={cents(100)} certainty="worked_out" />);
    expect(html).toContain('line-worked-out');
    expect(html).toMatch(/sr-only[^>]*>[^<]*Worked out/u);
  });
  it('a stale total is dashed even though it is a sum', () => {
    const html = render(<TotalValue total={{ cents: cents(100), unknownCount: 0, staleCount: 1, inferredCount: 0, unknownLabels: [] }} />);
    expect(html).toContain('line-stale');
    expect(html).not.toContain('line-worked-out');
  });
  it('the tooltip on a total says what weakens it', () => {
    const total = { cents: cents(100), unknownCount: 0, staleCount: 0, inferredCount: 0, unknownLabels: [] };
    expect(totalDetail(total)).toBe('The sum of every balance.');
    expect(totalDetail({ ...total, unknownCount: 2 })).toBe('The sum of the known balances. 2 unknown balances are left out.');
    expect(totalDetail({ ...total, staleCount: 1 })).toBe('The sum includes 1 stale balance.');
    expect(totalDetail({ ...total, staleCount: 2, inferredCount: 1, unknownCount: 1 })).toBe('The sum includes 2 stale balances and 1 inferred balance. 1 unknown balance is left out.');
  });
  it('a zero total that excludes unknowns is unknown, not $0.00', () => {
    const html = render(<TotalValue total={{ cents: cents(0), unknownCount: 2, staleCount: 0, inferredCount: 0, unknownLabels: ['Car', 'Loan'] }} />);
    expect(html).toContain('Unknown');
    expect(html).not.toContain('$0.00');
  });
  it('a zero total with nothing unknown is a real zero', () => {
    const html = render(<TotalValue total={{ cents: cents(0), unknownCount: 0, staleCount: 0, inferredCount: 0, unknownLabels: [] }} />);
    expect(html).toContain('$0.00');
  });
  it('a conflicting rate says so', () => {
    const html = render(<RateValue rate={{ status: 'conflict', bps: null, explanation: 'Two sources disagree', provenance: null, staleDays: null, label: null, candidates: [] }} />);
    expect(html).toContain('Conflict');
  });
  it('a rate you entered gets the same line and words as a balance', () => {
    const html = render(<RateValue rate={{ status: 'known', bps: basisPoints(740), explanation: null, provenance: prov('manual', '2026-12-01'), staleDays: null, label: null, candidates: [] }} />);
    expect(html).toContain('7.40%');
    expect(html).toContain('line-entered');
    expect(html).toContain('Entered by you, Dec 1');
  });
});

describe('confidence and dates on older balances', () => {
  const conditional = knownFigure(cents(500), { ...prov('manual', '2026-11-23'), confidence: 'conditional' });
  it('counts included conditional balances without changing amounts or counting unknowns', () => {
    const excluded = unknownFigure('Missing', conditional.provenance);
    const total = sumFigures([{ label: 'A', figure: conditional }, { label: 'B', figure: excluded }]);
    expect(total).toEqual({ cents: cents(500), staleCount: 0, unknownCount: 1, unknownLabels: ['B'], inferredCount: 1 });
  });
  it('keeps the date and weakest mark for a conditional entry', () => {
    const html = render(<TodayContext.Provider value={calendarDate('2026-12-13')}><FigureValue figure={conditional} /></TodayContext.Provider>);
    expect(html).toContain('Nov 23');
    expect(html).toContain('line-inferred');
    expect(html).not.toMatch(/line-entered|Linked/u);
  });
  it('does not invent today while metadata loads', () => {
    const figure = knownFigure(cents(500), prov('plaid', '2026-11-23'));
    expect(render(<FigureValue figure={figure} />)).not.toContain('Linked · as of');
  });
  it('shows the age of a stale balance ahead of conditional confidence', () => {
    const html = render(<FigureValue figure={{ ...conditional, status: 'stale', staleDays: 32 }} />);
    expect(html).toContain('line-stale');
    expect(html).toContain('Stale, 32 days old');
  });
});
