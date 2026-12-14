/**
 * Plaid implementation of SyncProvider (official `plaid` SDK, v51+ client).
 * Only provider-neutral types leave this file. Tokens, account numbers and raw responses are
 * never logged.
 */
import { PlaidClient, PlaidEnvironment, PlaidError, type Plaid } from 'plaid';
import { isCalendarDate, type CalendarDate } from '@shared/dates/calendar';
import { dollarsToCents, normalizeDecimalString, percentToBasisPoints } from '@shared/finance/rounding';
import { negCents, type Cents } from '@shared/money/cents';
import { basisPoints, type BasisPoints } from '@shared/money/rates';
import {
  ProviderError,
  type ProviderAccount,
  type ProviderConnection,
  type ProviderHolding,
  type ProviderLiability,
  type ProviderTransaction,
  type SyncProvider,
  type TransactionsSyncPage,
} from './provider';

export interface PlaidSettings {
  clientId: string;
  secret: string;
  environment: 'sandbox' | 'production';
  countryCodes: string[];
}

const toCents = (value: number | null | undefined): Cents | null => (value === null || value === undefined ? null : dollarsToCents(value));
const toDate = (value: string | null | undefined): CalendarDate | null => (value && isCalendarDate(value.slice(0, 10)) ? (value.slice(0, 10) as CalendarDate) : null);
const toBps = (percent: number | null | undefined): BasisPoints | null =>
  percent === null || percent === undefined ? null : basisPoints(percentToBasisPoints(percent));

export function mapPlaidError(error: unknown): ProviderError {
  if (error instanceof PlaidError) {
    const body = (error.body ?? {}) as { error_code?: string; error_message?: string; display_message?: string | null };
    const code = body.error_code ?? '';
    const message = body.display_message ?? body.error_message ?? 'Plaid request failed.';
    if (code === 'ITEM_LOGIN_REQUIRED' || code === 'PENDING_EXPIRATION' || code === 'ACCESS_NOT_GRANTED') return new ProviderError('RELINK_REQUIRED', message);
    if (code === 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION') return new ProviderError('MUTATION_DURING_PAGINATION', message);
    if (code === 'PRODUCTS_NOT_SUPPORTED' || code === 'NO_LIABILITY_ACCOUNTS' || code === 'NO_INVESTMENT_ACCOUNTS' || code === 'PRODUCT_NOT_READY' || code === 'INVALID_PRODUCT')
      return new ProviderError('NOT_SUPPORTED', message);
    if (code === 'RATE_LIMIT_EXCEEDED') return new ProviderError('RATE_LIMITED', message);
    return new ProviderError('OTHER', `${code || 'PLAID_ERROR'}: ${message}`);
  }
  return new ProviderError('OTHER', error instanceof Error ? error.message : 'Unknown Plaid error.');
}

function mapAccount(account: Plaid.AccountBase): ProviderAccount {
  const type = String(account.type);
  return {
    providerAccountId: account.account_id,
    name: account.name,
    officialName: account.official_name,
    mask: account.mask,
    type: type === 'depository' || type === 'credit' || type === 'loan' || type === 'investment' ? type : 'other',
    subtype: account.subtype === null ? null : String(account.subtype),
    current: toCents(account.balances.current),
    available: toCents(account.balances.available),
    limit: toCents(account.balances.limit),
  };
}

export function mapTransaction(txn: Plaid.Transaction): ProviderTransaction {
  const pfc = txn.personal_finance_category;
  return {
    providerTransactionId: txn.transaction_id,
    providerAccountId: txn.account_id,
    pending: txn.pending,
    pendingTransactionId: txn.pending_transaction_id,
    date: toDate(txn.date) ?? (txn.date as CalendarDate),
    authorizedDate: toDate(txn.authorized_date),
    // Plaid: positive = money out. Ours: positive = money in.
    amountCents: negCents(dollarsToCents(txn.amount)),
    merchantName: txn.merchant_name ?? txn.name,
    description: txn.original_description ?? txn.name,
    providerCategory: pfc ? `${pfc.primary}:${pfc.detailed}` : null,
  };
}

function securityType(security: Plaid.Security | undefined): ProviderHolding['securityType'] {
  if (!security) return 'other';
  if (security.is_cash_equivalent || security.type === 'cash') return 'cash';
  switch (security.type) {
    case 'equity':
      return 'equity';
    case 'etf':
      return 'etf';
    case 'mutual fund':
      return 'mutual_fund';
    case 'cryptocurrency':
      return 'crypto';
    case 'fixed income':
      return 'fixed_income';
    default:
      return 'other';
  }
}

export class PlaidProvider implements SyncProvider {
  readonly name = 'plaid' as const;
  private readonly client: PlaidClient;

  constructor(private readonly settings: PlaidSettings) {
    this.client = new PlaidClient({
      environment: settings.environment === 'production' ? PlaidEnvironment.Production : PlaidEnvironment.Sandbox,
      clientId: settings.clientId,
      secret: settings.secret,
      timeoutInSeconds: 60,
      maxRetries: 1,
    });
  }

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      throw mapPlaidError(error);
    }
  }

  async createLinkToken(args: { clientUserId: string; accessTokenForUpdate?: string }): Promise<string> {
    const request: Plaid.LinkTokenCreateRequest = {
      client_name: 'Finance Command Center',
      language: 'en',
      country_codes: this.settings.countryCodes as Plaid.CountryCode[],
      user: { client_user_id: args.clientUserId },
      ...(args.accessTokenForUpdate
        ? { access_token: args.accessTokenForUpdate }
        : {
            products: ['transactions'],
            optional_products: ['liabilities', 'investments'],
            transactions: { days_requested: 730 },
          }),
    };
    const response = await this.call(() => this.client.link.createToken(request));
    return response.link_token;
  }

  async exchangePublicToken(publicToken: string): Promise<{ itemId: string; accessToken: string; institutionName: string | null; institutionId: string | null }> {
    const exchange = await this.call(() => this.client.item.exchangePublicToken({ public_token: publicToken }));
    let institutionId: string | null = null;
    let institutionName: string | null = null;
    try {
      const item = await this.client.item.get({ access_token: exchange.access_token });
      institutionId = item.item.institution_id ?? null;
      institutionName = item.item.institution_name ?? null;
    } catch {
      // Name is cosmetic; the caller falls back to the name Link reported.
    }
    return { itemId: exchange.item_id, accessToken: exchange.access_token, institutionId, institutionName };
  }

  async createSandboxPublicToken(institutionId: string): Promise<string> {
    if (this.settings.environment !== 'sandbox') throw new ProviderError('OTHER', 'Sandbox items can only be created in the Sandbox environment.');
    const response = await this.call(() =>
      this.client.sandbox.createPublicToken({
        institution_id: institutionId,
        initial_products: ['transactions', 'liabilities', 'investments'],
      }),
    );
    return response.public_token;
  }

  async getAccounts(connection: ProviderConnection): Promise<ProviderAccount[]> {
    const response = await this.call(() => this.client.accounts.get({ access_token: connection.accessToken }));
    return response.accounts.map(mapAccount);
  }

  async refreshBalances(connection: ProviderConnection): Promise<ProviderAccount[]> {
    const response = await this.call(() => this.client.accounts.getBalance({ access_token: connection.accessToken }));
    return response.accounts.map(mapAccount);
  }

  async syncTransactions(connection: ProviderConnection, cursor: string | null): Promise<TransactionsSyncPage> {
    const response = await this.call(() =>
      this.client.transactions.sync({
        access_token: connection.accessToken,
        ...(cursor ? { cursor } : {}),
        count: 500,
        options: { include_original_description: true },
      }),
    );
    return {
      added: response.added.map(mapTransaction),
      modified: response.modified.map(mapTransaction),
      removed: response.removed.map((r) => r.transaction_id),
      nextCursor: response.next_cursor,
      hasMore: response.has_more,
    };
  }

  async getLiabilities(connection: ProviderConnection): Promise<ProviderLiability[]> {
    const response = await this.call(() => this.client.liabilities.get({ access_token: connection.accessToken }));
    const result: ProviderLiability[] = [];
    for (const card of response.liabilities.credit ?? []) {
      if (!card.account_id) continue;
      const purchase = card.aprs.find((a) => String(a.apr_type) === 'purchase_apr');
      result.push({
        providerAccountId: card.account_id,
        purchaseApr: toBps(purchase?.apr_percentage),
        interestRate: null,
        lastStatementBalance: toCents(card.last_statement_balance),
        lastStatementDate: toDate(card.last_statement_issue_date),
        minimumPayment: toCents(card.minimum_payment_amount),
        nextPaymentDueDate: toDate(card.next_payment_due_date),
        originationDate: null,
        maturityDate: null,
      });
    }
    for (const loan of response.liabilities.student ?? []) {
      if (!loan.account_id) continue;
      result.push({
        providerAccountId: loan.account_id,
        purchaseApr: null,
        interestRate: toBps(loan.interest_rate_percentage),
        lastStatementBalance: toCents(loan.last_statement_balance),
        lastStatementDate: toDate(loan.last_statement_issue_date),
        minimumPayment: toCents(loan.minimum_payment_amount),
        nextPaymentDueDate: toDate(loan.next_payment_due_date),
        originationDate: toDate(loan.origination_date),
        maturityDate: toDate(loan.expected_payoff_date),
      });
    }
    for (const mortgage of response.liabilities.mortgage ?? []) {
      result.push({
        providerAccountId: mortgage.account_id,
        purchaseApr: null,
        interestRate: toBps(mortgage.interest_rate.percentage),
        lastStatementBalance: null,
        lastStatementDate: null,
        minimumPayment: toCents(mortgage.next_monthly_payment),
        nextPaymentDueDate: toDate(mortgage.next_payment_due_date),
        originationDate: toDate(mortgage.origination_date),
        maturityDate: toDate(mortgage.maturity_date),
      });
    }
    return result;
  }

  async getHoldings(connection: ProviderConnection): Promise<ProviderHolding[]> {
    const response = await this.call(() => this.client.investments.getHoldings({ access_token: connection.accessToken }));
    const securities = new Map(response.securities.map((s) => [s.security_id, s]));
    return response.holdings.map((h) => {
      const security = securities.get(h.security_id);
      return {
        providerAccountId: h.account_id,
        symbol: security?.ticker_symbol ?? null,
        name: security?.name ?? security?.ticker_symbol ?? 'Unknown security',
        securityType: securityType(security),
        quantity: normalizeDecimalString(h.quantity ?? 0),
        priceDollars: h.institution_price === null ? null : normalizeDecimalString(h.institution_price),
        priceAsOf: toDate(h.institution_price_as_of ?? h.institution_price_datetime ?? null),
        value: dollarsToCents(h.institution_value ?? 0),
        costBasis: toCents(h.cost_basis),
      };
    });
  }
}
