/**
 * Sync engine. For each institution:
 *   1. Pull every /transactions/sync page into memory, starting at the saved cursor. If the
 *      provider reports a mutation during pagination, restart from the ORIGINAL cursor.
 *   2. Pull accounts (cached balances), liabilities and holdings (when supported).
 *   3. Apply everything — added → modified → removed, plus the new cursor — in ONE SQLite
 *      transaction. Any failure ⇒ nothing applied, cursor unchanged, the next sync resumes.
 * Upserts key on the provider transaction id, so replays never duplicate rows. A posted row
 * whose pending_transaction_id matches a stored pending row REPLACES it in place, keeping the
 * user's category, notes and tags.
 */
import { eq, inArray } from 'drizzle-orm';
import type { CalendarDate } from '@shared/dates/calendar';
import type { SyncResult } from '@shared/schemas/api';
import type { Db } from '../db/client';
import { forgetRowRejections, writeBalance } from '../db/repo';
import * as t from '../db/schema';
import { decryptSecret } from '../lib/crypto';
import { newId } from '../lib/ids';
import { log } from '../lib/log';
import { applyConfigToLinkedAccount, sideForRole } from '../services/household';
import { reclassify } from '../services/ledger';
import { categoryForProvider } from './categoryMap';
import {
  ProviderError,
  type ProviderAccount,
  type ProviderConnection,
  type ProviderHolding,
  type ProviderLiability,
  type ProviderTransaction,
  type SyncProvider,
} from './provider';

export interface SyncContext {
  db: Db;
  provider: SyncProvider;
  encryptionKey: string;
  today: () => CalendarDate;
  nowIso: () => string;
}

interface PulledData {
  added: ProviderTransaction[];
  modified: ProviderTransaction[];
  removed: string[];
  cursor: string;
  accounts: ProviderAccount[];
  liabilities: ProviderLiability[] | null;
  holdings: ProviderHolding[] | null;
}

const MAX_PAGINATION_RESTARTS = 3;

export async function pullAllPages(provider: SyncProvider, connection: ProviderConnection, startCursor: string | null) {
  for (let attempt = 0; attempt <= MAX_PAGINATION_RESTARTS; attempt += 1) {
    const added: ProviderTransaction[] = [];
    const modified: ProviderTransaction[] = [];
    const removed: string[] = [];
    let cursor = startCursor;
    try {
      for (;;) {
        const page = await provider.syncTransactions(connection, cursor);
        added.push(...page.added);
        modified.push(...page.modified);
        removed.push(...page.removed);
        cursor = page.nextCursor;
        if (!page.hasMore) break;
      }
      return { added, modified, removed, cursor: cursor ?? '' };
    } catch (error) {
      if (error instanceof ProviderError && error.code === 'MUTATION_DURING_PAGINATION' && attempt < MAX_PAGINATION_RESTARTS) continue;
      throw error;
    }
  }
  throw new ProviderError('OTHER', 'Transactions kept changing during sync. Try again in a minute.');
}

async function optional<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ProviderError && error.code === 'NOT_SUPPORTED') return null;
    throw error;
  }
}

export async function syncInstitution(ctx: SyncContext, institutionId: string): Promise<SyncResult['institutions'][number]> {
  const institution = ctx.db.select().from(t.institutions).where(eq(t.institutions.id, institutionId)).get();
  if (!institution || !institution.accessTokenEncrypted || !institution.providerItemId) {
    return { id: institutionId, name: institution?.name ?? 'Unknown', ok: false, added: 0, modified: 0, removed: 0, message: 'Institution is not linked.' };
  }
  const connection: ProviderConnection = {
    itemId: institution.providerItemId,
    accessToken: decryptSecret(institution.accessTokenEncrypted, ctx.encryptionKey),
  };
  const attemptAt = ctx.nowIso();
  ctx.db.update(t.institutions).set({ lastAttemptAt: attemptAt }).where(eq(t.institutions.id, institutionId)).run();
  let pulled: PulledData;
  try {
    const pages = await pullAllPages(ctx.provider, connection, institution.cursor);
    const accounts = await ctx.provider.getAccounts(connection);
    const liabilities = await optional(() => ctx.provider.getLiabilities(connection));
    const holdings = await optional(() => ctx.provider.getHoldings(connection));
    pulled = { ...pages, accounts, liabilities, holdings };
  } catch (error) {
    const providerError = error instanceof ProviderError ? error : new ProviderError('OTHER', 'Sync failed.');
    const relink = providerError.code === 'RELINK_REQUIRED';
    ctx.db
      .update(t.institutions)
      .set({
        status: relink ? 'relink_required' : 'error',
        statusMessage: relink ? `${institution.name} needs you to sign in again.` : `Sync failed: ${providerError.message}`,
      })
      .where(eq(t.institutions.id, institutionId))
      .run();
    log.warn(`Sync failed for institution ${institution.name}: ${providerError.code}`);
    return { id: institutionId, name: institution.name, ok: false, added: 0, modified: 0, removed: 0, message: providerError.message };
  }

  const counts = applyPulledData(ctx, institutionId, institution.name, pulled);
  reclassify(ctx.db, ctx.today());
  return { id: institutionId, name: institution.name, ok: true, ...counts, message: null };
}

/** Everything in one transaction, cursor last. Exported for tests. */
export function applyPulledData(ctx: SyncContext, institutionId: string, institutionName: string, pulled: PulledData): { added: number; modified: number; removed: number } {
  const today = ctx.today();
  const now = ctx.nowIso();
  let added = 0;
  let modified = 0;
  let removed = 0;
  const newAccountIds: string[] = [];
  ctx.db.transaction((tx) => {
    // Accounts + balances
    const accountIdByProvider = new Map<string, string>();
    for (const account of pulled.accounts) {
      const existing = tx.select().from(t.accounts).where(eq(t.accounts.providerAccountId, account.providerAccountId)).get();
      let accountId = existing?.id;
      if (!existing) {
        accountId = newId();
        const role = defaultRole(account);
        tx.insert(t.accounts)
          .values({
            id: accountId,
            institutionId,
            institutionName,
            providerAccountId: account.providerAccountId,
            name: account.name,
            officialName: account.officialName,
            mask: account.mask,
            type: account.type,
            subtype: account.subtype,
            role,
            side: sideForRole(role),
            isManual: false,
            createdAt: now,
            updatedAt: now,
          })
          .run();
        newAccountIds.push(accountId);
      }
      if (!accountId) continue;
      accountIdByProvider.set(account.providerAccountId, accountId);
      writeBalance(tx, {
        accountId,
        amount: account.current,
        unknownReason: account.current === null ? 'The institution did not report a balance.' : null,
        availableCents: account.available,
        includesPending: true,
        provenance: { source: 'plaid', asOf: today, retrievedAt: now, confidence: 'verified', evidenceNote: null },
      });
    }
    const resolveAccount = (providerAccountId: string): string | null => {
      const cached = accountIdByProvider.get(providerAccountId);
      if (cached) return cached;
      const row = tx.select().from(t.accounts).where(eq(t.accounts.providerAccountId, providerAccountId)).get();
      return row?.id ?? null;
    };

    // Transactions: added (with pending → posted replacement), modified, removed.
    for (const txn of pulled.added) {
      const accountId = resolveAccount(txn.providerAccountId);
      if (!accountId) continue;
      const existing = tx.select().from(t.transactions).where(eq(t.transactions.providerTransactionId, txn.providerTransactionId)).get();
      if (existing) {
        updateFromProvider(tx, existing.id, existing.categorySource, txn, accountId, now);
        modified += 1;
        continue;
      }
      const pendingRow = txn.pendingTransactionId
        ? tx.select().from(t.transactions).where(eq(t.transactions.providerTransactionId, txn.pendingTransactionId)).get()
        : undefined;
      if (pendingRow) {
        updateFromProvider(tx, pendingRow.id, pendingRow.categorySource, txn, accountId, now);
        added += 1;
        continue;
      }
      const category = categoryForProvider(txn.providerCategory, txn.amountCents);
      tx.insert(t.transactions)
        .values({
          id: newId(),
          accountId,
          providerTransactionId: txn.providerTransactionId,
          pending: txn.pending,
          date: txn.date,
          authorizedDate: txn.authorizedDate,
          amountCents: txn.amountCents,
          merchantName: txn.merchantName,
          description: txn.description,
          categoryId: category,
          categorySource: category === null ? null : 'provider',
          providerCategory: txn.providerCategory,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      added += 1;
    }
    for (const txn of pulled.modified) {
      const accountId = resolveAccount(txn.providerAccountId);
      const existing = tx.select().from(t.transactions).where(eq(t.transactions.providerTransactionId, txn.providerTransactionId)).get();
      if (!existing || !accountId) continue;
      updateFromProvider(tx, existing.id, existing.categorySource, txn, accountId, now);
      modified += 1;
    }
    if (pulled.removed.length > 0) {
      const rows = tx.select().from(t.transactions).where(inArray(t.transactions.providerTransactionId, pulled.removed)).all();
      for (const row of rows) {
        forgetRowRejections(tx, tx.select({ id: t.transactions.id }).from(t.transactions).where(eq(t.transactions.parentId, row.id)).all().map((r) => r.id));
        tx.delete(t.transactions).where(eq(t.transactions.parentId, row.id)).run();
        if (row.transferMatchId) {
          tx.update(t.transactions).set({ transferMatchId: null }).where(eq(t.transactions.transferMatchId, row.transferMatchId)).run();
          tx.delete(t.transferMatches).where(eq(t.transferMatches.id, row.transferMatchId)).run();
        }
        tx.delete(t.transactions).where(eq(t.transactions.id, row.id)).run();
        removed += 1;
      }
    }

    // Liabilities → terms (source plaid). Replace previous plaid terms of the same key.
    for (const liability of pulled.liabilities ?? []) {
      const accountId = resolveAccount(liability.providerAccountId);
      if (!accountId) continue;
      const termValues: Array<{ key: (typeof t.TERM_KEYS)[number]; rateBps?: number | null; amountCents?: number | null; dateValue?: CalendarDate | null }> = [
        { key: 'purchase_apr', rateBps: liability.purchaseApr },
        { key: 'interest_rate', rateBps: liability.interestRate },
        { key: 'last_statement_balance', amountCents: liability.lastStatementBalance },
        { key: 'last_statement_date', dateValue: liability.lastStatementDate },
        { key: 'minimum_payment', amountCents: liability.minimumPayment },
        { key: 'next_due_date', dateValue: liability.nextPaymentDueDate },
        { key: 'origination_date', dateValue: liability.originationDate },
        { key: 'maturity_date', dateValue: liability.maturityDate },
      ];
      for (const term of termValues) {
        const value = term.rateBps ?? term.amountCents ?? term.dateValue ?? null;
        if (value === null) continue;
        const previous = tx
          .select()
          .from(t.accountTerms)
          .where(eq(t.accountTerms.accountId, accountId))
          .all()
          .filter((row) => row.key === term.key && row.source === 'plaid');
        for (const row of previous) tx.delete(t.accountTerms).where(eq(t.accountTerms.id, row.id)).run();
        tx.insert(t.accountTerms)
          .values({
            id: newId(),
            accountId,
            key: term.key,
            rateBps: term.rateBps ?? null,
            amountCents: term.amountCents ?? null,
            dateValue: term.dateValue ?? null,
            source: 'plaid',
            asOf: today,
            retrievedAt: now,
            confidence: 'verified',
            label: term.key === 'interest_rate' || term.key === 'purchase_apr' ? 'Reported by Plaid' : null,
          })
          .run();
      }
    }

    // Holdings: replace the snapshot for each account that reported holdings.
    if (pulled.holdings) {
      const byAccount = new Map<string, ProviderHolding[]>();
      for (const holding of pulled.holdings) {
        const accountId = resolveAccount(holding.providerAccountId);
        if (!accountId) continue;
        const list = byAccount.get(accountId) ?? [];
        list.push(holding);
        byAccount.set(accountId, list);
      }
      for (const [accountId, list] of byAccount) {
        tx.delete(t.holdings).where(eq(t.holdings.accountId, accountId)).run();
        for (const h of list) {
          tx.insert(t.holdings)
            .values({
              id: newId(),
              accountId,
              symbol: h.symbol,
              name: h.name,
              securityType: h.securityType,
              quantity: h.quantity,
              priceDollars: h.priceDollars,
              priceAsOf: h.priceAsOf,
              valueCents: h.value,
              costBasisCents: h.costBasis,
              source: 'plaid',
              retrievedAt: now,
            })
            .run();
        }
      }
    }

    tx.update(t.institutions)
      .set({ cursor: pulled.cursor, status: 'ok', statusMessage: null, lastSuccessfulSyncAt: now })
      .where(eq(t.institutions.id, institutionId))
      .run();
  });
  for (const accountId of newAccountIds) applyConfigToLinkedAccount(ctx.db, accountId, { today, nowIso: now });
  return { added, modified, removed };
}

function updateFromProvider(
  tx: Db,
  id: string,
  categorySource: string | null,
  txn: ProviderTransaction,
  accountId: string,
  now: string,
): void {
  const keepCategory = categorySource === 'user' || categorySource === 'rule' || categorySource === 'system';
  const category = categoryForProvider(txn.providerCategory, txn.amountCents);
  tx.update(t.transactions)
    .set({
      accountId,
      providerTransactionId: txn.providerTransactionId,
      pending: txn.pending,
      date: txn.date,
      authorizedDate: txn.authorizedDate,
      amountCents: txn.amountCents,
      merchantName: txn.merchantName,
      description: txn.description,
      providerCategory: txn.providerCategory,
      ...(keepCategory ? {} : { categoryId: category, categorySource: category === null ? null : ('provider' as const) }),
      updatedAt: now,
    })
    .where(eq(t.transactions.id, id))
    .run();
}

function defaultRole(account: ProviderAccount): (typeof t.ACCOUNT_ROLES)[number] {
  const subtype = account.subtype ?? '';
  switch (account.type) {
    case 'depository':
      return subtype === 'savings' || subtype === 'money market' || subtype === 'cd' ? 'savings' : subtype === 'checking' ? 'checking' : 'cash_other';
    case 'credit':
      return subtype === 'credit card' ? 'credit_card' : 'line_of_credit';
    case 'loan':
      return 'installment_loan';
    case 'investment':
      if (subtype.includes('ira') || subtype.includes('401') || subtype.includes('403') || subtype.includes('retirement') || subtype === 'roth') return 'retirement';
      if (subtype.includes('crypto')) return 'crypto';
      if (subtype === '529') return 'education';
      return 'brokerage';
    case 'other':
      return 'asset';
  }
}

export async function refreshBalances(ctx: SyncContext, institutionId: string): Promise<{ ok: boolean; message: string | null }> {
  const institution = ctx.db.select().from(t.institutions).where(eq(t.institutions.id, institutionId)).get();
  if (!institution?.accessTokenEncrypted || !institution.providerItemId) return { ok: false, message: 'Institution is not linked.' };
  try {
    const accounts = await ctx.provider.refreshBalances({ itemId: institution.providerItemId, accessToken: decryptSecret(institution.accessTokenEncrypted, ctx.encryptionKey) });
    const today = ctx.today();
    const now = ctx.nowIso();
    ctx.db.transaction((tx) => {
      for (const account of accounts) {
        const row = tx.select().from(t.accounts).where(eq(t.accounts.providerAccountId, account.providerAccountId)).get();
        if (!row) continue;
        writeBalance(tx, {
          accountId: row.id,
          amount: account.current,
          unknownReason: account.current === null ? 'The institution did not report a balance.' : null,
          availableCents: account.available,
          provenance: { source: 'plaid', asOf: today, retrievedAt: now, confidence: 'verified', evidenceNote: null },
        });
      }
    });
    return { ok: true, message: null };
  } catch (error) {
    const providerError = error instanceof ProviderError ? error : new ProviderError('OTHER', 'Balance refresh failed.');
    if (providerError.code === 'RELINK_REQUIRED') {
      ctx.db.update(t.institutions).set({ status: 'relink_required', statusMessage: `${institution.name} needs you to sign in again.` }).where(eq(t.institutions.id, institutionId)).run();
    }
    return { ok: false, message: providerError.message };
  }
}
