import type { Plaid } from 'plaid';
import { mapTransaction } from '@server/sync/plaid';
import type {
  ProviderError} from '@server/sync/provider';
import {
  type ProviderAccount,
  type ProviderConnection,
  type ProviderHolding,
  type ProviderLiability,
  type SyncProvider,
  type TransactionsSyncPage,
} from '@server/sync/provider';
import { dollarsToCents } from '@shared/finance/rounding';

/** Plays back Plaid Sandbox fixture pages keyed by the cursor they are requested with. */
export class FakePlaidProvider implements SyncProvider {
  readonly name = 'plaid' as const;
  pages = new Map<string, Plaid.TransactionsSyncResponse>();
  accounts: Plaid.AccountBase[] = [];
  failOnCursor: { cursor: string; error: ProviderError; times: number } | null = null;
  calls: Array<string | null> = [];
  liabilities: ProviderLiability[] = [];
  holdings: ProviderHolding[] = [];

  createLinkToken(): Promise<string> {
    return Promise.resolve('link-sandbox-test');
  }
  exchangePublicToken(): Promise<{ itemId: string; accessToken: string; institutionName: string | null; institutionId: string | null }> {
    return Promise.resolve({ itemId: 'item-1', accessToken: 'access-sandbox-test', institutionName: 'First Platypus Bank', institutionId: 'ins_109508' });
  }
  getAccounts(_connection: ProviderConnection): Promise<ProviderAccount[]> {
    return Promise.resolve(
      this.accounts.map((a) => ({
        providerAccountId: a.account_id,
        name: a.name,
        officialName: a.official_name,
        mask: a.mask,
        type: String(a.type) as ProviderAccount['type'],
        subtype: a.subtype === null ? null : String(a.subtype),
        current: a.balances.current === null ? null : dollarsToCents(a.balances.current),
        available: a.balances.available === null ? null : dollarsToCents(a.balances.available),
        limit: a.balances.limit === null ? null : dollarsToCents(a.balances.limit),
      })),
    );
  }
  refreshBalances(connection: ProviderConnection): Promise<ProviderAccount[]> {
    return this.getAccounts(connection);
  }
  syncTransactions(_connection: ProviderConnection, cursor: string | null): Promise<TransactionsSyncPage> {
    this.calls.push(cursor);
    const key = cursor ?? '';
    if (this.failOnCursor && this.failOnCursor.cursor === key && this.failOnCursor.times > 0) {
      this.failOnCursor.times -= 1;
      return Promise.reject(this.failOnCursor.error);
    }
    const page = this.pages.get(key);
    if (!page) return Promise.resolve({ added: [], modified: [], removed: [], nextCursor: key, hasMore: false });
    return Promise.resolve({
      added: page.added.map(mapTransaction),
      modified: page.modified.map(mapTransaction),
      removed: page.removed.map((r) => r.transaction_id),
      nextCursor: page.next_cursor,
      hasMore: page.has_more,
    });
  }
  getLiabilities(): Promise<ProviderLiability[]> {
    return Promise.resolve(this.liabilities);
  }
  getHoldings(): Promise<ProviderHolding[]> {
    return Promise.resolve(this.holdings);
  }
}
