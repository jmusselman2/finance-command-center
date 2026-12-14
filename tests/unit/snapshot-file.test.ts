import { describe, expect, it } from 'vitest';
import { fileCategory, parseSnapshotFile } from '@server/import/snapshotFile';
import { CHECKING, snapshotText, txn } from '../helpers/snapshotFile';

describe('ChatGPT dashboard file', () => {
  it('reads a valid file and keeps unknown values null', () => {
    const file = parseSnapshotFile(snapshotText('2026-11-24', { accounts: [CHECKING(null)], transactions: [txn('a', 'chk', '2026-11-20', 5)] }));
    expect(file.accounts[0]).toMatchObject({ balance: null, apr: null });
    expect(file.transactions).toHaveLength(1);
  });

  it.each([
    ['text that is not JSON', 'Date,Amount', /isn’t valid JSON/u],
    ['another layout', '{"format":"finance-command-center/v1"}', /ChatGPT dashboard export/u],
    ['a newer layout', snapshotText('2026-11-24', { schemaVersion: 2 }), /schemaVersion/u],
    ['an impossible date', snapshotText('2026-13-45'), /snapshotDate/u],
    ['another currency', snapshotText('2026-11-24', { currency: 'EUR' }), /currency/u],
    ['a transaction for an account that isn’t listed', snapshotText('2026-11-24', { transactions: [txn('a', 'ghost', '2026-11-20', 5)] }), /ghost/u],
    ['a repeated account', snapshotText('2026-11-24', { accounts: [CHECKING(), CHECKING()] }), /more than once/u],
  ])('refuses %s', (_name, text, message) => {
    expect(() => parseSnapshotFile(text)).toThrow(message);
  });

  it('maps its classifications to this app’s categories', () => {
    const base = { category: null, detail: null };
    expect(fileCategory({ ...base, classification: 'income' }, false)).toBe('paycheck');
    expect(fileCategory({ ...base, classification: 'income', detail: 'income_interest_earned' }, false)).toBe('interest-income');
    expect(fileCategory({ ...base, classification: 'debt_credit' }, true)).toBe('loan-payment');
    expect(fileCategory({ ...base, classification: 'debt_credit' }, false)).toBe('card-payment');
    expect(fileCategory({ classification: 'spending', category: 'financial', detail: 'financial_insurance' }, false)).toBe('insurance');
    expect(fileCategory({ ...base, classification: 'uncertain', category: 'groceries' }, false)).toBeNull();
  });
});
