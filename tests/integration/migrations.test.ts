import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { expect, it } from 'vitest';
import { openDatabase } from '@server/db/client';
import * as t from '@server/db/schema';
import { NOW_ISO, ROOT_DIR } from '../helpers/db';

it('upgrading an older database keeps its rows and remembers which categories came from a file', () => {
  const source = resolve(ROOT_DIR, 'src/server/db/migrations');
  const dir = mkdtempSync(join(tmpdir(), 'finance-migrate-'));
  mkdirSync(join(dir, 'old/meta'), { recursive: true });
  copyFileSync(join(source, '0000_init.sql'), join(dir, 'old/0000_init.sql'));
  const journal = JSON.parse(readFileSync(join(source, 'meta/_journal.json'), 'utf8')) as { entries: unknown[] };
  writeFileSync(join(dir, 'old/meta/_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.slice(0, 1) }));
  const path = join(dir, 'old.sqlite');
  const old = new Database(path);
  migrate(drizzle(old), { migrationsFolder: join(dir, 'old') });
  old.exec(`insert into categories (id, name, group_name, treatment, icon) values ('dining','Dining','Food','expense','x');
    insert into accounts (id, institution_name, name, type, role, side, is_manual, created_at, updated_at) values ('a','Bank','Checking','depository','checking','asset',1,'x','x');
    insert into import_batches (id, created_at, file_name, format, account_id, row_count, duplicate_count, status) values ('b','${NOW_ISO}','old.csv','csv','a',3,0,'committed');
    insert into transactions (id, account_id, date, amount_cents, merchant_name, description, import_batch_id, category_id, category_source, created_at, updated_at) values
      ('from-file','a','2026-11-02',1,'A','A','b','dining','import','x','y'),
      ('confirmed-in-file','a','2026-11-02',2,'B','B','b','dining','user','x','x'),
      ('edited-here','a','2026-11-02',3,'C','C','b','dining','user','x','y');`);
  old.close();

  const upgraded = openDatabase(path);
  expect(upgraded.db.select().from(t.importBatches).get()).toMatchObject({ id: 'b', snapshotImportId: null });
  expect(Object.fromEntries(upgraded.db.select().from(t.transactions).all().map((r) => [r.id, r.fileCategoryId]))).toEqual({ 'from-file': 'dining', 'confirmed-in-file': 'dining', 'edited-here': null });
  upgraded.sqlite.close();
});

it('flags set before irregular_source existed count as the user’s', () => {
  const source = resolve(ROOT_DIR, 'src/server/db/migrations');
  const dir = mkdtempSync(join(tmpdir(), 'finance-migrate-'));
  mkdirSync(join(dir, 'old/meta'), { recursive: true });
  copyFileSync(join(source, '0000_init.sql'), join(dir, 'old/0000_init.sql'));
  const journal = JSON.parse(readFileSync(join(source, 'meta/_journal.json'), 'utf8')) as { entries: unknown[] };
  writeFileSync(join(dir, 'old/meta/_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.slice(0, 1) }));
  const path = join(dir, 'old.sqlite');
  const old = new Database(path);
  migrate(drizzle(old), { migrationsFolder: join(dir, 'old') });
  old.exec(`insert into accounts (id, institution_name, name, type, role, side, is_manual, created_at, updated_at) values ('a','Bank','Checking','depository','checking','asset',1,'x','x');
    insert into transactions (id, account_id, date, amount_cents, merchant_name, description, irregular, created_at, updated_at) values
      ('flagged','a','2026-11-02',100,'Payroll','Payroll',1,'x','x'),
      ('plain','a','2026-11-03',100,'Payroll','Payroll',0,'x','x');`);
  old.close();

  const upgraded = openDatabase(path);
  expect(Object.fromEntries(upgraded.db.select().from(t.transactions).all().map((r) => [r.id, [r.irregularSource, r.irregularReviewPending]]))).toEqual({
    flagged: ['user', true],
    plain: [null, false],
  });
  expect(upgraded.sqlite.prepare("select name from sqlite_master where name = 'rejected_transfer_pairs'").get()).toBeTruthy();
  upgraded.sqlite.close();
});
