/**
 * Plaid Sandbox-shaped fixtures (user_good at "First Platypus Bank"). Shapes follow the
 * /transactions/sync, /accounts/get, /liabilities/get and /investments/holdings/get responses;
 * amounts use Plaid's sign convention (positive = money out).
 */
import type { Plaid } from 'plaid';

type Txn = Plaid.Transaction;

export function plaidTxn(overrides: Partial<Txn> & Pick<Txn, 'transaction_id' | 'account_id' | 'amount' | 'name' | 'date'>): Txn {
  return {
    account_owner: null,
    pending_transaction_id: null,
    payment_meta: {} as Plaid.PaymentMeta,
    location: {} as Plaid.Location,
    authorized_date: null,
    authorized_datetime: null,
    datetime: null,
    payment_channel: 'online',
    transaction_code: null,
    iso_currency_code: 'USD',
    unofficial_currency_code: null,
    merchant_name: null,
    original_description: null,
    pending: false,
    personal_finance_category: null,
    ...overrides,
  };
}

export const ACCOUNTS: Plaid.AccountBase[] = [
  {
    account_id: 'BxBXxLj1m4HMXBm9WZZmCWVbPjX16EHwv99vp',
    balances: { available: 100, current: 110, limit: null, iso_currency_code: 'USD', unofficial_currency_code: null },
    mask: '0000',
    name: 'Plaid Checking',
    official_name: 'Plaid Gold Standard 0% Interest Checking',
    type: 'depository',
    subtype: 'checking',
  },
  {
    account_id: 'dVzbVMLjrxTnLjX4G66XUp5GLklm4oiZy88yK',
    balances: { available: 200, current: 210, limit: null, iso_currency_code: 'USD', unofficial_currency_code: null },
    mask: '1111',
    name: 'Plaid Saving',
    official_name: 'Plaid Silver Standard 0.1% Interest Saving',
    type: 'depository',
    subtype: 'savings',
  },
  {
    account_id: 'Pp1Vpkl9w8sajvK6oEEKtr7vZxBnGpf7LxxLE',
    balances: { available: null, current: 410, limit: 2000, iso_currency_code: 'USD', unofficial_currency_code: null },
    mask: '3333',
    name: 'Plaid Credit Card',
    official_name: 'Plaid Diamond 12.5% APR Interest Credit Card',
    type: 'credit',
    subtype: 'credit card',
  },
];

export const CHECKING = ACCOUNTS[0]!.account_id;
export const SAVINGS = ACCOUNTS[1]!.account_id;
export const CARD = ACCOUNTS[2]!.account_id;

export const PAGE_1: Plaid.TransactionsSyncResponse = {
  transactions_update_status: 'HISTORICAL_UPDATE_COMPLETE',
  accounts: [],
  added: [
    plaidTxn({ transaction_id: 'lPNjeW1nR6CDn5okmGQ6hEpMo4lLNoSrzqDje', account_id: CARD, amount: 6.33, name: 'Uber 072515 SF**POOL**', merchant_name: 'Uber', date: '2026-12-01', personal_finance_category: { primary: 'TRANSPORTATION', detailed: 'TRANSPORTATION_TAXIS_AND_RIDE_SHARES', confidence_level: 'VERY_HIGH' } }),
    plaidTxn({ transaction_id: 'KdDjmojBERUKx3JkDd9RuxA5EvejA4SENO4AA', account_id: CARD, amount: 500, name: 'United Airlines', merchant_name: 'United Airlines', date: '2026-12-02', personal_finance_category: { primary: 'TRAVEL', detailed: 'TRAVEL_FLIGHTS', confidence_level: 'VERY_HIGH' } }),
  ],
  modified: [],
  removed: [],
  next_cursor: 'cursor-page-1',
  has_more: true,
  request_id: 'req-1',
};

export const PAGE_2: Plaid.TransactionsSyncResponse = {
  ...PAGE_1,
  added: [
    plaidTxn({ transaction_id: 'yhnUVvtcGGcCKU0bcz8PDQr5ZUxUXebUvbKC0', account_id: CHECKING, amount: -2815.5, name: 'ACME PAYROLL DIR DEP', date: '2026-12-04', personal_finance_category: { primary: 'INCOME', detailed: 'INCOME_WAGES', confidence_level: 'HIGH' } }),
    plaidTxn({ transaction_id: 'pending-starbucks-1', account_id: CARD, amount: 4.33, name: 'Starbucks', merchant_name: 'Starbucks', date: '2026-12-12', pending: true, personal_finance_category: { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_COFFEE', confidence_level: 'VERY_HIGH' } }),
  ],
  next_cursor: 'cursor-page-2',
  has_more: false,
  request_id: 'req-2',
};

/** Second sync: the pending Starbucks posts (new id, pending_transaction_id points at it), Uber is modified, United is removed. */
export const UPDATE_PAGE: Plaid.TransactionsSyncResponse = {
  ...PAGE_1,
  added: [
    plaidTxn({ transaction_id: 'posted-starbucks-1', pending_transaction_id: 'pending-starbucks-1', account_id: CARD, amount: 4.83, name: 'Starbucks', merchant_name: 'Starbucks', date: '2026-12-13', personal_finance_category: { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_COFFEE', confidence_level: 'VERY_HIGH' } }),
  ],
  modified: [
    plaidTxn({ transaction_id: 'lPNjeW1nR6CDn5okmGQ6hEpMo4lLNoSrzqDje', account_id: CARD, amount: 7.33, name: 'Uber 072515 SF**POOL**', merchant_name: 'Uber', date: '2026-12-01', personal_finance_category: { primary: 'TRANSPORTATION', detailed: 'TRANSPORTATION_TAXIS_AND_RIDE_SHARES', confidence_level: 'VERY_HIGH' } }),
  ],
  removed: [{ transaction_id: 'KdDjmojBERUKx3JkDd9RuxA5EvejA4SENO4AA', account_id: CARD }, { transaction_id: 'pending-starbucks-1', account_id: CARD }],
  next_cursor: 'cursor-page-3',
  has_more: false,
  request_id: 'req-3',
};
