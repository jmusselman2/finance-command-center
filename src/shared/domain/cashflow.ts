import { monthKey, type MonthKey } from '../dates/calendar';
import { addCents, cents, maxCents, ratioBasisPoints, subCents, sumCents, type Cents } from '../money/cents';
import type { ClassifiedTransaction } from './classification';
import type { RangeCoverage } from './coverage';
import type { DomainCategory } from './types';

export interface MonthCashFlow {
  month: MonthKey;
  coverage: RangeCoverage;
  /** All income, including irregular deposits (they are real money that month). Null = no data. */
  income: Cents | null;
  irregularIncome: Cents | null;
  /** Net spending (refunds subtracted), excluding transfers. Null = no data. */
  spending: Cents | null;
  net: Cents | null;
  byGroup: Record<string, Cents>;
  byCategory: Record<string, Cents>;
}

export function monthlyCashFlow(
  rows: readonly ClassifiedTransaction[],
  categoriesById: ReadonlyMap<string, DomainCategory>,
  months: readonly MonthKey[],
  coverageOf: (month: MonthKey) => RangeCoverage,
): MonthCashFlow[] {
  const result = months.map((month) => {
    const byGroup: Record<string, Cents> = {};
    const byCategory: Record<string, Cents> = {};
    return { month, coverage: coverageOf(month), income: cents(0), irregularIncome: cents(0), spending: cents(0), byGroup, byCategory };
  });
  const byMonth = new Map(result.map((entry) => [entry.month, entry]));
  for (const row of rows) {
    const entry = byMonth.get(monthKey(row.txn.date));
    if (!entry || entry.coverage.status === 'none') continue;
    if (row.treatment === 'income') {
      entry.income = addCents(entry.income, row.income);
      if (row.txn.irregular) entry.irregularIncome = addCents(entry.irregularIncome, row.income);
    }
    if (row.treatment === 'expense' || row.treatment === 'uncategorized') {
      entry.spending = addCents(entry.spending, row.spending);
      const category = row.categoryId ? categoriesById.get(row.categoryId) : undefined;
      const group = category?.groupName ?? 'Uncategorized';
      const categoryKey = row.categoryId ?? 'uncategorized';
      entry.byGroup[group] = addCents(entry.byGroup[group] ?? cents(0), row.spending);
      entry.byCategory[categoryKey] = addCents(entry.byCategory[categoryKey] ?? cents(0), row.spending);
    }
  }
  return result.map((entry) =>
    entry.coverage.status === 'none' ? { ...entry, income: null, irregularIncome: null, spending: null, net: null } : { ...entry, net: subCents(entry.income, entry.spending) },
  );
}

export interface SankeyNode {
  name: string;
  kind: 'source' | 'hub' | 'spending' | 'giving' | 'debt' | 'saved';
  groupName: string | null;
}

export interface SankeyLink {
  source: number;
  target: number;
  value: Cents;
}

/**
 * Three-layer flow that is always valid: income sources (+ "From savings" when outflows exceed
 * income) → "Available" → spending groups, Giving, Debt payments, Saved.
 */
export function buildSankey(args: {
  regularIncome: Cents;
  irregularIncome: Cents;
  spendingByGroup: Record<string, Cents>;
  giving: Cents;
  debtPayments: Cents;
  /** Part of the month is missing, so the balancing flow can't be called savings. */
  partial: boolean;
}): { nodes: SankeyNode[]; links: SankeyLink[]; drawnFromSavings: Cents; saved: Cents } {
  const nodes: SankeyNode[] = [];
  const links: SankeyLink[] = [];
  const add = (node: SankeyNode): number => {
    nodes.push(node);
    return nodes.length - 1;
  };
  // Groups under 3% of total spending merge into "Other spending" so every node is legible.
  const positive = Object.entries(args.spendingByGroup).filter(([, v]) => v > 0);
  const spendTotal = sumCents(positive.map(([, v]) => v));
  const small = positive.filter(([, v]) => (ratioBasisPoints(v, spendTotal) ?? 0) < 300);
  const groups: Array<[string, Cents]> = positive.filter((entry) => !small.includes(entry));
  if (small.length === 1 && small[0]) groups.push(small[0]);
  else if (small.length > 1) groups.push(['Other spending', sumCents(small.map(([, v]) => v))]);
  const totalOut = addCents(sumCents(groups.map(([, v]) => v)), maxCents(args.giving, cents(0)), maxCents(args.debtPayments, cents(0)));
  const totalIn = addCents(args.regularIncome, args.irregularIncome);
  const drawnFromSavings = maxCents(cents(0), subCents(totalOut, totalIn));
  const saved = maxCents(cents(0), subCents(totalIn, totalOut));

  const hub = add({ name: 'Available', kind: 'hub', groupName: null });
  if (args.regularIncome > 0) links.push({ source: add({ name: 'Paychecks & interest', kind: 'source', groupName: null }), target: hub, value: args.regularIncome });
  if (args.irregularIncome > 0) links.push({ source: add({ name: 'Irregular income', kind: 'source', groupName: null }), target: hub, value: args.irregularIncome });
  if (drawnFromSavings > 0) links.push({ source: add({ name: args.partial ? 'More out than in so far' : 'From savings', kind: 'source', groupName: null }), target: hub, value: drawnFromSavings });
  for (const [group, value] of groups.sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0))) {
    links.push({ source: hub, target: add({ name: group, kind: 'spending', groupName: group === 'Other spending' ? null : group }), value });
  }
  if (args.giving > 0) links.push({ source: hub, target: add({ name: 'Giving', kind: 'giving', groupName: 'Giving' }), value: args.giving });
  if (args.debtPayments > 0) links.push({ source: hub, target: add({ name: 'Debt payments', kind: 'debt', groupName: null }), value: args.debtPayments });
  if (saved > 0) links.push({ source: hub, target: add({ name: args.partial ? 'Left over so far' : 'Saved', kind: 'saved', groupName: null }), value: saved });
  return { nodes, links, drawnFromSavings, saved };
}
