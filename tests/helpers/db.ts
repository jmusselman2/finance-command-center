import { fileURLToPath } from 'node:url';
import { eq, gt, lt, or } from 'drizzle-orm';
import { calendarDate, type CalendarDate } from '@shared/dates/calendar';
import { balanceAsOf } from '@shared/domain/networth';
import { openDatabase, type DatabaseHandle } from '@server/db/client';
import { listSnapshots } from '@server/db/repo';
import * as t from '@server/db/schema';
import { ensureInitialized } from '@server/services/bootstrap';

export const ROOT_DIR = fileURLToPath(new URL('../..', import.meta.url));
export const TODAY: CalendarDate = calendarDate('2026-12-13');
export const NOW_ISO = '2026-12-13T18:00:00.000Z';

export function demoDb(today: CalendarDate = TODAY): DatabaseHandle {
  const handle = openDatabase(':memory:');
  ensureInitialized(handle.db, { today, nowIso: NOW_ISO, rootDir: ROOT_DIR, seedDemoOnFirstRun: true });
  return handle;
}

export function emptyDb(): DatabaseHandle {
  const handle = openDatabase(':memory:');
  ensureInitialized(handle.db, { today: TODAY, nowIso: NOW_ISO, rootDir: ROOT_DIR, seedDemoOnFirstRun: false });
  return handle;
}

export const AGED_FROM: CalendarDate = calendarDate('2026-10-01');
export const AGED_THROUGH: CalendarDate = calendarDate('2026-11-23');

/**
 * Two months of history imported three weeks ago and nothing since: transactions and balances
 * exist only from AGED_FROM to AGED_THROUGH, every account is manual, and TODAY is 20 days later.
 */
export function agedDb(): DatabaseHandle {
  const handle = demoDb();
  const { db } = handle;
  db.delete(t.transactions).where(or(gt(t.transactions.date, AGED_THROUGH), lt(t.transactions.date, AGED_FROM))).run();
  db.delete(t.balanceSnapshots).where(or(gt(t.balanceSnapshots.date, AGED_THROUGH), lt(t.balanceSnapshots.date, AGED_FROM))).run();
  db.update(t.accounts).set({ isManual: true, institutionId: null }).run();
  db.delete(t.institutions).run();
  for (const accountId of new Set(db.select().from(t.transactions).all().map((row) => row.accountId))) {
    const rowCount = db.select().from(t.transactions).where(eq(t.transactions.accountId, accountId)).all().length;
    db.insert(t.importBatches)
      .values({ id: `aged-${accountId}`, createdAt: '2026-11-23T18:00:00.000Z', fileName: 'history.csv', format: 'csv', accountId, rowCount, duplicateCount: 0, status: 'committed', coversFrom: AGED_FROM, coversThrough: AGED_THROUGH })
      .run();
    db.update(t.transactions).set({ importBatchId: `aged-${accountId}` }).where(eq(t.transactions.accountId, accountId)).run();
  }
  const snapshots = listSnapshots(db);
  for (const balance of db.select().from(t.accountBalances).all()) {
    const last = balanceAsOf(snapshots.filter((s) => s.accountId === balance.accountId), AGED_THROUGH);
    const amountCents = last?.amount ?? null;
    db.update(t.accountBalances)
      .set({ amountCents, unknownReason: amountCents === null ? 'No balance recorded.' : null, source: 'manual', asOf: AGED_THROUGH, confidence: 'conditional' })
      .where(eq(t.accountBalances.accountId, balance.accountId))
      .run();
  }
  return handle;
}
