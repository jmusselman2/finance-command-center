import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { calendarDate as d } from '@shared/dates/calendar';
import { openDatabase } from '@server/db/client';
import * as t from '@server/db/schema';
import { commitImport, previewImport, undoImport } from '@server/import/importService';
import { createManualAccount } from '@server/services/accounts';
import { loadLedger } from '@server/services/ledger';
import { recurringItems, recurringResponse } from '@server/services/recurring';
import { agedDb, demoDb, emptyDb, NOW_ISO, ROOT_DIR, TODAY } from '../helpers/db';

const csv = (rows: string[]) => ['Date,Description,Amount', ...rows].join('\n');
const mapping = { dateColumn: 'Date', descriptionColumn: 'Description', amountColumn: 'Amount', debitColumn: null, creditColumn: null, dateFormat: 'YYYY-MM-DD' as const, signConvention: 'inflow_positive' as const, hasHeader: true };
const newAccount = (db: ReturnType<typeof emptyDb>['db'], name: string) =>
  createManualAccount(db, { institutionName: 'Bank', name, mask: null, type: 'depository', role: 'checking', notes: null, includeInSafeToSpend: true, includeInEmergencyReserve: false }, NOW_ISO);

describe('ledger coverage', () => {
  it('linked demo data is complete through today', () => {
    const { coverage } = loadLedger(demoDb().db, TODAY);
    expect(coverage.month('2026-12').status).toBe('complete');
    expect(coverage.month('2026-01').status).toBe('complete');
  });

  it('aged data covers October and part of November, and nothing in December', () => {
    const { coverage } = loadLedger(agedDb().db, TODAY);
    expect([coverage.from, coverage.through]).toEqual(['2026-10-01', '2026-11-23']);
    expect((['2026-09', '2026-10', '2026-11', '2026-12'] as const).map((m) => coverage.month(m).status)).toEqual(['none', 'complete', 'partial', 'none']);
    expect(coverage.completeMonthsBefore('2026-12', 3)).toEqual(['2026-10']);
  });

  it('an import covers its first to last transaction, unless the user says it reaches further', () => {
    const { db } = emptyDb();
    const accountId = newAccount(db, 'Checking');
    const request = { fileName: 'a.csv', content: csv(['2026-11-01,Shop,-5.00', '2026-11-20,Shop,-6.00']), accountId, mapping };
    expect(previewImport(db, request, TODAY)).toMatchObject({ coversFrom: '2026-11-01', coversThrough: '2026-11-20' });
    commitImport(db, request, TODAY, NOW_ISO);
    expect(loadLedger(db, TODAY).coverage.month('2026-11').status).toBe('partial');

    // The same file again adds no rows, but the user knows the statement ran to the month's end.
    const again = commitImport(db, { ...request, coversThrough: d('2026-11-30') }, TODAY, NOW_ISO);
    expect(again.added).toBe(0);
    expect(loadLedger(db, TODAY).coverage.month('2026-11').status).toBe('complete');
    // Saving the same dates again adds nothing, so it records nothing: no pile of empty imports.
    const batches = db.select().from(t.importBatches).all().length;
    expect(commitImport(db, { ...request, coversThrough: d('2026-11-30') }, TODAY, NOW_ISO)).toMatchObject({ batchId: null, added: 0 });
    expect(db.select().from(t.importBatches).all().length).toBe(batches);
    undoImport(db, again.batchId ?? '', NOW_ISO);
    expect(loadLedger(db, TODAY).coverage.month('2026-11').status).toBe('partial');
    expect(() => commitImport(db, { ...request, coversThrough: d('2027-01-01') }, TODAY, NOW_ISO)).toThrow(/after today/u);
  });

  it('covered dates never leave out the file’s own rows', () => {
    const { db } = emptyDb();
    const accountId = newAccount(db, 'Checking');
    const request = { fileName: 'nov.csv', content: csv(['2026-11-01,Shop,-5.00', '2026-11-30,Shop,-6.00']), accountId, mapping };
    const result = commitImport(db, { ...request, coversFrom: d('2026-11-10'), coversThrough: d('2026-11-20') }, TODAY, NOW_ISO);
    expect(db.select().from(t.importBatches).where(eq(t.importBatches.id, result.batchId ?? '')).get()).toMatchObject({ coversFrom: '2026-11-01', coversThrough: '2026-11-30' });
    expect(loadLedger(db, TODAY).coverage.month('2026-11').status).toBe('complete');
  });

  it('a row dated after today never makes the covered dates reach past today', () => {
    const { db } = emptyDb();
    const accountId = newAccount(db, 'Checking');
    // A scheduled payment the bank already lists for Dec 20; today is Dec 13.
    const request = { fileName: 'dec.csv', content: csv(['2026-12-01,Shop,-5.00', '2026-12-20,Rent,-900.00']), accountId, mapping };
    const preview = previewImport(db, request, TODAY);
    expect(preview.coversThrough).toBe(TODAY);
    // The page sends both dates once either changes; widening the start must work.
    const result = commitImport(db, { ...request, coversFrom: d('2026-11-25'), coversThrough: preview.coversThrough ?? undefined }, TODAY, NOW_ISO);
    expect(result.added).toBe(2);
    expect(db.select().from(t.importBatches).where(eq(t.importBatches.id, result.batchId ?? '')).get()).toMatchObject({ coversFrom: '2026-11-25', coversThrough: TODAY });
  });

  it('days between two imports that neither covers are missing until a file fills them', () => {
    const { db } = emptyDb();
    const accountId = newAccount(db, 'Checking');
    const load = (from: string, through: string) =>
      commitImport(db, { fileName: `${from}.csv`, content: csv([`${from},Shop,-5.00`, `${through},Shop,-6.00`]), accountId, mapping }, TODAY, NOW_ISO);
    load('2026-10-01', '2026-11-24');
    load('2026-12-01', '2026-12-12');
    const before = loadLedger(db, TODAY).coverage;
    expect((['2026-10', '2026-11', '2026-12'] as const).map((m) => before.month(m).status)).toEqual(['complete', 'partial', 'complete']);
    expect(before.completeMonthsBefore('2026-12', 3)).toEqual(['2026-10']);
    expect(before.gaps).toEqual([{ from: '2026-11-25', through: '2026-11-30' }]);

    load('2026-11-25', '2026-11-30');
    const after = loadLedger(db, TODAY).coverage;
    expect(after.month('2026-11').status).toBe('complete');
    expect(after.gaps).toEqual([]);
  });

  it('recurring bills aren’t called late, stopped or new because of a gap', () => {
    const { db } = emptyDb();
    const accountId = newAccount(db, 'Checking');
    const load = (rows: string[], coversFrom: string, coversThrough: string) =>
      commitImport(db, { fileName: `${coversFrom}.csv`, content: csv(rows), accountId, mapping, coversFrom: d(coversFrom), coversThrough: d(coversThrough) }, TODAY, NOW_ISO);
    load(['2026-08-28,Gym,-20.00', '2026-09-28,Gym,-20.00', '2026-10-28,Gym,-20.00', '2026-08-10,Water,-30.00', '2026-09-10,Water,-30.00', '2026-10-10,Water,-30.00'], '2026-08-01', '2026-11-04');
    // Nothing covers Nov 5 – Dec 8: the gym's Nov 27 charge could be in there.
    load(['2026-12-10,Shop,-1.00'], '2026-12-09', '2026-12-13');
    const item = (name: string) => recurringItems(db, loadLedger(db, TODAY)).find((i) => i.displayName === name);
    expect(item('Gym')).toMatchObject({ stopped: false, nextStatus: 'no_data' });
    expect(item('Water')).toMatchObject({ stopped: false, nextStatus: 'no_data' });
    expect(recurringResponse(db, loadLedger(db, TODAY)).historyDays).toBe(96 + 5);

    load(['2026-11-20,Shop,-1.00'], '2026-11-05', '2026-12-08');
    expect(item('Gym')).toMatchObject({ stopped: false, nextStatus: 'late' });
    expect(item('Water')).toMatchObject({ stopped: true });
  });

  it('a bill first seen right after a gap isn’t called new', () => {
    const rows = ['2026-10-16,Gym,-20.00', '2026-11-15,Gym,-20.00'];
    const isNew = (historyThrough: string) => {
      const { db } = emptyDb();
      const accountId = newAccount(db, 'Checking');
      const load = (data: string[], from: string, through: string) =>
        commitImport(db, { fileName: `${from}.csv`, content: csv(data), accountId, mapping, coversFrom: d(from), coversThrough: d(through) }, TODAY, NOW_ISO);
      load(['2026-08-02,Shop,-1.00'], '2026-08-01', historyThrough);
      load(rows, '2026-10-15', '2026-12-13');
      return recurringItems(db, loadLedger(db, TODAY)).find((i) => i.displayName === 'Gym')?.isNew;
    };
    expect(isNew('2026-10-14')).toBe(true);
    expect(isNew('2026-08-05')).toBe(false);
  });

  it('older imports without recorded dates share the span of the file they came from', () => {
    const { db } = emptyDb();
    const [a, b] = [newAccount(db, 'A'), newAccount(db, 'B')];
    const add = (accountId: string, dates: string[]) => {
      db.insert(t.importBatches).values({ id: accountId, createdAt: NOW_ISO, fileName: 'all.html', format: 'csv', accountId, rowCount: dates.length, duplicateCount: 0, status: 'committed' }).run();
      for (const date of dates) db.insert(t.transactions).values({ id: `${accountId}-${date}`, accountId, date: d(date), amountCents: -100, merchantName: 'X', description: 'X', importBatchId: accountId, createdAt: NOW_ISO, updatedAt: NOW_ISO }).run();
    };
    add(a, ['2026-10-01', '2026-11-24']);
    add(b, ['2026-10-12']);
    const { coverage } = loadLedger(db, TODAY);
    expect(coverage.windows.get(b)).toMatchObject({ from: '2026-10-01', through: '2026-11-24' });
    db.update(t.importBatches).set({ status: 'undone' }).where(eq(t.importBatches.id, b)).run();
  });

  it('no transactions means no coverage', () => {
    expect(loadLedger(emptyDb().db, TODAY).coverage).toMatchObject({ from: null, through: null });
  });
});

describe('migrations', () => {
  it('upgrade a database already on the JSON import migration without losing rows', () => {
    const source = resolve(ROOT_DIR, 'src/server/db/migrations');
    const dir = mkdtempSync(join(tmpdir(), 'finance-migrate-'));
    mkdirSync(join(dir, 'old/meta'), { recursive: true });
    const earlier = ['0000_init', '0001_snapshot_imports'];
    for (const tag of earlier) copyFileSync(join(source, `${tag}.sql`), join(dir, `old/${tag}.sql`));
    const journal = JSON.parse(readFileSync(join(source, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ tag: string }> };
    expect(journal.entries.slice(0, earlier.length).map((e) => e.tag)).toEqual(earlier);
    writeFileSync(join(dir, 'old/meta/_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.slice(0, earlier.length) }));
    const path = join(dir, 'old.sqlite');
    const old = new Database(path);
    migrate(drizzle(old), { migrationsFolder: join(dir, 'old') });
    old.exec(`insert into accounts (id, institution_name, name, type, role, side, is_manual, created_at, updated_at) values ('a','Bank','Checking','depository','checking','asset',1,'x','x');
      insert into import_batches (id, created_at, file_name, format, account_id, row_count, duplicate_count, status) values ('b','${NOW_ISO}','old.csv','csv','a',1,0,'committed');
      insert into transactions (id, account_id, date, amount_cents, merchant_name, description, irregular, import_batch_id, created_at, updated_at) values ('t','a','2026-11-02',500,'PAYROLL','PAYROLL',1,'b','x','x');`);
    old.close();

    const upgraded = openDatabase(path);
    expect(upgraded.db.select().from(t.importBatches).get()).toMatchObject({ id: 'b', coversFrom: null, coversThrough: null });
    expect(upgraded.db.select().from(t.transactions).get()).toMatchObject({ id: 't', irregular: true, irregularSource: 'user' }); // set before sources existed: the user's
    expect(loadLedger(upgraded.db, TODAY).coverage).toMatchObject({ from: '2026-11-02', through: '2026-11-02' });
    upgraded.sqlite.close();
  });
});
