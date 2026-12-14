/**
 * How a transaction counts. These rules implement accounting invariants 2, 4, 7 and 8:
 *  - Transfers between own accounts (incl. card and loan payments) are never income or spending.
 *  - Refunds (positive amounts in an expense category) reduce spending in that category.
 *  - Split parents are replaced by their children for reporting; children sum to the parent.
 *  - Pending transactions count toward spending (they are real) but never move balances.
 */
import { addCents, cents, negCents, subCents, sumCents, type Cents } from '../money/cents';
import type { DomainCategory, DomainTransaction } from './types';

export type Treatment = 'expense' | 'income' | 'transfer' | 'uncategorized';

export interface ClassifiedTransaction {
  txn: DomainTransaction;
  treatment: Treatment;
  /** Positive = spending; negative = refund reducing spending. Zero for non-expenses. */
  spending: Cents;
  /** Positive = income. Zero for non-income. */
  income: Cents;
  categoryId: string | null;
}

export const TRANSFER_CATEGORY_ID = 'transfer';
export const CARD_PAYMENT_CATEGORY_ID = 'card-payment';
export const LOAN_PAYMENT_CATEGORY_ID = 'loan-payment';

export function treatmentOf(
  txn: DomainTransaction,
  categoriesById: ReadonlyMap<string, DomainCategory>,
): Treatment {
  if (txn.transferMatchId !== null) return 'transfer';
  if (txn.categoryId === null) return 'uncategorized';
  const category = categoriesById.get(txn.categoryId);
  if (!category) return 'uncategorized';
  return category.treatment;
}

/**
 * Reporting rows: drop split parents (their children carry the categories), keep everything else.
 */
export function reportingTransactions(transactions: readonly DomainTransaction[]): DomainTransaction[] {
  return transactions.filter((t) => !t.isSplitParent);
}

/**
 * Balance-affecting rows: posted only, and split children excluded (the parent is the bank row).
 */
export function balanceTransactions(transactions: readonly DomainTransaction[]): DomainTransaction[] {
  return transactions.filter((t) => !t.pending && t.parentId === null);
}

export function classify(
  txn: DomainTransaction,
  categoriesById: ReadonlyMap<string, DomainCategory>,
): ClassifiedTransaction {
  const treatment = treatmentOf(txn, categoriesById);
  const zero = cents(0);
  switch (treatment) {
    case 'expense':
      // Outflow (negative) is spending; inflow (refund) reduces spending.
      return { txn, treatment, spending: negCents(txn.amount), income: zero, categoryId: txn.categoryId };
    case 'income':
      return { txn, treatment, spending: zero, income: txn.amount, categoryId: txn.categoryId };
    case 'uncategorized':
      // Uncategorized outflows count as spending so totals are never understated;
      // uncategorized inflows are NOT treated as income (they might be transfers or refunds).
      return {
        txn,
        treatment,
        spending: txn.amount < 0 ? negCents(txn.amount) : zero,
        income: zero,
        categoryId: null,
      };
    case 'transfer':
      return { txn, treatment, spending: zero, income: zero, categoryId: txn.categoryId };
  }
}

export function classifyAll(
  transactions: readonly DomainTransaction[],
  categoriesById: ReadonlyMap<string, DomainCategory>,
): ClassifiedTransaction[] {
  return reportingTransactions(transactions).map((t) => classify(t, categoriesById));
}

export function totalSpending(rows: readonly ClassifiedTransaction[]): Cents {
  return sumCents(rows.map((r) => r.spending));
}

export function totalIncome(rows: readonly ClassifiedTransaction[], options: { excludeIrregular?: boolean } = {}): Cents {
  return sumCents(rows.filter((r) => !(options.excludeIrregular && r.txn.irregular)).map((r) => r.income));
}

export function spendingByCategory(rows: readonly ClassifiedTransaction[]): Map<string, Cents> {
  const map = new Map<string, Cents>();
  for (const row of rows) {
    if (row.treatment !== 'expense' && row.treatment !== 'uncategorized') continue;
    const key = row.categoryId ?? 'uncategorized';
    map.set(key, addCents(map.get(key) ?? cents(0), row.spending));
  }
  return map;
}

/** Split validation (invariant 8): children must sum exactly to the parent. */
export function validateSplit(parentAmount: Cents, childAmounts: readonly Cents[]): { ok: true } | { ok: false; difference: Cents } {
  const total = sumCents(childAmounts);
  if (total === parentAmount) return { ok: true };
  return { ok: false, difference: subCents(parentAmount, total) };
}
