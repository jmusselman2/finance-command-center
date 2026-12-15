import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as t from '@server/db/schema';
import { encryptSecret, decryptSecret } from '@server/lib/crypto';
import { redact } from '@server/lib/log';
import { ProviderError } from '@server/sync/provider';
import { syncInstitution, type SyncContext } from '@server/sync/syncService';
import { splitTransaction } from '@server/services/transactions';
import { emptyDb, NOW_ISO, TODAY } from '../helpers/db';
import { FakePlaidProvider } from '../helpers/fakeProvider';
import { ACCOUNTS, PAGE_1, PAGE_2, UPDATE_PAGE } from '../fixtures/plaid/sandbox';

const KEY = randomBytes(32).toString('base64');

function setup() {
  const handle = emptyDb();
  const provider = new FakePlaidProvider();
  provider.accounts = ACCOUNTS;
  provider.pages.set('', PAGE_1);
  provider.pages.set('cursor-page-1', PAGE_2);
  handle.db
    .insert(t.institutions)
    .values({
      id: 'inst-1',
      name: 'First Platypus Bank',
      provider: 'plaid',
      providerItemId: 'item-1',
      accessTokenEncrypted: encryptSecret('access-sandbox-1234', KEY),
      status: 'never_synced',
      createdAt: NOW_ISO,
    })
    .run();
  const ctx: SyncContext = { db: handle.db, provider, encryptionKey: KEY, today: () => TODAY, nowIso: () => NOW_ISO };
  const plaidRows = () => handle.db.select().from(t.transactions).all().filter((r) => r.providerTransactionId !== null);
  const institution = () => handle.db.select().from(t.institutions).where(eq(t.institutions.id, 'inst-1')).get()!;
  return { ...handle, provider, ctx, plaidRows, institution };
}

describe('Plaid sync', () => {
  let env: ReturnType<typeof setup>;
  beforeEach(() => {
    env = setup();
  });

  it('pulls every page, maps signs and categories, saves the cursor', async () => {
    const result = await syncInstitution(env.ctx, 'inst-1');
    expect(result.ok).toBe(true);
    expect(result.added).toBe(4);
    const rows = env.plaidRows();
    expect(rows).toHaveLength(4);
    const uber = rows.find((r) => r.merchantName === 'Uber')!;
    expect(uber.amountCents).toBe(-633); // Plaid +6.33 out → −633 cents
    expect(uber.categoryId).toBe('transportation');
    const payroll = rows.find((r) => r.description.includes('PAYROLL'))!;
    expect(payroll.amountCents).toBe(281550);
    expect(payroll.categoryId).toBe('paycheck');
    expect(env.institution().cursor).toBe('cursor-page-2');
    expect(env.institution().status).toBe('ok');
    expect(env.db.select().from(t.accounts).all().filter((a) => !a.isManual)).toHaveLength(3);
  });

  it('re-sync of the same pages adds zero rows (idempotent)', async () => {
    await syncInstitution(env.ctx, 'inst-1');
    env.db.update(t.institutions).set({ cursor: null }).where(eq(t.institutions.id, 'inst-1')).run();
    await syncInstitution(env.ctx, 'inst-1');
    expect(env.plaidRows()).toHaveLength(4);
  });

  it('applies modified and removed rows; pending → posted replaces the pending row and keeps user edits', async () => {
    await syncInstitution(env.ctx, 'inst-1');
    const pending = env.plaidRows().find((r) => r.providerTransactionId === 'pending-starbucks-1')!;
    expect(pending.pending).toBe(true);
    env.db.update(t.transactions).set({ categoryId: 'groceries', categorySource: 'user', notes: 'coffee beans' }).where(eq(t.transactions.id, pending.id)).run();
    const uber = env.plaidRows().find((r) => r.merchantName === 'Uber')!;
    env.db.update(t.transactions).set({ categoryId: 'travel', categorySource: 'user' }).where(eq(t.transactions.id, uber.id)).run();

    env.provider.pages.set('cursor-page-2', UPDATE_PAGE);
    const result = await syncInstitution(env.ctx, 'inst-1');
    expect(result.ok).toBe(true);

    const rows = env.plaidRows();
    expect(rows.find((r) => r.merchantName === 'United Airlines')).toBeUndefined();
    const starbucks = rows.filter((r) => r.merchantName === 'Starbucks');
    expect(starbucks).toHaveLength(1);
    expect(starbucks[0]!.id).toBe(pending.id);
    expect(starbucks[0]!.providerTransactionId).toBe('posted-starbucks-1');
    expect(starbucks[0]!.pending).toBe(false);
    expect(starbucks[0]!.amountCents).toBe(-483);
    expect(starbucks[0]!.categoryId).toBe('groceries');
    expect(starbucks[0]!.notes).toBe('coffee beans');
    const uberAfter = rows.find((r) => r.merchantName === 'Uber')!;
    expect(uberAfter.amountCents).toBe(-733);
    expect(uberAfter.categoryId).toBe('travel');
    expect(rows).toHaveLength(3);
    expect(env.institution().cursor).toBe('cursor-page-3');
  });

  it('a transaction the bank removes takes its split parts’ unmatch records with it', async () => {
    await syncInstitution(env.ctx, 'inst-1');
    const united = env.plaidRows().find((r) => r.merchantName === 'United Airlines')!;
    const half = (Math.abs(united.amountCents) / 2 / 100).toFixed(2);
    const rest = ((Math.abs(united.amountCents) - Math.round(Number(half) * 100)) / 100).toFixed(2);
    splitTransaction(env.db, united.id, { parts: [{ amount: half, categoryId: 'travel' }, { amount: rest, categoryId: 'travel' }] }, NOW_ISO);
    const parts = env.db.select().from(t.transactions).where(eq(t.transactions.parentId, united.id)).all();
    for (const part of parts) env.db.insert(t.rejectedTransferPairs).values({ firstKey: 'provider:elsewhere', secondKey: `row:${part.id}`, createdAt: NOW_ISO }).run();

    env.provider.pages.set('cursor-page-2', UPDATE_PAGE);
    await syncInstitution(env.ctx, 'inst-1');
    expect(env.plaidRows().find((r) => r.merchantName === 'United Airlines')).toBeUndefined();
    expect(env.db.select().from(t.rejectedTransferPairs).all()).toEqual([]);
  });

  it('resumes from the saved cursor after a failure mid-pagination, applying nothing partial', async () => {
    env.provider.failOnCursor = { cursor: 'cursor-page-1', error: new ProviderError('OTHER', 'network down'), times: 1 };
    const failed = await syncInstitution(env.ctx, 'inst-1');
    expect(failed.ok).toBe(false);
    expect(env.plaidRows()).toHaveLength(0);
    expect(env.institution().cursor).toBeNull();
    expect(env.institution().status).toBe('error');

    const retried = await syncInstitution(env.ctx, 'inst-1');
    expect(retried.ok).toBe(true);
    expect(env.plaidRows()).toHaveLength(4);
    expect(env.provider.calls).toEqual([null, 'cursor-page-1', null, 'cursor-page-1']);
  });

  it('restarts pagination from the original cursor on a mutation-during-pagination error', async () => {
    env.provider.failOnCursor = { cursor: 'cursor-page-1', error: new ProviderError('MUTATION_DURING_PAGINATION', 'changed'), times: 1 };
    const result = await syncInstitution(env.ctx, 'inst-1');
    expect(result.ok).toBe(true);
    expect(env.provider.calls).toEqual([null, 'cursor-page-1', null, 'cursor-page-1']);
    expect(env.plaidRows()).toHaveLength(4);
  });

  it('marks the institution for re-link with a clear message', async () => {
    env.provider.failOnCursor = { cursor: '', error: new ProviderError('RELINK_REQUIRED', 'login required'), times: 1 };
    await syncInstitution(env.ctx, 'inst-1');
    expect(env.institution().status).toBe('relink_required');
    expect(env.institution().statusMessage).toBe('First Platypus Bank needs you to sign in again.');
  });

  it('pending card transactions never change the stored balance (provider balance is used as-is)', async () => {
    await syncInstitution(env.ctx, 'inst-1');
    const card = env.db.select().from(t.accounts).where(eq(t.accounts.mask, '3333')).get()!;
    const balance = env.db.select().from(t.accountBalances).where(eq(t.accountBalances.accountId, card.id)).get()!;
    expect(balance.amountCents).toBe(41000);
    expect(card.side).toBe('liability');
  });
});

describe('secrets', () => {
  it('encrypts access tokens at rest and round-trips', () => {
    const encrypted = encryptSecret('access-sandbox-abc', KEY);
    expect(encrypted).not.toContain('access-sandbox');
    expect(decryptSecret(encrypted, KEY)).toBe('access-sandbox-abc');
  });
  it('redacts tokens and long numbers from log lines', () => {
    const line = redact('token access-sandbox-1234abcd-12 acct 123456789012 {"secret":"shh"}');
    expect(line).not.toContain('1234abcd');
    expect(line).not.toContain('123456789012');
    expect(line).not.toContain('shh');
  });
});
