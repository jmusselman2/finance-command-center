/**
 * Previews, applies and undoes a ChatGPT dashboard file. Undo puts back what the import replaced,
 * but only where the value is still the one the import wrote, so later edits survive.
 */
import { and, eq, gte, inArray, isNull } from 'drizzle-orm';
import type { CalendarDate } from '@shared/dates/calendar';
import { cents } from '@shared/money/cents';
import { basisPoints } from '@shared/money/rates';
import type { SnapshotAccountPreview, SnapshotCommitResult, SnapshotPreview, SnapshotRequest } from '@shared/schemas/api';
import type { Db } from '../db/client';
import { isDemoMode, writeBalance } from '../db/repo';
import * as t from '../db/schema';
import { newId } from '../lib/ids';
import { TRANSFER_CATEGORY_IDS } from '../seed/categories';
import { accountLabel, reclassify, ruleMatches } from '../services/ledger';
import { displayTerm, TERM_LABELS } from '../services/terms';
import { newestSnapshotImport, removeBatch, removeTransferMatch } from './importService';
import { parseSnapshotFile, SnapshotFileError } from './snapshotFile';
import { evidenceNote, planSnapshot, type AccountPlan, type SnapshotPlan } from './snapshotPlan';

type BalanceRow = typeof t.accountBalances.$inferSelect;
type HistoryRow = typeof t.balanceSnapshots.$inferSelect;
type HoldingRow = typeof t.holdings.$inferSelect;
type CategoryState = Pick<typeof t.transactions.$inferSelect, 'categoryId' | 'categorySource' | 'fileCategoryId'>;

/** Everything needed to put the database back. Stored with the import. */
interface UndoRecord {
  balances: Array<{ accountId: string; before: BalanceRow | null; after: BalanceRow }>;
  historyRemoved: HistoryRow[];
  historyWritten: HistoryRow[];
  termsAdded: string[];
  termsReplaced: Array<{ replacedBy: string; termIds: string[] }>;
  holdings: Array<{ accountId: string; before: HoldingRow[]; afterIds: string[] }>;
  categories: Array<{ transactionId: string; before: CategoryState; after: CategoryState }>;
}

function plan(db: Db, request: SnapshotRequest, today: CalendarDate): SnapshotPlan {
  if (isDemoMode(db)) throw new SnapshotFileError('Clear the demo data in Settings before importing your own file.');
  return planSnapshot(db, parseSnapshotFile(request.content), today);
}

const termText = (term: { key: string; rateBps: number | null; amountCents: number | null; dateValue: CalendarDate | null; intValue: number | null; textValue?: string | null }) =>
  displayTerm({
    key: term.key,
    rateBps: term.rateBps === null ? null : basisPoints(term.rateBps),
    amount: term.amountCents === null ? null : cents(term.amountCents),
    dateValue: term.dateValue,
    intValue: term.intValue,
    textValue: term.textValue ?? null,
  });

function accountPreview(entry: SnapshotPlan['entries'][number]): SnapshotAccountPreview {
  const { source, plan: account } = entry;
  const fileLabel = `${source.institution} ${source.accountName}${source.maskedIdentifier ? ` ••${source.maskedIdentifier}` : ''}`;
  if (!account) return { fileLabel, accountLabel: null, skipReason: entry.skipReason, balance: null, details: [], newTransactions: 0, holdingsReplaced: false };
  const { current, fileAmount, fileAsOf, status } = account.balance;
  return {
    fileLabel,
    accountLabel: accountLabel(account.row),
    skipReason: null,
    balance: { status, beforeCents: current?.amountCents == null ? null : cents(current.amountCents), beforeAsOf: current?.amountCents == null ? null : current.asOf, afterCents: fileAmount, afterAsOf: fileAsOf },
    details: account.terms.map(({ term, replaces }) => ({ label: TERM_LABELS[term.key] ?? term.key, before: replaces[0] ? termText(replaces[0]) : null, after: termText(term) })),
    newTransactions: account.newTransactions.length,
    holdingsReplaced: account.holdings !== null,
  };
}

const sum = (accounts: readonly AccountPlan[], count: (a: AccountPlan) => number) => accounts.reduce((total, a) => total + count(a), 0);

export function previewSnapshot(db: Db, request: SnapshotRequest, today: CalendarDate): SnapshotPreview {
  const p = plan(db, request, today);
  const rules = db.select().from(t.merchantRules).all();
  return {
    snapshotDate: p.file.snapshotDate,
    older: p.older,
    hasChanges: p.hasChanges,
    accounts: p.entries.map(accountPreview),
    newCount: sum(p.accounts, (a) => a.newTransactions.length),
    duplicateCount: sum(p.accounts, (a) => a.duplicates),
    pendingSkipped: p.pendingSkipped,
    skippedAccountTransactions: p.skippedAccountTransactions,
    holdingsReplaced: sum(p.accounts, (a) => (a.holdings ? 1 : 0)),
    newTransactions: p.accounts
      .flatMap((a) =>
        a.newTransactions.map((x) => ({
          key: x.dedupeHash,
          date: x.source.date,
          accountLabel: accountLabel(a.row),
          description: x.source.description,
          amountCents: x.amount,
          categoryId: (x.confirmed && x.categoryId ? undefined : rules.find((r) => ruleMatches(r, x.source.description, x.source.description))?.categoryId) ?? x.categoryId,
        })),
      )
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
    categoryChanges: p.accounts.flatMap((a) =>
      a.categoryUpdates.map(({ row, categoryId }) => ({ transactionId: row.id, date: row.date, description: row.merchantName, amountCents: cents(row.amountCents), beforeCategoryId: row.categoryId, afterCategoryId: categoryId })),
    ),
    warnings: p.warnings,
  };
}

/* ────────────────────────────── Commit ─────────────────────────────── */

function categoryStates(db: Db): Map<string, CategoryState> {
  const rows = db
    .select({ id: t.transactions.id, categoryId: t.transactions.categoryId, categorySource: t.transactions.categorySource, fileCategoryId: t.transactions.fileCategoryId })
    .from(t.transactions)
    .all();
  return new Map(rows.map(({ id, ...state }) => [id, state]));
}

const sameCategory = (a: CategoryState, b: CategoryState) => a.categoryId === b.categoryId && a.categorySource === b.categorySource && a.fileCategoryId === b.fileCategoryId;

function applyAccount(tx: Db, account: AccountPlan, context: { importId: string; fileName: string; snapshot: SnapshotPlan; nowIso: string }, undo: UndoRecord): void {
  const { importId, fileName, snapshot, nowIso } = context;
  const accountId = account.row.id;
  const historyOn = (date: CalendarDate) => tx.select().from(t.balanceSnapshots).where(and(eq(t.balanceSnapshots.accountId, accountId), eq(t.balanceSnapshots.date, date))).get();
  const write = account.balance.write;
  if (write) {
    // "Unknown" placeholders from that day on are answered by this balance.
    const placeholders = tx.select().from(t.balanceSnapshots).where(and(eq(t.balanceSnapshots.accountId, accountId), isNull(t.balanceSnapshots.amountCents), gte(t.balanceSnapshots.date, write.asOf))).all();
    const replaced = historyOn(write.asOf);
    const removed = [...placeholders, ...(replaced && replaced.amountCents !== null ? [replaced] : [])];
    undo.historyRemoved.push(...removed);
    if (removed.length > 0) tx.delete(t.balanceSnapshots).where(inArray(t.balanceSnapshots.id, removed.map((r) => r.id))).run();
    const ownDate = account.source.balanceAsOf === null ? ' The bank’s own balance date wasn’t recorded.' : '';
    writeBalance(tx, {
      accountId,
      amount: write.amount,
      unknownReason: null,
      availableCents: write.availableCents,
      provenance: { source: 'manual', asOf: write.asOf, retrievedAt: nowIso, confidence: write.confidence, evidenceNote: `${evidenceNote(snapshot.file)}${ownDate}` },
    });
    const after = tx.select().from(t.accountBalances).where(eq(t.accountBalances.accountId, accountId)).get();
    const point = historyOn(write.asOf);
    if (after) undo.balances.push({ accountId, before: account.balance.current, after });
    if (point) undo.historyWritten.push(point);
  }
  for (const point of account.history) {
    undo.historyWritten.push(
      tx.insert(t.balanceSnapshots).values({ accountId, date: point.date, amountCents: point.amount, source: 'manual', confidence: point.confidence, retrievedAt: nowIso }).returning().get(),
    );
  }

  for (const { term, confidence, replaces } of account.terms) {
    const id = newId();
    if (replaces.length > 0) tx.update(t.accountTerms).set({ status: 'superseded' }).where(inArray(t.accountTerms.id, replaces.map((r) => r.id))).run();
    tx.insert(t.accountTerms).values({ id, accountId, ...term, source: 'manual', asOf: snapshot.file.snapshotDate, retrievedAt: nowIso, confidence, evidenceNote: evidenceNote(snapshot.file) }).run();
    undo.termsAdded.push(id);
    if (replaces.length > 0) undo.termsReplaced.push({ replacedBy: id, termIds: replaces.map((r) => r.id) });
  }

  if (account.holdings) {
    tx.delete(t.holdings).where(eq(t.holdings.accountId, accountId)).run();
    const rows = account.holdings.next.map((h) => ({ ...h, id: newId(), accountId, source: 'import' as const, retrievedAt: nowIso }));
    tx.insert(t.holdings).values(rows).run();
    undo.holdings.push({ accountId, before: account.holdings.current, afterIds: rows.map((r) => r.id) });
  }

  for (const { row, categoryId, confirmed } of account.categoryUpdates) {
    // The file says this wasn't a transfer after all, so an automatic match no longer holds.
    if (row.transferMatchId && !TRANSFER_CATEGORY_IDS.has(categoryId)) removeTransferMatch(tx, row.transferMatchId);
    tx.update(t.transactions).set({ categoryId, fileCategoryId: categoryId, categorySource: confirmed ? 'user' : 'import', updatedAt: nowIso }).where(eq(t.transactions.id, row.id)).run();
  }

  if (account.newTransactions.length === 0 && account.covers === null) return;
  const batchId = newId();
  tx.insert(t.importBatches)
    .values({
      id: batchId,
      snapshotImportId: importId,
      createdAt: nowIso,
      fileName,
      format: 'json',
      accountId,
      rowCount: account.newTransactions.length,
      duplicateCount: account.duplicates,
      status: 'committed',
      coversFrom: account.covers?.from ?? null,
      coversThrough: account.covers?.through ?? null,
    })
    .run();
  for (const x of account.newTransactions) {
    tx.insert(t.transactions)
      .values({
        id: newId(),
        accountId,
        date: x.source.date,
        amountCents: x.amount,
        merchantName: x.source.description.slice(0, 80),
        description: x.source.description,
        categoryId: x.categoryId,
        fileCategoryId: x.categoryId,
        categorySource: x.categoryId === null ? null : x.confirmed ? 'user' : 'import',
        importBatchId: batchId,
        dedupeHash: x.dedupeHash,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
  }
}

/** All or nothing. The plan is worked out again here, so a stale preview can't be applied. */
export function commitSnapshot(db: Db, request: SnapshotRequest, today: CalendarDate, nowIso: string): SnapshotCommitResult {
  return db.transaction((tx) => {
    const snapshot = plan(tx, request, today);
    if (!snapshot.hasChanges) throw new SnapshotFileError('There’s nothing new in this file.');
    const importId = newId();
    const undo: UndoRecord = { balances: [], historyRemoved: [], historyWritten: [], termsAdded: [], termsReplaced: [], holdings: [], categories: [] };
    const before = categoryStates(tx);
    tx.insert(t.snapshotImports)
      .values({ id: importId, createdAt: nowIso, fileName: request.fileName, snapshotDate: snapshot.file.snapshotDate, accountCount: snapshot.accounts.length, status: 'committed', seenJson: JSON.stringify(snapshot.seen), undoJson: '{}' })
      .run();
    for (const account of snapshot.accounts) applyAccount(tx, account, { importId, fileName: request.fileName, snapshot, nowIso }, undo);
    reclassify(tx, today);
    // Compared after transfer matching, which can also recategorize transactions that were already here.
    for (const [transactionId, after] of categoryStates(tx)) {
      const earlier = before.get(transactionId);
      if (earlier && !sameCategory(earlier, after)) undo.categories.push({ transactionId, before: earlier, after });
    }
    tx.update(t.snapshotImports).set({ undoJson: JSON.stringify(undo) }).where(eq(t.snapshotImports.id, importId)).run();
    return {
      importId,
      added: sum(snapshot.accounts, (a) => a.newTransactions.length),
      balances: sum(snapshot.accounts, (a) => (a.balance.status === 'changed' ? 1 : 0)),
      categories: sum(snapshot.accounts, (a) => a.categoryUpdates.length),
    };
  });
}

/* ─────────────────────────────── Undo ──────────────────────────────── */

/** Returns how many transactions were removed. */
export function undoSnapshot(db: Db, importId: string, today: CalendarDate, nowIso: string): number {
  return db.transaction((tx) => {
    const row = tx.select().from(t.snapshotImports).where(eq(t.snapshotImports.id, importId)).get();
    if (!row) throw new Error('Import not found.');
    if (row.status === 'undone') throw new Error('This import was already undone.');
    if (newestSnapshotImport(tx)?.id !== importId) throw new Error('A newer JSON file was imported after this one. You need to undo that one first.');
    const undo = JSON.parse(row.undoJson) as UndoRecord;

    const batches = tx.select().from(t.importBatches).where(eq(t.importBatches.snapshotImportId, importId)).all();
    const removed = batches.reduce((total, b) => total + removeBatch(tx, b.id, nowIso), 0);

    for (const { accountId, before, after } of undo.balances) {
      const current = tx.select().from(t.accountBalances).where(eq(t.accountBalances.accountId, accountId)).get();
      if (!current || current.retrievedAt !== after.retrievedAt || current.amountCents !== after.amountCents) continue;
      tx.delete(t.accountBalances).where(eq(t.accountBalances.accountId, accountId)).run();
      if (before) tx.insert(t.accountBalances).values(before).run();
    }
    for (const written of undo.historyWritten) {
      tx.delete(t.balanceSnapshots).where(and(eq(t.balanceSnapshots.id, written.id), eq(t.balanceSnapshots.retrievedAt, written.retrievedAt))).run();
    }
    const accountsLeft = new Set(tx.select({ id: t.accounts.id }).from(t.accounts).all().map((a) => a.id));
    for (const { id: _id, ...point } of undo.historyRemoved) {
      if (accountsLeft.has(point.accountId)) tx.insert(t.balanceSnapshots).values(point).onConflictDoNothing().run();
    }

    for (const { replacedBy, termIds } of undo.termsReplaced) {
      // If something else has replaced it since, the older values stay retired.
      const current = tx.select().from(t.accountTerms).where(eq(t.accountTerms.id, replacedBy)).get();
      if (current?.status === 'active') tx.update(t.accountTerms).set({ status: 'active' }).where(inArray(t.accountTerms.id, termIds)).run();
    }
    if (undo.termsAdded.length > 0) tx.delete(t.accountTerms).where(inArray(t.accountTerms.id, undo.termsAdded)).run();

    for (const { accountId, before, afterIds } of undo.holdings) {
      const current = tx.select({ id: t.holdings.id }).from(t.holdings).where(eq(t.holdings.accountId, accountId)).all().map((h) => h.id);
      if (current.length !== afterIds.length || current.some((id) => !afterIds.includes(id))) continue;
      tx.delete(t.holdings).where(eq(t.holdings.accountId, accountId)).run();
      if (before.length > 0) tx.insert(t.holdings).values(before).run();
    }

    const states = categoryStates(tx);
    for (const { transactionId, before, after } of undo.categories) {
      const current = states.get(transactionId);
      if (current && sameCategory(current, after)) tx.update(t.transactions).set({ ...before, updatedAt: nowIso }).where(eq(t.transactions.id, transactionId)).run();
    }
    tx.update(t.snapshotImports).set({ status: 'undone', undoneAt: nowIso }).where(eq(t.snapshotImports.id, importId)).run();
    reclassify(tx, today);
    return removed;
  });
}
