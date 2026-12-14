/**
 * Imports are previewed before commit, idempotent (hash dedupe), and undoable per batch.
 * The dedupe hash is stable across re-imports of the same file: identical rows within a file
 * are disambiguated by their occurrence index.
 */
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { formatLongDate, type CalendarDate } from '@shared/dates/calendar';
import type { CsvMapping, ImportBatch, ImportMapping, ImportPreview, ImportPreviewRequest } from '@shared/schemas/api';
import { zCsvMapping } from '@shared/schemas/api';
import type { Db } from '../db/client';
import * as t from '../db/schema';
import { newId } from '../lib/ids';
import { accountLabel, reclassify, ruleMatches } from '../services/ledger';
import { looksLikeOfx, parseCsv, parseOfx, type ParsedRow } from './parsers';

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/gu, ' ').trim();
}

export function dedupeHashes(accountId: string, rows: readonly ParsedRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const base = row.externalId ? `fitid|${row.externalId}` : `${row.date}|${row.amountCents}|${normalize(row.description)}`;
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);
    return createHash('sha256').update(`${accountId}|${base}|${occurrence}`).digest('hex');
  });
}

function parse(request: ImportPreviewRequest) {
  if (looksLikeOfx(request.fileName, request.content)) return { format: 'ofx' as const, ...parseOfx(request.content) };
  if (!request.mapping) return { format: 'csv' as const, headers: [], rows: [], errors: [{ line: 1, message: 'Choose which columns hold the date, description and amount.' }] };
  return { format: 'csv' as const, ...parseCsv(request.content, request.mapping) };
}

export function previewImport(db: Db, request: ImportPreviewRequest): ImportPreview & { parsed: ParsedRow[]; hashes: string[] } {
  const result = parse(request);
  const hashes = dedupeHashes(request.accountId, result.rows);
  const existing = new Set(
    db
      .select({ hash: t.transactions.dedupeHash })
      .from(t.transactions)
      .where(eq(t.transactions.accountId, request.accountId))
      .all()
      .flatMap((r) => (r.hash ? [r.hash] : [])),
  );
  // Rows that already arrived from the provider (same day, same amount) are also treated as duplicates.
  const providerRows = db
    .select()
    .from(t.transactions)
    .where(eq(t.transactions.accountId, request.accountId))
    .all()
    .filter((r) => r.importBatchId === null && r.providerTransactionId !== null && !r.pending);
  const providerKeys = new Map<string, number>();
  for (const r of providerRows) providerKeys.set(`${r.date}|${r.amountCents}`, (providerKeys.get(`${r.date}|${r.amountCents}`) ?? 0) + 1);
  const rules = db.select().from(t.merchantRules).all();
  const rows = result.rows.map((row, i) => {
    const hash = hashes[i] ?? '';
    let duplicate = existing.has(hash);
    const key = `${row.date}|${row.amountCents}`;
    const remaining = providerKeys.get(key) ?? 0;
    if (!duplicate && remaining > 0) {
      duplicate = true;
      providerKeys.set(key, remaining - 1);
    }
    const rule = rules.find((r) => ruleMatches(r, row.description, row.description));
    return {
      date: row.date,
      description: row.description,
      amountCents: row.amountCents,
      externalId: row.externalId,
      dedupeHash: hash,
      duplicate,
      categoryId: rule?.categoryId ?? null,
    };
  });
  return {
    format: result.format,
    headers: result.headers,
    rows,
    errors: result.errors,
    newCount: rows.filter((r) => !r.duplicate).length,
    duplicateCount: rows.filter((r) => r.duplicate).length,
    parsed: result.rows,
    hashes,
  };
}

export function commitImport(db: Db, request: ImportPreviewRequest, today: CalendarDate, nowIso: string): { batchId: string | null; added: number; duplicates: number } {
  const preview = previewImport(db, request);
  if (preview.errors.length > 0 && preview.rows.length === 0) throw new Error(preview.errors[0]?.message ?? 'Nothing to import.');
  const fresh = preview.rows.filter((r) => !r.duplicate);
  if (fresh.length === 0) return { batchId: null, added: 0, duplicates: preview.duplicateCount };
  const batchId = newId();
  db.transaction((tx) => {
    tx.insert(t.importBatches)
      .values({
        id: batchId,
        createdAt: nowIso,
        fileName: request.fileName,
        format: preview.format,
        accountId: request.accountId,
        rowCount: fresh.length,
        duplicateCount: preview.duplicateCount,
        status: 'committed',
      })
      .run();
    for (const row of fresh) {
      tx.insert(t.transactions)
        .values({
          id: newId(),
          accountId: request.accountId,
          date: row.date,
          amountCents: row.amountCents,
          merchantName: row.description.slice(0, 80),
          description: row.description,
          categoryId: row.categoryId,
          categorySource: row.categoryId ? 'rule' : null,
          importBatchId: batchId,
          dedupeHash: row.dedupeHash,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .onConflictDoNothing()
        .run();
    }
  });
  reclassify(db, today);
  return { batchId, added: fresh.length, duplicates: preview.duplicateCount };
}

/** Removes a batch's transactions, their split parts, and any transfer match they were part of. */
export function removeBatch(tx: Db, batchId: string, nowIso: string): number {
  const rows = tx.select().from(t.transactions).where(eq(t.transactions.importBatchId, batchId)).all();
  for (const row of rows) {
    tx.delete(t.transactions).where(eq(t.transactions.parentId, row.id)).run();
    if (row.transferMatchId) removeTransferMatch(tx, row.transferMatchId);
    tx.delete(t.transactions).where(eq(t.transactions.id, row.id)).run();
  }
  tx.update(t.importBatches).set({ status: 'undone', undoneAt: nowIso }).where(eq(t.importBatches.id, batchId)).run();
  return rows.length;
}

export function removeTransferMatch(tx: Db, matchId: string): void {
  tx.update(t.transactions).set({ transferMatchId: null }).where(eq(t.transactions.transferMatchId, matchId)).run();
  tx.delete(t.transferMatches).where(eq(t.transferMatches.id, matchId)).run();
}

export function undoImport(db: Db, batchId: string, nowIso: string): number {
  const batch = db.select().from(t.importBatches).where(eq(t.importBatches.id, batchId)).get();
  if (batch?.snapshotImportId) throw new Error('This is one part of a JSON file, which can only be undone as a whole.');
  return db.transaction((tx) => removeBatch(tx, batchId, nowIso));
}

/** The only dashboard file that can be undone: later ones were compared against what earlier ones wrote. */
export function newestSnapshotImport(db: Db): typeof t.snapshotImports.$inferSelect | null {
  return (
    db
      .select()
      .from(t.snapshotImports)
      .all()
      .filter((s) => s.status === 'committed')
      .reduce<typeof t.snapshotImports.$inferSelect | null>((newest, s) => (newest === null || s.createdAt > newest.createdAt ? s : newest), null)
  );
}

export function listBatches(db: Db): ImportBatch[] {
  const accounts = new Map(db.select().from(t.accounts).all().map((a) => [a.id, a]));
  const batches = db.select().from(t.importBatches).all();
  const total = (rows: typeof batches, key: 'rowCount' | 'duplicateCount') => rows.reduce((sum, b) => sum + b[key], 0);
  const newest = newestSnapshotImport(db);
  const files = db
    .select()
    .from(t.snapshotImports)
    .all()
    .map((s): ImportBatch => {
      const own = batches.filter((b) => b.snapshotImportId === s.id);
      return {
        id: s.id,
        createdAt: s.createdAt,
        fileName: s.fileName,
        format: 'json',
        accountLabel: `Snapshot from ${formatLongDate(s.snapshotDate)} · ${s.accountCount} account${s.accountCount === 1 ? '' : 's'}`,
        rowCount: total(own, 'rowCount'),
        duplicateCount: total(own, 'duplicateCount'),
        status: s.status,
        canUndo: s.id === newest?.id,
      };
    });
  const single = batches
    .filter((b) => b.snapshotImportId === null)
    .map((b): ImportBatch => {
      const account = accounts.get(b.accountId);
      return {
        id: b.id,
        createdAt: b.createdAt,
        fileName: b.fileName,
        format: b.format,
        accountLabel: account ? accountLabel(account) : 'Unknown account',
        rowCount: b.rowCount,
        duplicateCount: b.duplicateCount,
        status: b.status,
        canUndo: b.status === 'committed',
      };
    });
  return [...files, ...single].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export function listMappings(db: Db): ImportMapping[] {
  return db
    .select()
    .from(t.importMappings)
    .all()
    .map((m) => ({ id: m.id, name: m.name, mapping: zCsvMapping.parse(JSON.parse(m.configJson)) }));
}

export function saveMapping(db: Db, name: string, mapping: CsvMapping, nowIso: string): string {
  const existing = db.select().from(t.importMappings).all().find((m) => m.name === name);
  if (existing) {
    db.update(t.importMappings).set({ configJson: JSON.stringify(mapping) }).where(eq(t.importMappings.id, existing.id)).run();
    return existing.id;
  }
  const id = newId();
  db.insert(t.importMappings).values({ id, name, configJson: JSON.stringify(mapping), createdAt: nowIso }).run();
  return id;
}
