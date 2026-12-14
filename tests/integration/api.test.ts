import { describe, expect, it } from 'vitest';
import {
  zAccountsResponse,
  zBudgetsResponse,
  zCashFlowResponse,
  zDebtResponse,
  zGivingResponse,
  zGoalsResponse,
  zInvestmentsResponse,
  zMeta,
  zNetWorthResponse,
  zOverview,
  zPayoffResponse,
  zRecurringResponse,
  zTransactionsResponse,
  zWeeklyReview,
  zAppSettings,
} from '@shared/schemas/api';
import { getJson, sendJson, testApp } from '../helpers/app';

describe('API on demo data: every response matches its schema', () => {
  const { app } = testApp();
  const cases = [
    ['/api/meta', zMeta],
    ['/api/overview', zOverview],
    ['/api/review', zWeeklyReview],
    ['/api/accounts', zAccountsResponse],
    ['/api/cashflow', zCashFlowResponse],
    ['/api/budgets', zBudgetsResponse],
    ['/api/recurring', zRecurringResponse],
    ['/api/debt', zDebtResponse],
    ['/api/investments', zInvestmentsResponse],
    ['/api/networth?mode=net', zNetWorthResponse],
    ['/api/networth?mode=gross', zNetWorthResponse],
    ['/api/goals', zGoalsResponse],
    ['/api/giving', zGivingResponse],
    ['/api/settings', zAppSettings],
  ] as const;
  for (const [path, schema] of cases) {
    it(path, async () => {
      const body = await getJson(app, path);
      const parsed = schema.safeParse(body);
      if (!parsed.success) throw new Error(`${path}: ${parsed.error.message}`);
      expect(JSON.stringify(body)).not.toMatch(/NaN|undefined|Infinity/u);
    });
  }

  it('transactions query and payoff planner', async () => {
    const tx = await sendJson(app, 'POST', '/api/transactions/query', {});
    expect(tx.status).toBe(200);
    expect(zTransactionsResponse.parse(tx.body).rows.length).toBeGreaterThan(500);
    const payoff = await sendJson(app, 'POST', '/api/debt/payoff', { strategy: 'avalanche', extraMonthly: '200', customOrder: [], assumedPostPromoAprBps: 2499 });
    expect(payoff.status).toBe(200);
    const result = zPayoffResponse.parse(payoff.body);
    expect(result.results).toHaveLength(3);
  });

  it('empty database still answers every page', async () => {
    const empty = testApp({ demo: false }).app;
    for (const [path, schema] of cases) {
      const body = await getJson(empty, path);
      const parsed = schema.safeParse(body);
      if (!parsed.success) throw new Error(`${path}: ${parsed.error.message}`);
    }
  });
});
