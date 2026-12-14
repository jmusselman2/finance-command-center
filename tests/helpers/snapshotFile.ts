/** Builds a small, fake ChatGPT dashboard export. Amounts are dollars; positive = money out. */
import type { Db } from '@server/db/client';
import { createManualAccount } from '@server/services/accounts';
import { NOW_ISO } from './db';

export const account = (stableId: string, mask: string | null, category: string, balance: number | null, extra: object = {}) => ({
  stableId, institution: 'Test Bank', accountName: stableId, maskedIdentifier: mask, category, balance, balanceAsOf: null, basis: 'Connected', active: true, includeInNetWorth: true, ...extra,
});

export const txn = (id: string, accountId: string, date: string, amount: number, extra: object = {}) => ({
  id, accountId, date, description: `Shop ${id}`, amount, pending: false, category: 'groceries', detail: null, classification: 'spending', classificationBasis: 'Source record', ...extra,
});

export const holding = (accountId: string, ticker: string, value: number, extra: object = {}) => ({
  accountId, name: `${ticker} Fund`, ticker, type: 'etf', quantity: 2, value, price: value / 2, asOf: '2026-11-23', ...extra,
});

export const CHECKING = (balance: number | null = 1000, extra: object = {}) => account('chk', '1111', 'checking', balance, extra);
export const CARD = (balance: number | null = 200, extra: object = {}) => account('card', '2222', 'credit_card', balance, extra);
export const BROKERAGE = (balance: number | null = 500, extra: object = {}) => account('inv', '3333', 'taxable', balance, extra);

export interface FileParts {
  accounts?: object[];
  transactions?: object[];
  investmentHoldings?: object[];
  historicalSnapshots?: object[];
  [key: string]: unknown;
}

export function snapshotText(snapshotDate: string, parts: FileParts = {}): string {
  return JSON.stringify({ schemaVersion: 1, snapshotDate, currency: 'USD', accounts: [CHECKING(), CARD(), BROKERAGE()], historicalSnapshots: [], transactions: [], investmentHoldings: [], ...parts });
}

/** The app-side accounts the fake file describes. */
export function addAccounts(db: Db): { chk: string; card: string; inv: string } {
  const add = (name: string, mask: string, type: 'depository' | 'credit' | 'investment', role: 'checking' | 'credit_card' | 'brokerage') =>
    createManualAccount(db, { institutionName: 'Test Bank', name, mask, type, role, notes: null, includeInSafeToSpend: false, includeInEmergencyReserve: false }, NOW_ISO);
  return { chk: add('Checking', '1111', 'depository', 'checking'), card: add('Card', '2222', 'credit', 'credit_card'), inv: add('Brokerage', '3333', 'investment', 'brokerage') };
}
