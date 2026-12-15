/** "Not a transfer" must stick: through reclassify, a restart, and every later sync or import. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { transferPairKey } from '@shared/domain/transfers';
import { openDatabase, type DatabaseHandle } from '@server/db/client';
import { listRejectedTransferPairKeys, setSetting } from '@server/db/repo';
import * as t from '@server/db/schema';
import { clearDemoData, ensureInitialized, loadDemoData } from '@server/services/bootstrap';
import { reclassify, reclassifyOnRulesChange } from '@server/services/ledger';
import { commitImport, undoImport } from '@server/import/importService';
import { createManualAccount } from '@server/services/accounts';
import { matchTransfer, splitTransaction, unmatchTransfer, unsplitTransaction } from '@server/services/transactions';
import { demoDb, emptyDb, NOW_ISO, ROOT_DIR, TODAY } from '../helpers/db';

type Db = DatabaseHandle['db'];

/** An automatic match from the demo data and its legs. */
function autoMatch(db: Db): { matchId: string; legIds: string[] } {
  const match = db.select().from(t.transferMatches).where(eq(t.transferMatches.method, 'auto')).get();
  if (!match) throw new Error('The demo data has no automatic transfer match.');
  const legIds = db.select().from(t.transactions).where(eq(t.transactions.transferMatchId, match.id)).all().map((r) => r.id);
  return { matchId: match.id, legIds };
}

const matchIdsOf = (db: Db, legIds: readonly string[]) => legIds.map((id) => db.select().from(t.transactions).where(eq(t.transactions.id, id)).get()?.transferMatchId ?? null);

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

describe('rejected transfer pairs', () => {
  it('unmatch → reclassify → still unmatched', () => {
    const { db } = demoDb();
    const { matchId, legIds } = autoMatch(db);
    expect(legIds.length).toBeGreaterThanOrEqual(2);
    unmatchTransfer(db, matchId, NOW_ISO);
    reclassify(db, TODAY);
    expect(matchIdsOf(db, legIds)).toEqual(legIds.map(() => null));
    expect(listRejectedTransferPairKeys(db).has(transferPairKey(legIds[0]!, legIds[1]!))).toBe(true);
  });

  it('unmatch → restart → still unmatched', () => {
    dir = mkdtempSync(join(tmpdir(), 'finance-rejections-'));
    const path = join(dir, 'finance.sqlite');
    const start = () => {
      const handle = openDatabase(path);
      ensureInitialized(handle.db, { today: TODAY, nowIso: NOW_ISO, rootDir: ROOT_DIR, seedDemoOnFirstRun: true });
      return { handle, reclassified: reclassifyOnRulesChange(handle.db, TODAY) };
    };
    const first = start();
    const { matchId, legIds } = autoMatch(first.handle.db);
    unmatchTransfer(first.handle.db, matchId, NOW_ISO);
    first.handle.sqlite.close();

    const second = start();
    expect(matchIdsOf(second.handle.db, legIds)).toEqual(legIds.map(() => null));
    // A sync after the restart doesn't pair them either.
    reclassify(second.handle.db, TODAY);
    expect(matchIdsOf(second.handle.db, legIds)).toEqual(legIds.map(() => null));
    second.handle.sqlite.close();

    const third = start();
    expect(third.reclassified).toBe(false);
    third.handle.sqlite.close();
  });

  it('a restart after a rules change still keeps the pair unmatched', () => {
    const { db } = demoDb();
    const { matchId, legIds } = autoMatch(db);
    unmatchTransfer(db, matchId, NOW_ISO);
    setSetting(db, 'reclassifyRulesVersion', 0);
    expect(reclassifyOnRulesChange(db, TODAY)).toBe(true);
    expect(matchIdsOf(db, legIds)).toEqual(legIds.map(() => null));
  });

  it('matching by hand removes the rejection, and unmatching again restores it', () => {
    const { db } = demoDb();
    const { matchId, legIds } = autoMatch(db);
    const key = transferPairKey(legIds[0]!, legIds[1]!);
    unmatchTransfer(db, matchId, NOW_ISO);
    const manualId = matchTransfer(db, legIds, NOW_ISO);
    expect(listRejectedTransferPairKeys(db).has(key)).toBe(false);
    unmatchTransfer(db, manualId, NOW_ISO);
    expect(listRejectedTransferPairKeys(db).has(key)).toBe(true);
  });

  it('deleting a rejected leg removes its rejection', () => {
    const { db } = demoDb();
    const { matchId, legIds } = autoMatch(db);
    unmatchTransfer(db, matchId, NOW_ISO);
    db.delete(t.transactions).where(eq(t.transactions.id, legIds[0]!)).run();
    expect([...listRejectedTransferPairKeys(db)].some((key) => key.split('|').includes(legIds[0]!))).toBe(false);
  });

  it('rules version: reclassify runs once, and again when the version changes', () => {
    const { db } = demoDb();
    expect(reclassifyOnRulesChange(db, TODAY)).toBe(true);
    expect(reclassifyOnRulesChange(db, TODAY)).toBe(false);
    setSetting(db, 'reclassifyRulesVersion', 0);
    expect(reclassifyOnRulesChange(db, TODAY)).toBe(true);
    expect(reclassifyOnRulesChange(db, TODAY)).toBe(false);
  });

  it('unmatch → undo the import → import it again → still unmatched', () => {
    const { db } = emptyDb();
    const mapping = { dateColumn: 'Date', descriptionColumn: 'Description', amountColumn: 'Amount', debitColumn: null, creditColumn: null, dateFormat: 'YYYY-MM-DD' as const, signConvention: 'inflow_positive' as const, hasHeader: true };
    const account = (name: string) =>
      createManualAccount(db, { institutionName: 'Bank', name, mask: null, type: 'depository', role: 'checking', notes: null, includeInSafeToSpend: true, includeInEmergencyReserve: false }, NOW_ISO);
    const checking = account('Checking');
    const savings = account('Savings');
    const file = (accountId: string, row: string) => ({ fileName: `${accountId}.csv`, content: `Date,Description,Amount\n${row}`, accountId, mapping });
    commitImport(db, file(checking, '2026-11-02,Transfer to savings,-100.00'), TODAY, NOW_ISO);
    const savingsFile = file(savings, '2026-11-02,Transfer from checking,100.00');
    const { batchId } = commitImport(db, savingsFile, TODAY, NOW_ISO);
    const outflow = () => db.select().from(t.transactions).where(eq(t.transactions.accountId, checking)).get()!;
    expect(outflow().transferMatchId).not.toBeNull();

    unmatchTransfer(db, outflow().transferMatchId!, NOW_ISO);
    undoImport(db, batchId!, NOW_ISO);
    commitImport(db, savingsFile, TODAY, NOW_ISO);
    expect(outflow().transferMatchId).toBeNull();
    reclassify(db, TODAY);
    expect(outflow().transferMatchId).toBeNull();
  });

  it('deleting split parts forgets what was said about them, instead of keeping it forever', () => {
    const { db } = demoDb();
    const parent = db.select().from(t.transactions).all().find((r) => r.amountCents < -2000 && r.parentId === null && r.transferMatchId === null && !r.isSplitParent && !r.pending)!;
    const half = (Math.abs(parent.amountCents) / 2 / 100).toFixed(2);
    const rest = ((Math.abs(parent.amountCents) - Math.round(Number(half) * 100)) / 100).toFixed(2);
    const split = () => splitTransaction(db, parent.id, { parts: [{ amount: half, categoryId: 'groceries' }, { amount: rest, categoryId: 'dining' }] }, NOW_ISO);
    const parts = () => db.select().from(t.transactions).where(eq(t.transactions.parentId, parent.id)).all().map((r) => r.id);
    const rejectPart = (id: string) => db.insert(t.rejectedTransferPairs).values({ firstKey: 'provider:elsewhere', secondKey: `row:${id}`, createdAt: NOW_ISO }).run();
    const stale = () => db.select().from(t.rejectedTransferPairs).all().filter((r) => r.secondKey.startsWith('row:'));

    split();
    for (const id of parts()) rejectPart(id);
    split();
    expect(stale().map((r) => r.secondKey)).toEqual([]);

    for (const id of parts()) rejectPart(id);
    unsplitTransaction(db, parent.id, NOW_ISO);
    expect(stale()).toEqual([]);
  });

  it('loading demo data starts with no unmatch records', () => {
    const { db } = emptyDb();
    db.insert(t.rejectedTransferPairs).values({ firstKey: 'row:a', secondKey: 'row:b', createdAt: NOW_ISO }).run();
    expect(loadDemoData(db, { today: TODAY, nowIso: NOW_ISO, rootDir: ROOT_DIR }).ok).toBe(true);
    expect(db.select().from(t.rejectedTransferPairs).all()).toEqual([]);
  });

  it('clearing demo data forgets what was said about demo transactions', () => {
    const { db } = demoDb();
    const { matchId } = autoMatch(db);
    unmatchTransfer(db, matchId, NOW_ISO);
    db.insert(t.rejectedTransferPairs).values({ firstKey: 'provider:real-1', secondKey: 'provider:real-2', createdAt: NOW_ISO }).run();
    expect(db.select().from(t.rejectedTransferPairs).all().length).toBe(2);
    clearDemoData(db, { today: TODAY, nowIso: NOW_ISO, rootDir: ROOT_DIR });
    // Only the record about real transactions is left.
    expect(db.select().from(t.rejectedTransferPairs).all().map((r) => r.firstKey)).toEqual(['provider:real-1']);
  });
});
