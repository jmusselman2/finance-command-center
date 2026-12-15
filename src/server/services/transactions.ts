import { and, eq, inArray } from 'drizzle-orm';
import { classify } from '@shared/domain/classification';
import { merchantKey } from '@shared/domain/recurring';
import { legsBalance } from '@shared/domain/transfers';
import { validateSplit } from '@shared/domain/classification';
import { absCents, divideCentsFloor, formatMoney, medianCents, multiplyCents, negCents, parseMoney, sumCents, tryParseMoney, type Cents } from '@shared/money/cents';
import type { SplitInput, TransactionFilters, TransactionPatch, TransactionRow, TransactionsResponse } from '@shared/schemas/api';
import { zSplitInput } from '@shared/schemas/api';
import type { Db } from '../db/client';
import { forgetRowRejections, transactionIdentity } from '../db/repo';
import * as t from '../db/schema';
import { newId } from '../lib/ids';
import { accountLabel, type Ledger } from './ledger';

/**
 * Unusual = an outflow more than N× the median of earlier charges at the same merchant
 * (at least 3 earlier charges), not yet reviewed.
 */
export function unusualTransactionIds(ledger: Ledger, multipleTenths: number): Set<string> {
  const byMerchant = new Map<string, typeof ledger.transactions>();
  for (const txn of ledger.transactions) {
    if (txn.pending || txn.amount >= 0 || txn.isSplitParent || txn.transferMatchId !== null) continue;
    const category = txn.categoryId ? ledger.categories.get(txn.categoryId) : undefined;
    if (category && category.treatment !== 'expense') continue;
    const key = merchantKey(txn.merchantName);
    byMerchant.set(key, [...(byMerchant.get(key) ?? []), txn]);
  }
  const unusual = new Set<string>();
  for (const list of byMerchant.values()) {
    const sorted = [...list].sort((a, b) => (a.date < b.date ? -1 : 1));
    sorted.forEach((txn, index) => {
      if (index < 3) return;
      const median = medianCents(sorted.slice(0, index).map((x) => negCents(x.amount)));
      if (median === null || median <= 0) return;
      const threshold = divideCentsFloor(multiplyCents(median, multipleTenths), 10);
      if (negCents(txn.amount) > threshold) unusual.add(txn.id);
    });
  }
  return unusual;
}

export function listTransactionRows(db: Db, ledger: Ledger, filters: TransactionFilters): TransactionsResponse {
  const rows = db.select().from(t.transactions).all();
  const unusual = unusualTransactionIds(ledger, ledger.settings.attention.unusualMultipleTenths);
  const search = filters.search.trim().toLowerCase();
  const min = tryParseMoney(filters.minAmount);
  const max = tryParseMoney(filters.maxAmount);
  const accountSet = new Set(filters.accountIds);
  const domainById = new Map(ledger.transactions.map((x) => [x.id, x]));
  const categorySet = new Set(filters.categoryIds);
  const result: TransactionRow[] = [];
  for (const row of rows) {
    const domain = domainById.get(row.id);
    if (!domain) continue;
    const classified = classify(domain, ledger.categories);
    if (filters.from && row.date < filters.from) continue;
    if (filters.to && row.date > filters.to) continue;
    if (accountSet.size > 0 && !accountSet.has(row.accountId)) continue;
    if (categorySet.size > 0 && !categorySet.has(row.categoryId ?? 'uncategorized')) continue;
    if (filters.uncategorizedOnly && (row.categoryId !== null || row.isSplitParent || row.transferMatchId !== null)) continue;
    if (!filters.showTransfers && classified.treatment === 'transfer') continue;
    if (filters.pendingOnly && !row.pending) continue;
    if (filters.irregularReviewOnly && !row.irregularReviewPending) continue;
    const magnitude = absCents(domain.amount);
    if (min !== null && magnitude < absCents(min)) continue;
    if (max !== null && magnitude > absCents(max)) continue;
    if (search !== '') {
      const haystack = `${row.merchantName} ${row.description} ${row.notes ?? ''} ${row.tagsJson} ${formatMoney(domain.amount)}`.toLowerCase();
      if (!haystack.includes(search)) continue;
    }
    const account = ledger.accountsById.get(row.accountId);
    result.push({
      id: row.id,
      accountId: row.accountId,
      accountLabel: account ? accountLabel(account) : 'Unknown account',
      date: row.date,
      merchantName: row.merchantName,
      description: row.description,
      amountCents: domain.amount,
      pending: row.pending,
      categoryId: row.categoryId,
      categorySource: row.categorySource,
      treatment: classified.treatment,
      tags: JSON.parse(row.tagsJson) as string[],
      notes: row.notes,
      parentId: row.parentId,
      isSplitParent: row.isSplitParent,
      transferMatchId: row.transferMatchId,
      irregular: row.irregular,
      irregularReviewPending: row.irregularReviewPending,
      importBatchId: row.importBatchId,
      unusual: unusual.has(row.id) && row.reviewedAt === null,
      reviewedAt: row.reviewedAt,
    });
  }
  // Newest first; split children directly under their parent.
  const parents = result.filter((r) => r.parentId === null).sort((a, b) => (a.date === b.date ? (a.id < b.id ? 1 : -1) : a.date < b.date ? 1 : -1));
  const children = new Map<string, TransactionRow[]>();
  for (const r of result) if (r.parentId) children.set(r.parentId, [...(children.get(r.parentId) ?? []), r]);
  const ordered: TransactionRow[] = [];
  for (const parent of parents) {
    ordered.push(parent);
    ordered.push(...(children.get(parent.id) ?? []));
    children.delete(parent.id);
  }
  for (const orphans of children.values()) ordered.push(...orphans);
  return {
    rows: ordered,
    totalCount: ordered.length,
    netCents: sumCents(ordered.filter((r) => !r.isSplitParent).map((r) => r.amountCents)),
  };
}

export function patchTransaction(db: Db, id: string, patch: TransactionPatch, nowIso: string): void {
  const row = db.select().from(t.transactions).where(eq(t.transactions.id, id)).get();
  if (!row) throw new Error('Transaction not found');
  const update: Partial<typeof t.transactions.$inferInsert> = { updatedAt: nowIso };
  if (patch.categoryId !== undefined) {
    if (row.isSplitParent) throw new Error('Change the categories on the split parts instead.');
    update.categoryId = patch.categoryId;
    update.categorySource = patch.categoryId === null ? null : 'user';
    if (patch.categoryId !== null) update.fileCategoryId = null;
  }
  if (patch.notes !== undefined) update.notes = patch.notes;
  if (patch.tags !== undefined) update.tagsJson = JSON.stringify([...new Set(patch.tags)]);
  if (patch.merchantName !== undefined) update.merchantName = patch.merchantName;
  if (patch.reviewed !== undefined) update.reviewedAt = patch.reviewed ? nowIso : null;
  if (patch.irregular !== undefined) {
    update.irregular = patch.irregular;
    update.irregularSource = 'user';
    update.irregularReviewPending = false;
  }
  db.update(t.transactions).set(update).where(eq(t.transactions.id, id)).run();
}

export function bulkCategorize(db: Db, ids: readonly string[], categoryId: string | null, nowIso: string): number {
  const rows = db.select().from(t.transactions).where(inArray(t.transactions.id, [...ids])).all().filter((r) => !r.isSplitParent);
  for (const row of rows) {
    db.update(t.transactions)
      .set({ categoryId, categorySource: categoryId === null ? null : 'user', ...(categoryId === null ? {} : { fileCategoryId: null }), updatedAt: nowIso })
      .where(eq(t.transactions.id, row.id))
      .run();
  }
  return rows.length;
}

/** Split a transaction (invariant 8: parts must sum exactly to the parent). */
export function splitTransaction(db: Db, id: string, input: SplitInput, nowIso: string): void {
  const parsed = zSplitInput.parse(input);
  const parent = db.select().from(t.transactions).where(eq(t.transactions.id, id)).get();
  if (!parent) throw new Error('Transaction not found');
  if (parent.parentId) throw new Error('A split part cannot be split again.');
  const negative = parent.amountCents < 0;
  const amounts: Cents[] = parsed.parts.map((p) => {
    const value = absCents(parseMoney(p.amount));
    return negative ? negCents(value) : value;
  });
  const check = validateSplit(parent.amountCents as Cents, amounts);
  if (!check.ok) throw new Error(`Parts must add up to ${formatMoney(parent.amountCents as Cents)}. Off by ${formatMoney(absCents(check.difference))}.`);
  db.transaction((tx) => {
    forgetRowRejections(tx, tx.select({ id: t.transactions.id }).from(t.transactions).where(eq(t.transactions.parentId, id)).all().map((r) => r.id));
    tx.delete(t.transactions).where(eq(t.transactions.parentId, id)).run();
    parsed.parts.forEach((part, index) => {
      tx.insert(t.transactions)
        .values({
          id: newId(),
          accountId: parent.accountId,
          pending: parent.pending,
          date: parent.date,
          amountCents: amounts[index] ?? 0,
          merchantName: parent.merchantName,
          description: part.notes.trim() === '' ? `Split ${index + 1} of ${parsed.parts.length}` : part.notes.trim(),
          categoryId: part.categoryId,
          categorySource: 'user',
          parentId: id,
          isDemo: parent.isDemo,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();
    });
    tx.update(t.transactions).set({ isSplitParent: true, categoryId: null, categorySource: null, updatedAt: nowIso }).where(eq(t.transactions.id, id)).run();
  });
}

export function unsplitTransaction(db: Db, id: string, nowIso: string): void {
  db.transaction((tx) => {
    forgetRowRejections(tx, tx.select({ id: t.transactions.id }).from(t.transactions).where(eq(t.transactions.parentId, id)).all().map((r) => r.id));
    tx.delete(t.transactions).where(eq(t.transactions.parentId, id)).run();
    tx.update(t.transactions).set({ isSplitParent: false, updatedAt: nowIso }).where(eq(t.transactions.id, id)).run();
  });
}

/** Manual transfer match, one-to-many allowed. Legs must net to exactly zero across ≥2 accounts. */
export function matchTransfer(db: Db, ids: readonly string[], nowIso: string): string {
  const rows = db.select().from(t.transactions).where(inArray(t.transactions.id, [...ids])).all();
  if (rows.length !== ids.length) throw new Error('Some transactions were not found.');
  if (rows.some((r) => r.transferMatchId !== null)) throw new Error('One of these is already matched. Unmatch it first.');
  if (rows.some((r) => r.isSplitParent)) throw new Error('Match the split parts, not the split parent.');
  if (new Set(rows.map((r) => r.accountId)).size < 2) throw new Error('A transfer needs transactions in at least two accounts.');
  if (!legsBalance(rows.map((r) => r.amountCents as Cents))) {
    throw new Error(`These do not net to zero (net ${formatMoney(sumCents(rows.map((r) => r.amountCents as Cents)))}).`);
  }
  const matchId = newId();
  db.transaction((tx) => {
    // Matching by hand overrides an earlier "not a transfer".
    const keys = rows.map(transactionIdentity);
    tx.delete(t.rejectedTransferPairs)
      .where(and(inArray(t.rejectedTransferPairs.firstKey, keys), inArray(t.rejectedTransferPairs.secondKey, keys)))
      .run();
    tx.insert(t.transferMatches).values({ id: matchId, method: 'manual', createdAt: nowIso }).run();
    for (const row of rows) {
      tx.update(t.transactions)
        .set({
          transferMatchId: matchId,
          ...(row.categorySource === 'user' ? {} : { categoryId: 'transfer', categorySource: 'user' as const }),
          updatedAt: nowIso,
        })
        .where(eq(t.transactions.id, row.id))
        .run();
    }
  });
  return matchId;
}

/** Unmatching says "these are not a transfer": the legs are remembered so automatic matching never pairs them again. */
export function unmatchTransfer(db: Db, matchId: string, nowIso: string): void {
  db.transaction((tx) => {
    const legs = tx.select().from(t.transactions).where(eq(t.transactions.transferMatchId, matchId)).all();
    for (const [i, a] of legs.entries()) {
      for (const b of legs.slice(i + 1)) {
        if (a.accountId === b.accountId) continue;
        const [firstKey, secondKey] = [transactionIdentity(a), transactionIdentity(b)].sort() as [string, string];
        tx.insert(t.rejectedTransferPairs).values({ firstKey, secondKey, createdAt: nowIso }).onConflictDoNothing().run();
      }
    }
    tx.update(t.transactions).set({ transferMatchId: null, updatedAt: nowIso }).where(eq(t.transactions.transferMatchId, matchId)).run();
    tx.delete(t.transferMatches).where(eq(t.transferMatches.id, matchId)).run();
  });
}

export function setReviewed(db: Db, ids: readonly string[], nowIso: string): void {
  db.update(t.transactions).set({ reviewedAt: nowIso }).where(and(inArray(t.transactions.id, [...ids]))).run();
}
