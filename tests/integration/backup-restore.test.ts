/** Backups must come back through the same buttons that made them, against a real file on disk. */
import type * as NodeFs from 'node:fs';
import type * as ClientModule from '@server/db/client';
import type * as LedgerModule from '@server/services/ledger';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type AppContext } from '@server/app';
import { openDatabase } from '@server/db/client';
import * as t from '@server/db/schema';
import { getSetting } from '@server/db/repo';
import { createClock } from '@server/lib/clock';
import { ensureInitialized } from '@server/services/bootstrap';
import { RECLASSIFY_RULES_VERSION } from '@server/services/ledger';
import { getJson, testEnv } from '../helpers/app';
import { NOW_ISO, ROOT_DIR, TODAY } from '../helpers/db';

// Lets a test make the final swap of the database file fail, the way a locked file would on Windows.
const fsControl = vi.hoisted(() => ({ failRename: false, failWalRemoval: false }));
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof NodeFs>();
  const renameSync: typeof fs.renameSync = (from, to) => {
    if (fsControl.failRename) throw Object.assign(new Error('EBUSY: resource busy or locked, rename'), { code: 'EBUSY' });
    fs.renameSync(from, to);
  };
  const rmSync: typeof fs.rmSync = (path, options) => {
    if (fsControl.failWalRemoval && String(path).endsWith('finance.sqlite-wal')) throw Object.assign(new Error('EPERM: operation not permitted, unlink'), { code: 'EPERM' });
    fs.rmSync(path, options);
  };
  return { ...fs, default: { ...fs, renameSync, rmSync }, renameSync, rmSync };
});

// Lets a test make the reclassify that follows a restore fail.
const ledgerControl = vi.hoisted(() => ({ failReclassify: false }));
vi.mock('@server/services/ledger', async (importOriginal) => {
  const ledger = await importOriginal<typeof LedgerModule>();
  return {
    ...ledger,
    reclassifyOnRulesChange: (...args: Parameters<typeof ledger.reclassifyOnRulesChange>) => {
      if (ledgerControl.failReclassify) throw new Error('constraint failed');
      return ledger.reclassifyOnRulesChange(...args);
    },
  };
});

// Lets a test make the first reopen of the database file fail once, the way a scanner's lock would.
const clientControl = vi.hoisted(() => ({ failNextOpenOf: null as string | null }));
vi.mock('@server/db/client', async (importOriginal) => {
  const client = await importOriginal<typeof ClientModule>();
  return {
    ...client,
    openDatabase: (path: string) => {
      if (clientControl.failNextOpenOf !== null && path === clientControl.failNextOpenOf) {
        clientControl.failNextOpenOf = null;
        throw Object.assign(new Error('EBUSY: resource busy or locked, open'), { code: 'EBUSY' });
      }
      return client.openDatabase(path);
    },
  };
});

let dir: string;
let ctx: AppContext;
let app: Hono;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'finance-restore-'));
  const handle = openDatabase(join(dir, 'finance.sqlite'));
  ensureInitialized(handle.db, { today: TODAY, nowIso: NOW_ISO, rootDir: ROOT_DIR, seedDemoOnFirstRun: true });
  ctx = { env: testEnv(), clock: createClock(TODAY), handle, provider: null, rootDir: ROOT_DIR, version: 'test' };
  app = createApp(ctx);
});
afterEach(() => {
  fsControl.failRename = false;
  fsControl.failWalRemoval = false;
  ledgerControl.failReclassify = false;
  clientControl.failNextOpenOf = null;
  ctx.handle.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const backup = async () => Buffer.from(await (await app.request('/api/backup')).arrayBuffer());
const restore = async (body: Uint8Array<ArrayBuffer>) => {
  const response = await app.request('/api/restore', { method: 'POST', body });
  return { status: response.status, body: (await response.json()) as { ok?: boolean; error?: string; safetyCopy?: string; warning?: string } };
};
const transactionCount = () => ctx.handle.db.select({ id: t.transactions.id }).from(t.transactions).all().length;
const leftovers = () => readdirSync(dir).filter((name) => name.includes('restoring'));

describe('backup and restore', () => {
  it('a downloaded backup restores exactly what it held, and keeps a copy of what it replaced', async () => {
    const before = transactionCount();
    const saved = await backup();
    ctx.handle.db.delete(t.transactions).run();
    expect(transactionCount()).toBe(0);

    const result = await restore(saved);
    expect(result).toMatchObject({ status: 200, body: { ok: true } });
    expect(transactionCount()).toBe(before);
    // The app keeps working on the restored file, and what it replaced is still there.
    await getJson(app, '/api/overview');
    const replaced = new Database(result.body.safetyCopy ?? '', { readonly: true });
    expect(replaced.prepare('select count(*) n from transactions').get()).toEqual({ n: 0 });
    replaced.close();
    expect(leftovers()).toEqual([]);
  });

  it('changes made after a restore are saved to the file', async () => {
    expect((await restore(await backup())).status).toBe(200);
    ctx.handle.db.delete(t.transactions).run();
    ctx.handle.sqlite.close();
    ctx.handle = openDatabase(join(dir, 'finance.sqlite'));
    expect(transactionCount()).toBe(0);
  });

  it('restores a backup made by an older version and upgrades it', async () => {
    const source = resolve(ROOT_DIR, 'src/server/db/migrations');
    const migrationsFolder = join(dir, 'old-migrations');
    mkdirSync(join(migrationsFolder, 'meta'), { recursive: true });
    copyFileSync(join(source, '0000_init.sql'), join(migrationsFolder, '0000_init.sql'));
    const journal = JSON.parse(readFileSync(join(source, 'meta/_journal.json'), 'utf8')) as { entries: unknown[] };
    writeFileSync(join(migrationsFolder, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.slice(0, 1) }));
    const old = new Database(join(dir, 'old.sqlite'));
    old.pragma('journal_mode = WAL');
    migrate(drizzle(old), { migrationsFolder });
    old.exec("insert into accounts (id, institution_name, name, type, role, side, is_manual, created_at, updated_at) values ('kept','Bank','Checking','depository','checking','asset',1,'x','x')");
    const saved = new Uint8Array(old.serialize());
    old.close();

    expect((await restore(saved)).status).toBe(200);
    expect(ctx.handle.db.select().from(t.accounts).all().map((a) => a.id)).toEqual(['kept']);
    expect(ctx.handle.db.select().from(t.importBatches).all()).toEqual([]);
    // An older backup never ran the current rules; restoring applies them once.
    expect(getSetting(ctx.handle.db, 'reclassifyRulesVersion')).toBe(RECLASSIFY_RULES_VERSION);
    expect(ctx.handle.sqlite.prepare("select name from sqlite_master where name = 'rejected_transfer_pairs'").get()).toBeTruthy();
  });

  it('a write-ahead log another program holds open reopens the current data and says so', async () => {
    const saved = await backup();
    ctx.handle.db.delete(t.transactions).run();
    // Another program (a DB browser, a second copy of the app) keeps the write-ahead log in use.
    const other = new Database(join(dir, 'finance.sqlite'));
    other.prepare('select count(*) from accounts').get();
    fsControl.failWalRemoval = true;
    try {
      const result = await restore(saved);
      expect(result.status).toBe(500);
      expect(result.body.error).toMatch(/was not restored.*left as it was/u);
      expect(transactionCount()).toBe(0);
      await getJson(app, '/api/overview');
      expect(leftovers()).toEqual([]);
    } finally {
      other.close();
    }
  });

  it('a restore that worked is reported as restored even if the step after it fails', async () => {
    const saved = await backup();
    const count = transactionCount();
    ctx.handle.db.delete(t.transactions).run();
    ledgerControl.failReclassify = true;

    const result = await restore(saved);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ ok: true });
    expect(result.body.safetyCopy).toMatch(/before-restore/u);
    expect(result.body.warning).toMatch(/restored/u);
    expect(transactionCount()).toBe(count);
  });

  it('a failed swap reopens the current data and says so', async () => {
    const saved = await backup();
    expect(transactionCount()).toBeGreaterThan(0);
    ctx.handle.db.delete(t.transactions).run();
    fsControl.failRename = true;

    const result = await restore(saved);
    expect(result.status).toBe(500);
    expect(result.body.error).toMatch(/was not restored.*left as it was/u);
    // The current data, open and readable, not the backup.
    expect(transactionCount()).toBe(0);
    await getJson(app, '/api/overview');
    expect(leftovers()).toEqual([]);
  });

  it('a swap whose restored file can’t be reopened puts the current data back and says so', async () => {
    const saved = await backup();
    ctx.handle.db.delete(t.transactions).run();
    clientControl.failNextOpenOf = join(dir, 'finance.sqlite');

    const result = await restore(saved);
    expect(result.status).toBe(500);
    expect(result.body.error).toMatch(/was not restored.*as it was/u);
    // The current data, open and readable, not the backup.
    expect(transactionCount()).toBe(0);
    await getJson(app, '/api/overview');
    expect(leftovers()).toEqual([]);
  });

  it('refuses anything that isn’t a usable backup and leaves the data alone', async () => {
    const before = transactionCount();
    const otherPath = join(dir, 'other.sqlite');
    const other = new Database(otherPath);
    other.exec('create table notes (x); insert into notes values (1)');
    other.close();
    const damaged = await backup();
    damaged.fill(0xff, 4096, Math.min(damaged.length, 200_000));

    const cases: Array<[string, Uint8Array<ArrayBuffer>]> = [
      ['not SQLite', new Uint8Array(500)],
      ['another SQLite file', new Uint8Array(readFileSync(otherPath))],
      ['a damaged backup', new Uint8Array(damaged)],
    ];
    for (const [name, body] of cases) {
      const result = await restore(body);
      expect([name, result.status]).toEqual([name, 400]);
      expect(result.body.error).toBeTruthy();
      expect(transactionCount()).toBe(before);
    }
    expect(leftovers()).toEqual([]);
    expect(readdirSync(dir).some((name) => name.includes('before-restore'))).toBe(false);
    writeFileSync(join(dir, 'still-writable'), '');
  });
});
