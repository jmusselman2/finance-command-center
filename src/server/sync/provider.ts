/**
 * Provider-neutral sync interface. Domain code only ever sees these types, so a second
 * provider (e.g. SimpleFIN) can be added by implementing SyncProvider.
 *
 * Sign convention (already normalised by the provider): amountCents > 0 = money INTO the account.
 * Balances: liabilities are a positive amount owed.
 */
import type { CalendarDate } from '@shared/dates/calendar';
import type { Cents } from '@shared/money/cents';
import type { BasisPoints } from '@shared/money/rates';

export interface ProviderConnection {
  itemId: string;
  accessToken: string;
}

export interface ProviderAccount {
  providerAccountId: string;
  name: string;
  officialName: string | null;
  mask: string | null;
  type: 'depository' | 'credit' | 'loan' | 'investment' | 'other';
  subtype: string | null;
  current: Cents | null;
  available: Cents | null;
  limit: Cents | null;
}

export interface ProviderTransaction {
  providerTransactionId: string;
  providerAccountId: string;
  pending: boolean;
  /** Set on a posted transaction that replaces a pending one. */
  pendingTransactionId: string | null;
  date: CalendarDate;
  authorizedDate: CalendarDate | null;
  amountCents: Cents;
  merchantName: string;
  description: string;
  providerCategory: string | null;
}

export interface TransactionsSyncPage {
  added: ProviderTransaction[];
  modified: ProviderTransaction[];
  removed: string[];
  nextCursor: string;
  hasMore: boolean;
}

export interface ProviderLiability {
  providerAccountId: string;
  purchaseApr: BasisPoints | null;
  interestRate: BasisPoints | null;
  lastStatementBalance: Cents | null;
  lastStatementDate: CalendarDate | null;
  minimumPayment: Cents | null;
  nextPaymentDueDate: CalendarDate | null;
  originationDate: CalendarDate | null;
  maturityDate: CalendarDate | null;
}

export interface ProviderHolding {
  providerAccountId: string;
  symbol: string | null;
  name: string;
  securityType: 'equity' | 'etf' | 'mutual_fund' | 'crypto' | 'cash' | 'fixed_income' | 'other';
  quantity: string;
  priceDollars: string | null;
  priceAsOf: CalendarDate | null;
  value: Cents;
  costBasis: Cents | null;
}

export type ProviderErrorCode = 'RELINK_REQUIRED' | 'MUTATION_DURING_PAGINATION' | 'NOT_SUPPORTED' | 'RATE_LIMITED' | 'OTHER';

export class ProviderError extends Error {
  override name = 'ProviderError';
  constructor(
    readonly code: ProviderErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface SyncProvider {
  readonly name: 'plaid';
  createLinkToken(args: { clientUserId: string; accessTokenForUpdate?: string }): Promise<string>;
  exchangePublicToken(publicToken: string): Promise<{ itemId: string; accessToken: string; institutionName: string | null; institutionId: string | null }>;
  /** Sandbox only: create an item without the Link UI (for testing). */
  createSandboxPublicToken?(institutionId: string): Promise<string>;
  getAccounts(connection: ProviderConnection): Promise<ProviderAccount[]>;
  refreshBalances(connection: ProviderConnection): Promise<ProviderAccount[]>;
  syncTransactions(connection: ProviderConnection, cursor: string | null): Promise<TransactionsSyncPage>;
  getLiabilities(connection: ProviderConnection): Promise<ProviderLiability[]>;
  getHoldings(connection: ProviderConnection): Promise<ProviderHolding[]>;
}
