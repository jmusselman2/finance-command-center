/** What each page may claim when the data stopped 20 days ago (see agedDb). */
import { and, eq, lt } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { addDays, calendarDate } from '@shared/dates/calendar';
import { rolloverCarry } from '@shared/domain/budgets';
import { balanceAsOf, netWorthSeries } from '@shared/domain/networth';
import { cents, formatMoney } from '@shared/money/cents';
import { basisPoints } from '@shared/money/rates';
import * as t from '@server/db/schema';
import { listSnapshots, setSetting, writeBalance } from '@server/db/repo';
import { DEFAULT_SETTINGS } from '@shared/schemas/api';
import { budgetsResponse, upsertBudget } from '@server/services/budgets';
import { plannerDebts, promoTrackers } from '@server/services/debt';
import { addContribution, essentialMonthly, goalsResponse } from '@server/services/goals';
import { loadLedger, reclassify, reclassifyOnRulesChange } from '@server/services/ledger';
import { recurringResponse } from '@server/services/recurring';
import { patchTransaction } from '@server/services/transactions';
import { totalSpending } from '@shared/domain/classification';
import { overview } from '@server/services/overview';
import { cashFlowResponse, givingResponse, netWorthResponse } from '@server/services/reports';
import { reviewMarkdown, weeklyReview } from '@server/services/review';
import { agedDb, demoDb, emptyDb, NOW_ISO, TODAY } from '../helpers/db';

const { db } = agedDb();
const ledger = loadLedger(db, TODAY);

describe('aged data: spending', () => {
  it('overview: December spending is unknown, with no pace verdict', () => {
    const { monthSpending, dataSpan } = overview(db, ledger);
    expect(monthSpending).toMatchObject({ month: '2026-12', spent: null, paceStatus: 'unknown', paceTarget: null });
    expect(monthSpending.coverage.note).toBe('No data for this period. Transactions cover Oct 1 – Nov 23, 2026.');
    expect(dataSpan).toEqual({ from: '2026-10-01', through: '2026-11-23' });
  });

  it('cash flow: opens on the latest month with data, and uncovered months are null, not zero', () => {
    const flow = cashFlowResponse(ledger, null);
    expect(flow.selectedMonth).toBe('2026-11');
    for (const month of flow.months) {
      const covered = month.month === '2026-10' || month.month === '2026-11';
      expect([month.month, month.income === null, month.spending === null, month.net === null]).toEqual([month.month, !covered, !covered, !covered]);
    }
    expect(flow.months.find((m) => m.month === '2026-11')?.coverage.status).toBe('partial');
    expect(cashFlowResponse(ledger, '2026-12')).toMatchObject({ selectedMonth: '2026-12', debtPayments: null, giving: null });
  });

  it('budgets: no spending, pace or last-month figure the data can’t support', () => {
    const december = budgetsResponse(db, ledger, '2026-12');
    expect(december.totals.spent).toBeNull();
    for (const line of december.lines) {
      expect(line).toMatchObject({ spent: null, remaining: null, lastMonth: null, averageMonths: 1 });
      expect(['unknown', 'no_budget']).toContain(line.status);
    }
    // November is partly covered: show what is known, and no verdict except an overage the seen
    // spending already shows. October backs the comparison.
    const november = budgetsResponse(db, ledger, '2026-11');
    expect(november.lines.length).toBeGreaterThan(0);
    for (const line of november.lines) {
      expect(line.spent).not.toBeNull();
      expect(line.lastMonth).not.toBeNull();
      expect(line).toMatchObject({ remaining: null, usedBps: null, paceTarget: null });
      if (line.status === 'over') expect(line.spent!).toBeGreaterThan(line.available!);
      else expect(['unknown', 'no_budget']).toContain(line.status);
    }
  });

  it('budgets: an uncovered month never carries its budget forward as unspent', () => {
    const budgets = [{ month: '2026-11' as const, categoryId: 'x', amount: cents(10000), rollover: true }];
    expect(rolloverCarry(budgets, new Map(), 'x', '2026-12', () => 'none')).toBeNull();
    expect(rolloverCarry(budgets, new Map(), 'x', '2026-12', () => 'complete')).toBe(10000);
  });

  it('averages use fully covered months only and say how many', () => {
    const groceries = essentialMonthly(ledger).breakdown.find((line) => line.label === 'Groceries');
    expect(groceries?.basis).toBe('1-month average');
  });

  it('weekly review: an uncovered week is unknown and can’t be significant for its spending', () => {
    const review = weeklyReview(db, ledger);
    expect(review).toMatchObject({ moneyIn: null, moneyOut: null, transfersOut: null, loanPayments: null, topSpends: [], moneySource: null });
    expect(review.significantReasons.join()).not.toMatch(/spending/u);
    const markdown = reviewMarkdown(db, ledger, 'standard');
    expect(markdown).toContain('- Money in: Unknown [unknown: No data for this period.');
    expect(markdown).not.toMatch(/\$0\.00 \[linked\]/u);
  });

  it('giving: compares only fully covered months and labels the dates', () => {
    const giving = givingResponse(ledger);
    expect(giving.yearLabel).toBe('Oct 1 – Nov 23, 2026');
    expect(giving.compared).toMatchObject({ label: 'Oct', committed: giving.monthlyCommitment });
    expect(giving.thisMonthStatus).toBe('unknown');
    expect(giving.months.find((m) => m.month === '2026-09')).toMatchObject({ primary: null, other: null });
  });
});

describe('aged data: safe to spend and bills', () => {
  it('keeps a number from the last known cash, dated, and says what it leaves out', () => {
    const { safeToSpend } = overview(db, ledger);
    const result = safeToSpend.lines.find((line) => line.kind === 'result');
    expect(safeToSpend.figure.cents).not.toBeNull();
    expect(safeToSpend.figure.cents).toBe(result?.amount);
    expect(safeToSpend.figure.provenance).toMatchObject({ asOf: '2026-11-23', confidence: 'conditional' });
    expect(safeToSpend.cashAsOf).toBe('2026-11-23');
    // 20 days old is within the 31-day cutoff: dated, and says what the date means.
    expect(safeToSpend.caveat).toMatch(/^Cash as of Nov 23\. Spending since then isn’t included\. Can’t tell which bills are already paid, so they are subtracted\./u);
    // Past the cutoff, it says so.
    const later = overview(db, loadLedger(db, calendarDate('2026-12-30'))).safeToSpend;
    expect(later.caveat).toMatch(/^Cash as of Nov 23, older than the staleness setting\. Spending since then isn’t included\./u);
    // Manual cash is judged by the manual-balance setting, not the linked one.
    const handle = agedDb().db;
    setSetting(handle, 'app', { ...DEFAULT_SETTINGS, staleness: { ...DEFAULT_SETTINGS.staleness, manualBalanceDays: 14 } });
    expect(overview(handle, loadLedger(handle, TODAY)).safeToSpend.caveat).toMatch(/^Cash as of Nov 23, older than the staleness setting\./u);
    // Bills nobody can confirm as paid are still subtracted, so the figure errs low.
    const unconfirmed = safeToSpend.lines.filter((line) => line.kind === 'obligation' && line.detail?.includes('Can’t tell if it’s paid'));
    expect(unconfirmed.length).toBeGreaterThan(0);
  });
  it('never calls a bill due or unpaid when nothing can show it was paid', () => {
    const { attention, timeline, undated } = overview(db, ledger);
    expect(attention.some((item) => item.kind === 'bill_before_payday')).toBe(false);
    expect(timeline.find((event) => event.label === 'Auto loan')?.paid).toBeNull();
    // More than ten days out, so it can't have been paid yet.
    expect(timeline.find((event) => event.label === 'Rent')?.paid).toBe(false);
    expect(undated.every((item) => item.paid === null)).toBe(true);
  });
  it('says up front that the transactions stop', () => {
    // 20 days behind is within the 31-day cutoff: said plainly, but low priority.
    expect(overview(db, ledger).attention.find((a) => a.kind === 'data_gap')).toMatchObject({ title: 'Transactions stop at Nov 23', severity: 'low' });
    // Past the cutoff it becomes the first thing Overview asks for.
    expect(overview(db, loadLedger(db, calendarDate('2026-12-30'))).attention[0]).toMatchObject({ kind: 'data_gap', title: 'Transactions stop at Nov 23', severity: 'high' });
    expect(weeklyReview(db, ledger).dataQuality).toContainEqual({ label: 'Transactions', detail: 'None after Nov 23. Spending since then is unknown.' });
  });
  it('lists monthly bills without a due day instead of dropping them', () => {
    const demo = demoDb().db;
    const demoLedger = loadLedger(demo, TODAY);
    const commitment = demoLedger.commitments.find((c) => c.id === 'internet') ?? demoLedger.commitments.find((c) => c.kind === 'bill' && c.cadence === 'monthly')!;
    const withoutDay = { ...demoLedger, commitments: demoLedger.commitments.map((c) => (c.id === commitment.id ? { ...c, dayOfMonth: null } : c)) };
    const result = overview(demo, withoutDay);
    expect(result.undated.map((item) => item.label)).toEqual([commitment.name]);
    expect(result.attention.some((item) => item.kind === 'data_gap')).toBe(false);
  });
  it('flags a bill whose match text never matches', () => {
    const demo = demoDb().db;
    const demoLedger = loadLedger(demo, TODAY);
    expect(weeklyReview(demo, demoLedger).dataQuality.some((issue) => issue.detail.includes('match text'))).toBe(false);
    const rent = demoLedger.commitments.find((c) => c.id === 'rent')!;
    const broken = { ...demoLedger, commitments: [{ ...rent, matchPattern: 'NO SUCH PAYEE' }] };
    // Bills record no start date, so the note names the months it checked and only suggests the match text.
    expect(weeklyReview(demo, broken).dataQuality).toContainEqual({ label: rent.name, detail: 'No transaction matched it in Jun–Nov, the fully covered months. If it was due then, check its match text in Settings → Household.' });
  });
});

describe('aged data: debt', () => {
  it('promo: one full month of history shows the required payment but no verdict', () => {
    const [promo] = promoTrackers(ledger);
    expect(promo).toMatchObject({ status: 'insufficient_history', historyMonths: 1, recentAveragePayment: null, projectedBalanceAtExpiry: null, shortfall: 0 });
    expect(promo?.requiredPayment).toBeGreaterThan(0);
    const item = overview(db, ledger).attention.find((a) => a.kind === 'promo_off_pace');
    expect(item?.severity).toBe('medium');
    expect(item?.reason).toContain('Not enough history to judge your pace.');
  });
  it('planner: names every debt it leaves out, apart from the ones that don’t need a plan', () => {
    const handle = agedDb().db;
    handle.delete(t.accountTerms).where(eq(t.accountTerms.key, 'minimum_payment')).run();
    handle.update(t.promos).set({ plannedMonthlyPaymentCents: null }).run();
    const { excluded } = plannerDebts(loadLedger(handle, TODAY), basisPoints(2499));
    const omitted = excluded.filter((x) => !x.intentional);
    expect(omitted.find((x) => x.label.includes('Arcadia Rewards'))).toMatchObject({ reason: 'No minimum or scheduled payment recorded.' });
    expect(omitted.find((x) => x.label.includes('Arcadia Rewards'))?.balance).toBeGreaterThan(0);
    expect(omitted.filter((x) => x.balance === null).length).toBe(2);
    expect(excluded.filter((x) => x.intentional).every((x) => /margin|paid in full/iu.test(x.reason))).toBe(true);
  });
});

describe('aged data: goals', () => {
  const goal = (database: typeof db, kind: string) => goalsResponse(database, loadLedger(database, TODAY)).goals.filter((g) => g.kind === kind);
  it('no three-month history means the pace is unknown, not zero', () => {
    expect(goal(db, 'emergency_reserve')[0]).toMatchObject({ status: 'unknown', statusDetail: 'Not enough history to measure pace.', currentPace: null });
    expect(goal(db, 'debt_payoff')[0]).toMatchObject({ status: 'unknown', statusDetail: 'Not enough history to measure pace.' });
  });
  it('a planned set-aside is an assumption until something confirms it', () => {
    const handle = demoDb().db;
    const tuition = () => goal(handle, 'sinking_fund').find((g) => g.targetDate !== null && g.target.cents !== null)!;
    expect(tuition()).toMatchObject({ status: 'assumed', progressBps: null, current: { status: 'unknown', cents: null } });
    expect(tuition().statusDetail).toBe('Plan: $992.00 by now. Nothing recorded shows it was set aside. Set aside $248.00 a month to be ready by the due date.');
    addContribution(handle, tuition().id, { date: TODAY, amount: '500', note: '' });
    expect(tuition()).toMatchObject({ status: 'behind', current: { cents: 50000 } });
    addContribution(handle, tuition().id, { date: TODAY, amount: '492', note: '' });
    expect(tuition()).toMatchObject({ status: 'on_track', current: { cents: 99200 } });
    expect(budgetsResponse(handle, loadLedger(handle, TODAY), '2026-12').sinkingFunds.filter((f) => f.target !== null).every((f) => f.funded === null && f.onTrack === null)).toBe(true);
  });
  it('a savings goal with nothing linked or recorded has an unknown balance', () => {
    expect(goal(db, 'savings')[0]?.current).toMatchObject({ status: 'unknown', cents: null, explanation: 'Nothing linked or recorded yet.' });
  });
});

describe('aged data: recurring charges and income', () => {
  const items = (today: string) => recurringResponse(db, loadLedger(db, calendarDate(today)));
  it('charges aren’t "stopped" because the data stopped', () => {
    const later = items('2027-01-20');
    expect(later.items.length).toBeGreaterThan(0);
    expect(later.items.every((i) => !i.stopped && i.annualized > 0)).toBe(true);
    expect(later.items.every((i) => i.nextStatus === 'no_data')).toBe(true);
    expect(later.historyDays).toBe(54);
  });
  it('a charge first seen where the data starts isn’t new', () => {
    expect(items('2026-11-25').items.some((i) => i.isNew)).toBe(false);
  });
  it('yearly figures built from less than a year of real charges say so', () => {
    const usageOf = (database: typeof db) => recurringResponse(database, loadLedger(database, TODAY)).items.filter((i) => i.cadence === 'usage');
    const handle = demoDb().db;
    expect(usageOf(handle).map((i) => i.annualizedSince)).toEqual([null]);
    handle.delete(t.transactions).where(lt(t.transactions.date, calendarDate('2026-06-01'))).run();
    expect(usageOf(handle).map((i) => i.annualizedSince)).toEqual(['2026-06-01']);
  });
  it('a flag that was already set survives startup and reclassify; the user’s choices are never touched', () => {
    const handle = demoDb().db;
    const irregularIds = () => handle.select().from(t.transactions).where(eq(t.transactions.irregular, true)).all().map((r) => r.id).sort();
    const before = irregularIds();
    expect(before.length).toBeGreaterThan(0);
    const paycheckLeg = loadLedger(handle, TODAY).paychecks.paychecks[0]!.legIds[0]!;
    // Migration 0002 marks every flag set before irregular_source existed as the user's.
    handle.update(t.transactions).set({ irregular: true, irregularSource: 'user' }).where(eq(t.transactions.id, paycheckLeg)).run();
    expect(reclassifyOnRulesChange(handle, TODAY)).toBe(true); // first start after the upgrade
    reclassify(handle, TODAY); // the next sync
    expect(irregularIds()).toEqual([...before, paycheckLeg].sort());
    // "Mark as regular income" survives the next sync.
    patchTransaction(handle, before[0]!, { irregular: false }, NOW_ISO);
    reclassify(handle, TODAY);
    expect(irregularIds()).toEqual([...before.slice(1), paycheckLeg].sort());
  });
  it('a flag the user patched on survives a reclassify', () => {
    const handle = demoDb().db;
    const paycheckLeg = loadLedger(handle, TODAY).paychecks.paychecks[0]!.legIds[0]!;
    patchTransaction(handle, paycheckLeg, { irregular: true }, NOW_ISO);
    reclassify(handle, TODAY);
    expect(handle.select().from(t.transactions).where(eq(t.transactions.id, paycheckLeg)).get()).toMatchObject({ irregular: true, irregularSource: 'user' });
  });
});

describe('aged data: budgets', () => {
  it('a rollover budget with unknown carry makes the total available unknown, not smaller', () => {
    const handle = agedDb().db;
    for (const month of ['2026-11', '2026-12']) upsertBudget(handle, { month, categoryId: 'groceries', amount: '500.00', rollover: true });
    const december = budgetsResponse(handle, loadLedger(handle, TODAY), '2026-12');
    expect(december.lines.find((l) => l.categoryId === 'groceries')).toMatchObject({ carriedIn: null, available: null, status: 'unknown' });
    expect(december.totals.available).toBeNull();
  });

  it('overview gives no month verdict while a rollover amount is unknown', () => {
    const handle = agedDb().db;
    handle.delete(t.budgets).where(eq(t.budgets.month, '2026-11')).run();
    // September has no data, so what rolls into November is unknown.
    for (const month of ['2026-09', '2026-10', '2026-11']) upsertBudget(handle, { month, categoryId: 'groceries', amount: '100.00', rollover: true });
    for (const day of ['2026-11-20', '2026-11-28']) {
      const ledger = loadLedger(handle, calendarDate(day));
      expect(budgetsResponse(handle, ledger, '2026-11').lines.find((l) => l.categoryId === 'groceries')).toMatchObject({ available: null, status: 'unknown' });
      expect([day, overview(handle, ledger).monthSpending]).toMatchObject([day, { paceStatus: 'unknown', paceTarget: null }]);
    }
  });

  it('overview flags a proven overage in a partial month', () => {
    const handle = agedDb().db;
    const today = calendarDate('2026-11-28');
    expect(loadLedger(handle, today).coverage.month('2026-11').status).toBe('partial');
    setSetting(handle, 'app', { ...DEFAULT_SETTINGS, attention: { ...DEFAULT_SETTINGS.attention, budgetMinDaysLeft: 0 } });
    handle.delete(t.budgets).where(eq(t.budgets.month, '2026-11')).run();
    const bySpending = budgetsResponse(handle, loadLedger(handle, today), '2026-11')
      .lines.filter((l) => l.categoryId !== 'giving' && (l.spent ?? 0) > 100)
      .sort((a, b) => (b.spent ?? 0) - (a.spent ?? 0));
    const [top, other] = bySpending;
    expect(top && other).toBeTruthy();
    upsertBudget(handle, { month: '2026-11', categoryId: top!.categoryId, amount: '1.00', rollover: false });

    const ledger = loadLedger(handle, today);
    expect(budgetsResponse(handle, ledger, '2026-11').lines.find((l) => l.categoryId === top!.categoryId)).toMatchObject({ status: 'over', remaining: null, usedBps: null });
    const view = overview(handle, ledger);
    expect(view.monthSpending.paceStatus).toBe('over');
    expect(view.attention.find((a) => a.id === `budget-${top!.categoryId}`)?.title).toMatch(/ is over budget$/u);

    // Under budget so far proves nothing: unseen days could still push it over.
    upsertBudget(handle, { month: '2026-11', categoryId: other!.categoryId, amount: '100000.00', rollover: false });
    const later = loadLedger(handle, today);
    expect(budgetsResponse(handle, later, '2026-11').lines.find((l) => l.categoryId === other!.categoryId)?.status).toBe('unknown');
    expect(overview(handle, later).monthSpending.paceStatus).toBe('unknown');
  });
});

describe('aged data: weekly review overages', () => {
  it('says a partly covered month’s overage is only for the dates covered', () => {
    const handle = agedDb().db;
    const today = calendarDate('2026-11-28');
    handle.delete(t.budgets).where(eq(t.budgets.month, '2026-11')).run();
    const top = budgetsResponse(handle, loadLedger(handle, today), '2026-11')
      .lines.filter((l) => l.categoryId !== 'giving' && (l.spent ?? 0) > 100)
      .sort((a, b) => (b.spent ?? 0) - (a.spent ?? 0))[0]!;
    upsertBudget(handle, { month: '2026-11', categoryId: top.categoryId, amount: '1.00', rollover: false });
    const ledger = loadLedger(handle, today);
    expect(weeklyReview(handle, ledger).budget.overCategories.map((c) => c.categoryId)).toContain(top.categoryId);
    const markdown = reviewMarkdown(handle, ledger, 'standard');
    expect(markdown).toMatch(/^- Over in the dates covered: /mu);
    expect(markdown).not.toMatch(/^- Over: /mu);
  });
});

describe('aged data: budgets with rollover', () => {
  it('overview counts what rolled over before calling a partial month over', () => {
    const handle = agedDb().db;
    const today = calendarDate('2026-11-28');
    handle.delete(t.budgets).where(eq(t.budgets.month, '2026-11')).run();
    const top = budgetsResponse(handle, loadLedger(handle, today), '2026-11')
      .lines.filter((l) => l.categoryId !== 'giving' && (l.spent ?? 0) > 100)
      .sort((a, b) => (b.spent ?? 0) - (a.spent ?? 0))[0]!;
    // October is fully covered, so its unspent budget is a known carry into November.
    handle.delete(t.budgets).where(and(eq(t.budgets.categoryId, top.categoryId), lt(t.budgets.month, '2026-11'))).run();
    upsertBudget(handle, { month: '2026-10', categoryId: top.categoryId, amount: '100000.00', rollover: true });
    upsertBudget(handle, { month: '2026-11', categoryId: top.categoryId, amount: '1.00', rollover: true });

    const ledger = loadLedger(handle, today);
    const line = budgetsResponse(handle, ledger, '2026-11').lines.find((l) => l.categoryId === top.categoryId)!;
    expect(line.status).toBe('unknown');
    expect(line.available!).toBeGreaterThan(line.spent!);
    expect(overview(handle, ledger).monthSpending).toMatchObject({ budget: 100, available: line.available, paceStatus: 'unknown' });
  });
});

describe('aged data: the month verdict uses budgeted spending only', () => {
  /** A budget on the biggest category, well above what it spent, and none on anything else. */
  function onlyTopBudgeted(today: ReturnType<typeof calendarDate>, month: string) {
    const handle = agedDb().db;
    handle.delete(t.budgets).run();
    const lines = budgetsResponse(handle, loadLedger(handle, today), month as never).lines.filter((l) => (l.spent ?? 0) > 0);
    const top = [...lines].sort((a, b) => (b.spent ?? 0) - (a.spent ?? 0))[0]!;
    const others = lines.filter((l) => l !== top).reduce((sum, l) => sum + (l.spent ?? 0), 0);
    expect(others).toBeGreaterThan(20000);
    // $100 of room in the budgeted category; the unbudgeted spending is far more than that.
    upsertBudget(handle, { month, categoryId: top.categoryId, amount: (((top.spent ?? 0) + 10000) / 100).toFixed(2), rollover: false });
    const ledger = loadLedger(handle, today);
    return { view: overview(handle, ledger).monthSpending, top: budgetsResponse(handle, ledger, month as never).lines.find((l) => l.categoryId === top.categoryId)! };
  }

  it('a partly covered month isn’t "over" because of spending with no budget', () => {
    const { view, top } = onlyTopBudgeted(calendarDate('2026-11-28'), '2026-11');
    expect(view.coverage.status).toBe('partial');
    expect(view).toMatchObject({ budgetedSpent: top.spent, available: top.available, paceStatus: 'unknown' });
  });

  it('a fully covered month isn’t "over" because of spending with no budget', () => {
    const { view, top } = onlyTopBudgeted(calendarDate('2026-10-31'), '2026-10');
    expect(view.coverage.status).toBe('complete');
    expect(view).toMatchObject({ budgetedSpent: top.spent, available: top.available });
    expect(view.paceStatus).not.toBe('over');
  });

  it('the Budgets page and the weekly review measure the budget with budgeted spending too', () => {
    const today = calendarDate('2026-10-31');
    const handle = agedDb().db;
    handle.delete(t.budgets).run();
    const lines = budgetsResponse(handle, loadLedger(handle, today), '2026-10').lines.filter((l) => (l.spent ?? 0) > 0);
    const top = [...lines].sort((a, b) => (b.spent ?? 0) - (a.spent ?? 0))[0]!;
    upsertBudget(handle, { month: '2026-10', categoryId: top.categoryId, amount: (((top.spent ?? 0) + 10000) / 100).toFixed(2), rollover: false });
    const ledger = loadLedger(handle, today);
    const page = budgetsResponse(handle, ledger, '2026-10');
    expect(page.totals.budgetedSpent).toBe(top.spent);
    expect(page.totals.spent).toBeGreaterThan(top.spent!);
    const review = weeklyReview(handle, ledger);
    expect(review.budget).toMatchObject({ budgetedSpent: top.spent, spent: page.totals.spent });
    const markdown = reviewMarkdown(handle, ledger, 'standard');
    expect(markdown).toContain(`- Spent ${formatMoney(top.spent!)} of ${formatMoney(page.totals.budget)} in budgeted categories [derived]`);
  });

  it('a budget with no budget line counts in neither the budget nor what is available', () => {
    const handle = agedDb().db;
    const today = calendarDate('2026-10-31');
    upsertBudget(handle, { month: '2026-10', categoryId: 'other-income', amount: '100.00', rollover: false });
    const ledger = loadLedger(handle, today);
    const page = budgetsResponse(handle, ledger, '2026-10');
    expect(page.lines.some((l) => l.categoryId === 'other-income')).toBe(false);
    const view = overview(handle, ledger).monthSpending;
    expect(view).toMatchObject({ budget: page.totals.budget, available: page.totals.available });
  });
});

describe('aged data: linking an account later', () => {
  it('counts each purchase once, and undoing the merge restores the import', () => {
    const handle = agedDb().db;
    const card = loadLedger(handle, TODAY).accounts.find((a) => a.role === 'credit_card' && a.name === 'Quill Card')!;
    const spent = () => totalSpending(loadLedger(handle, TODAY).classified);
    const before = spent();
    handle.insert(t.institutions).values({ id: 'bank', name: card.institutionName, provider: 'plaid', status: 'ok', lastSuccessfulSyncAt: NOW_ISO, createdAt: NOW_ISO }).run();
    const source = handle.select().from(t.accounts).where(eq(t.accounts.id, card.id)).get()!;
    handle.insert(t.accounts).values({ ...source, id: 'linked', institutionId: 'bank', isManual: false, providerAccountId: 'p1' }).run();
    handle.update(t.accounts).set({ supersededByAccountId: 'linked' }).where(eq(t.accounts.id, card.id)).run();
    // The bank sends its own copy of everything from November 1.
    const copies = handle.select().from(t.transactions).where(eq(t.transactions.accountId, card.id)).all().filter((r) => r.date >= '2026-11-01');
    for (const row of copies) handle.insert(t.transactions).values({ ...row, id: `copy-${row.id}`, accountId: 'linked', importBatchId: null, dedupeHash: null, providerTransactionId: `p-${row.id}` }).run();
    expect(copies.length).toBeGreaterThan(5);
    expect(spent()).toBe(before);
    // Coverage continues across the merge: October stays complete.
    expect(loadLedger(handle, TODAY).coverage.month('2026-10').status).toBe('complete');
    handle.update(t.accounts).set({ supersededByAccountId: null }).where(eq(t.accounts.id, card.id)).run();
    expect(spent()).toBeGreaterThan(before);
  });

  it('the net worth table continues a merged account’s history, as Overview does', () => {
    const handle = agedDb().db;
    const card = loadLedger(handle, TODAY).accounts.find((a) => a.role === 'credit_card' && a.name === 'Quill Card')!;
    handle.insert(t.institutions).values({ id: 'bank', name: card.institutionName, provider: 'plaid', status: 'ok', lastSuccessfulSyncAt: NOW_ISO, createdAt: NOW_ISO }).run();
    const source = handle.select().from(t.accounts).where(eq(t.accounts.id, card.id)).get()!;
    handle.insert(t.accounts).values({ ...source, id: 'linked', institutionId: 'bank', isManual: false, providerAccountId: 'p1' }).run();
    handle.update(t.accounts).set({ supersededByAccountId: 'linked' }).where(eq(t.accounts.id, card.id)).run();
    writeBalance(handle, { accountId: 'linked', amount: cents(12345), unknownReason: null, provenance: { source: 'plaid', asOf: TODAY, retrievedAt: NOW_ISO, confidence: 'verified', evidenceNote: null } });
    const merged = loadLedger(handle, TODAY);
    const row = netWorthResponse(handle, merged, 'net').rows.find((r) => r.accountId === 'linked');
    // The manual copy's Nov 13 balance is the starting point for the linked account's 1-month change.
    const before = balanceAsOf(listSnapshots(handle).filter((p) => p.accountId === card.id), addDays(TODAY, -30));
    expect(before?.amount).not.toBeNull();
    expect(row?.change1m).toBe(12345 - (before?.amount ?? 0));
    expect(row?.changesEnd).toBeNull();
  });

  it('an account opened when its data starts keeps saying so after a merge', () => {
    const handle = agedDb().db;
    const card = loadLedger(handle, TODAY).accounts.find((a) => a.role === 'credit_card' && a.name === 'Quill Card')!;
    handle.insert(t.institutions).values({ id: 'bank', name: card.institutionName, provider: 'plaid', status: 'ok', lastSuccessfulSyncAt: NOW_ISO, createdAt: NOW_ISO }).run();
    const source = handle.select().from(t.accounts).where(eq(t.accounts.id, card.id)).get()!;
    handle.insert(t.accounts).values({ ...source, id: 'linked', institutionId: 'bank', isManual: false, providerAccountId: 'p1' }).run();
    handle.update(t.accounts).set({ supersededByAccountId: 'linked' }).where(eq(t.accounts.id, card.id)).run();
    const copies = handle.select().from(t.transactions).where(eq(t.transactions.accountId, card.id)).all().filter((r) => r.date >= '2026-11-01');
    for (const row of copies) handle.insert(t.transactions).values({ ...row, id: `copy-${row.id}`, accountId: 'linked', importBatchId: null, dedupeHash: null, providerTransactionId: `p-${row.id}` }).run();
    // The card opened the day its imported history starts; the merge moves its terms to the linked account.
    const term = handle.select().from(t.accountTerms).get()!;
    handle.delete(t.accountTerms).where(and(eq(t.accountTerms.accountId, card.id), eq(t.accountTerms.key, 'origination_date'))).run();
    handle.insert(t.accountTerms).values({ ...term, id: 'opened', accountId: 'linked', key: 'origination_date', dateValue: calendarDate('2026-10-01'), rateBps: null, amountCents: null, intValue: null, textValue: null, status: 'active' }).run();
    expect(loadLedger(handle, TODAY).coverage.windows.get('linked')).toMatchObject({ from: '2026-10-01', nothingEarlier: true });
  });
});

describe('aged data: changes over time', () => {
  it('no December balance means no December change', () => {
    const { debt, netWorth } = overview(db, ledger);
    expect(debt.change).toMatchObject({ amount: null, to: null });
    expect(debt.change.leftOut).toBeGreaterThan(0);
    // Mid-November to late November is a real change, but not a 30-day one, so it carries its dates.
    expect(netWorth.change).toMatchObject({ amount: 158510, from: '2026-11-13', to: '2026-11-22' });
    expect(netWorth.recorded).toEqual({ oldest: '2026-11-23', newest: '2026-11-23' });
  });
  it('weekly review: balances nobody updated have an unknown change of their own', () => {
    const review = weeklyReview(db, ledger);
    // The debt total still carries them forward as unchanged: they are under 31 days old.
    expect(review.debt.change).toBe(0);
    expect(review.balanceChanges.every((b) => b.change === null)).toBe(true);
    const markdown = reviewMarkdown(db, ledger, 'standard');
    expect(markdown).toContain('Not updated since then:');
  });
  it('net worth: the line ends at the last recorded balance and old balances have no 1-month change', () => {
    const response = netWorthResponse(db, ledger, 'net');
    expect(response.series[response.series.length - 1]?.date).toBe('2026-11-22');
    expect(response.series.length).toBeGreaterThan(2);
    const changed = response.rows.filter((row) => row.change1m !== null);
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.every((row) => row.changesEnd !== null && row.changesEnd <= '2026-11-23')).toBe(true);
  });
  it('demo: the change is the same as before, because every account is current or unchanged', () => {
    const demo = demoDb().db;
    const demoLedger = loadLedger(demo, TODAY);
    const o = overview(demo, demoLedger);
    const at = (date: string) => netWorthSeries(demoLedger.accounts, listSnapshots(demo), [calendarDate(date)])[0]!;
    expect(o.netWorth.change.amount).toBe(o.netWorth.net - at('2026-11-13').net);
    expect(o.debt.change.amount).toBe(o.debt.total.cents - at('2026-11-30').liabilities);
  });
});

describe('aged data: one empty card updated since', () => {
  it('doesn’t make the rest look current', () => {
    const handle = agedDb().db;
    const card = loadLedger(handle, TODAY).accounts.find((a) => a.side === 'liability' && loadLedger(handle, TODAY).figures.get(a.id)?.cents === 0)!;
    writeBalance(handle, { accountId: card.id, amount: cents(0), unknownReason: null, provenance: { source: 'manual', asOf: TODAY, retrievedAt: NOW_ISO, confidence: 'user_confirmed', evidenceNote: null } });
    const updated = loadLedger(handle, TODAY);
    const o = overview(handle, updated);
    expect(o.debt.change.amount).toBeNull();
    expect(o.netWorth.recorded).toEqual({ oldest: '2026-11-23', newest: '2026-11-23' });
    expect(o.debt.recorded).toEqual({ oldest: '2026-11-23', newest: '2026-11-23' });
    // The weekly review carries the rest forward (under 31 days old), and says so with their dates.
    const review = weeklyReview(handle, updated);
    expect(review.debt.change).toBe(0);
    expect(review.debt.carriedForward.length).toBeGreaterThan(0);
    expect(review.debt.carriedForward.every((label) => label.includes('(as of Nov 23)'))).toBe(true);
    expect(netWorthResponse(handle, updated, 'net').series.at(-1)?.date).toBe('2026-11-22');
  });
  it('weekly review: debts not updated this week carry forward while under 31 days old', () => {
    const handle = agedDb().db;
    const owed = loadLedger(handle, TODAY).accounts.filter((a) => a.side === 'liability' && (loadLedger(handle, TODAY).figures.get(a.id)?.cents ?? 0) > 0);
    expect(owed.length).toBeGreaterThan(1);
    const [paid, ...rest] = owed;
    const balance = loadLedger(handle, TODAY).figures.get(paid!.id)!.cents!;
    writeBalance(handle, { accountId: paid!.id, amount: cents(balance - 50000), unknownReason: null, provenance: { source: 'manual', asOf: TODAY, retrievedAt: NOW_ISO, confidence: 'user_confirmed', evidenceNote: null } });

    // The others were recorded Nov 23, 20 days ago: carried forward as unchanged, and named with their date.
    const updated = loadLedger(handle, TODAY);
    const review = weeklyReview(handle, updated);
    expect(review.debt.change).toBe(-50000);
    for (const account of rest) expect(review.debt.carriedForward.some((label) => label.includes(account.name) && label.includes('Nov 23'))).toBe(true);
    expect(review.debt.tooOld).toEqual([]);
    expect(reviewMarkdown(handle, updated, 'standard')).toMatch(/change since last review −\$500\.00 \(carried forward: /u);

    // On Dec 30 those balances are 37 days old: past the cutoff, so the change is unknown and they are named.
    const late = loadLedger(handle, calendarDate('2026-12-30'));
    const lateReview = weeklyReview(handle, late);
    expect(lateReview.debt.change).toBeNull();
    for (const account of rest) expect(lateReview.debt.tooOld.some((label) => label.includes(account.name))).toBe(true);
    expect(reviewMarkdown(handle, late, 'standard')).toMatch(/change since last review unknown: too old to carry forward: /u);
  });
  it('weekly review: when no debt was updated this week, all carry forward as unchanged ($0), not unknown', () => {
    const handle = agedDb().db;
    const current = loadLedger(handle, TODAY);
    const owed = current.accounts.filter((a) => a.side === 'liability' && (current.figures.get(a.id)?.cents ?? 0) > 0);
    expect(owed.length).toBeGreaterThan(0);
    const review = weeklyReview(handle, current);
    expect(review.debt.change).toBe(0);
    for (const account of owed) expect(review.debt.carriedForward.some((label) => label.includes(account.name) && label.includes('Nov 23'))).toBe(true);
    expect(reviewMarkdown(handle, current, 'standard')).toMatch(/change since last review \$0\.00 \(carried forward: /u);
  });
  it('a partly covered month doesn’t claim money came from savings or was saved', () => {
    const names = cashFlowResponse(ledger, '2026-11').sankey.nodes.map((n) => n.name);
    expect(names).not.toContain('From savings');
    expect(names).not.toContain('Saved');
  });
});

describe('real zeros survive', () => {
  it('a covered month with no spending in a category is $0.00, not unknown', () => {
    const demo = demoDb().db;
    const line = budgetsResponse(demo, loadLedger(demo, TODAY), '2026-12').lines.find((l) => l.categoryId === 'health');
    expect(line?.spent).toBe(0);
  });
  it('an empty database reports unknown, not zero', () => {
    const empty = emptyDb().db;
    upsertBudget(empty, { month: '2026-12', categoryId: 'groceries', amount: '100', rollover: false });
    const emptyLedger = loadLedger(empty, TODAY);
    expect(budgetsResponse(empty, emptyLedger, '2026-12').lines[0]).toMatchObject({ spent: null, status: 'unknown' });
    expect(givingResponse(emptyLedger)).toMatchObject({ yearToDate: null, compared: null });
  });
});
