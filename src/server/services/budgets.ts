import { and, eq } from 'drizzle-orm';
import { addMonthsToKey, daysInMonth, monthKey, parts, type MonthKey } from '@shared/dates/calendar';
import { computeBudgetLines, sinkingFundStatus, type BudgetEntry, type SinkingFundStatus } from '@shared/domain/budgets';
import { cents, parseMoney, sumCents } from '@shared/money/cents';
import type { BudgetsResponse, SinkingFundDto } from '@shared/schemas/api';
import type { Db } from '../db/client';
import * as t from '../db/schema';
import { newId } from '../lib/ids';
import { spendingByMonth } from './aggregates';
import type { Ledger } from './ledger';

export function budgetEntries(db: Db): BudgetEntry[] {
  return db
    .select()
    .from(t.budgets)
    .all()
    .map((b) => ({ month: b.month, categoryId: b.categoryId, amount: cents(b.amountCents), rollover: b.rollover }));
}

export function sinkingFunds(db: Db, ledger: Ledger): Array<SinkingFundStatus & { categoryId: string | null; targetNote: string | null }> {
  return db
    .select()
    .from(t.sinkingFunds)
    .all()
    .map((fund) => {
      const linked = fund.linkedAccountId ? ledger.figures.get(fund.linkedAccountId) : undefined;
      const status = sinkingFundStatus(
        {
          id: fund.id,
          name: fund.name,
          target: fund.targetCents === null ? null : cents(fund.targetCents),
          dueDate: fund.dueDate,
          cadenceMonths: fund.cadenceMonths,
          startDate: fund.startDate,
          linkedBalance: linked?.cents ?? null,
        },
        ledger.today,
      );
      return { ...status, categoryId: fund.categoryId, targetNote: fund.targetNote };
    });
}

export function budgetsResponse(db: Db, ledger: Ledger, month: MonthKey): BudgetsResponse {
  const spending = spendingByMonth(ledger);
  const coverage = ledger.coverage.month(month);
  const entries = budgetEntries(db);
  const expenseCategoryIds = [...ledger.categories.values()].filter((c) => c.treatment === 'expense').map((c) => c.id);
  const monthSpending = spending.get(month);
  const categoryIds = expenseCategoryIds.filter(
    (id) => entries.some((e) => e.month === month && e.categoryId === id) || (monthSpending?.get(id) ?? 0) !== 0 || entries.some((e) => e.categoryId === id),
  );
  if ((monthSpending?.get('uncategorized') ?? 0) !== 0) categoryIds.push('uncategorized');
  const fixedCategoryIds = new Set<string>(['interest-fees', ...ledger.commitments.filter((c) => c.cadence === 'monthly' && c.categoryId !== null).map((c) => c.categoryId ?? '')]);
  const lines = computeBudgetLines({ month, today: ledger.today, categoryIds, budgets: entries, spending, statusOf: (key) => ledger.coverage.month(key).status, fixedCategoryIds });
  const { year, month: m, day } = parts(ledger.today);
  const isCurrentMonth = monthKey(ledger.today) === month;
  const budgeted = lines.filter((l) => l.budget !== null);
  const funds: SinkingFundDto[] = sinkingFunds(db, ledger).map((f) => ({
    id: f.id,
    name: f.name,
    categoryId: f.categoryId,
    target: f.target,
    targetNote: f.targetNote,
    dueDate: f.dueDate,
    monthlyAccrual: f.monthlyAccrual,
    accruedToDate: f.accruedToDate,
    funded: f.funded,
    fundedSource: f.fundedSource,
    neededByDue: f.neededByDue,
    monthsRemaining: f.monthsRemaining,
    onTrack: f.onTrack,
  }));
  const [ky, km] = month.split('-').map(Number) as [number, number];
  return {
    month,
    coverage,
    isCurrentMonth,
    dayOfMonth: isCurrentMonth ? day : daysInMonth(ky, km),
    daysInMonth: isCurrentMonth ? daysInMonth(year, m) : daysInMonth(ky, km),
    lines,
    totals: {
      budget: sumCents(budgeted.map((l) => l.budget ?? cents(0))),
      spent: coverage.status === 'none' ? null : sumCents(lines.map((l) => l.spent ?? cents(0))),
      // What the budget is measured against: spending with no budget can't put a month over.
      budgetedSpent: coverage.status === 'none' ? null : sumCents(budgeted.map((l) => l.spent ?? cents(0))),
      // One unknown rollover makes the total unknown; counting it as $0 would understate it.
      available: budgeted.some((l) => l.available === null) ? null : sumCents(budgeted.map((l) => l.available ?? cents(0))),
    },
    sinkingFunds: funds,
    hasPreviousMonthBudgets: entries.some((e) => e.month === addMonthsToKey(month, -1)),
  };
}

export function upsertBudget(db: Db, input: { month: MonthKey; categoryId: string; amount: string | null; rollover: boolean }): void {
  const existing = db.select().from(t.budgets).where(and(eq(t.budgets.month, input.month), eq(t.budgets.categoryId, input.categoryId))).get();
  if (input.amount === null || input.amount.trim() === '') {
    if (existing) db.delete(t.budgets).where(eq(t.budgets.id, existing.id)).run();
    return;
  }
  const amount = parseMoney(input.amount);
  if (amount < 0) throw new RangeError('Budgets cannot be negative.');
  if (existing) {
    db.update(t.budgets).set({ amountCents: amount, rollover: input.rollover }).where(eq(t.budgets.id, existing.id)).run();
  } else {
    db.insert(t.budgets).values({ id: newId(), month: input.month, categoryId: input.categoryId, amountCents: amount, rollover: input.rollover }).run();
  }
}

/** Copy last month's budgets into this month; existing rows in this month are kept. */
export function copyLastMonth(db: Db, month: MonthKey): number {
  const previous = addMonthsToKey(month, -1);
  const source = db.select().from(t.budgets).where(eq(t.budgets.month, previous)).all();
  const existing = new Set(db.select().from(t.budgets).where(eq(t.budgets.month, month)).all().map((b) => b.categoryId));
  let copied = 0;
  for (const b of source) {
    if (existing.has(b.categoryId)) continue;
    db.insert(t.budgets).values({ id: newId(), month, categoryId: b.categoryId, amountCents: b.amountCents, rollover: b.rollover }).run();
    copied += 1;
  }
  return copied;
}
