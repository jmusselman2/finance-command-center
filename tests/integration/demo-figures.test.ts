/**
 * Pins the demo database's main figures. Fixes for missing or old data must not move these,
 * because the demo has complete, current data.
 */
import { describe, expect, it } from 'vitest';
import { loadLedger } from '@server/services/ledger';
import { overview } from '@server/services/overview';
import { cashFlowResponse, givingResponse } from '@server/services/reports';
import { promoTrackers } from '@server/services/debt';
import { recurringItems } from '@server/services/recurring';
import { weeklyReview } from '@server/services/review';
import { budgetsResponse } from '@server/services/budgets';
import { demoDb, TODAY } from '../helpers/db';

describe('demo figures with complete data', () => {
  const { db } = demoDb();
  const ledger = loadLedger(db, TODAY);

  it('overview', () => {
    const o = overview(db, ledger);
    expect({ net: o.netWorth.net, debt: o.debt.total.cents, spent: o.monthSpending.spent, budget: o.monthSpending.budget, pace: o.monthSpending.paceTarget, status: o.monthSpending.paceStatus, categories: o.categorySpending }).toMatchSnapshot();
  });
  it('cash flow by month', () => {
    expect(cashFlowResponse(ledger, null).months.map((m) => [m.month, m.income, m.spending, m.net])).toMatchSnapshot();
  });
  it('giving', () => {
    const g = givingResponse(ledger);
    expect({ ytd: g.yearToDate, committed: g.compared?.committed, percentOfNet: g.percentOfNet, status: g.thisMonthStatus }).toMatchSnapshot();
  });
  it('promo tracker', () => {
    expect(promoTrackers(ledger).map((p) => [p.requiredPayment, p.recentAveragePayment, p.recentAveragePurchases, p.shortfall, p.status])).toMatchSnapshot();
  });
  it('recurring', () => {
    expect(recurringItems(db, ledger).map((r) => [r.displayName, r.cadence, r.annualized, r.stopped, r.isNew])).toMatchSnapshot();
  });
  it('weekly review', () => {
    const r = weeklyReview(db, ledger);
    expect([r.moneyIn, r.moneyOut, r.typicalIn, r.typicalOut, r.debt.change, r.significantReasons]).toMatchSnapshot();
  });
  it('budgets', () => {
    expect(budgetsResponse(db, ledger, '2026-12').lines.map((l) => [l.categoryId, l.spent, l.available, l.status, l.sixMonthAverage, l.lastMonth])).toMatchSnapshot();
  });
});
