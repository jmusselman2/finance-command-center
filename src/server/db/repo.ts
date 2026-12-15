/**
 * Data access: rows → domain records with branded types. Kept boring on purpose.
 */
import { and, asc, eq, gte, inArray, lte, or, type SQL } from 'drizzle-orm';
import { type CalendarDate } from '@shared/dates/calendar';
import type {
  DomainAccount,
  DomainBalance,
  DomainCategory,
  DomainHolding,
  DomainPromo,
  DomainTerm,
  DomainTransaction,
} from '@shared/domain/types';
import { transferPairKey } from '@shared/domain/transfers';
import { cents, type Cents } from '@shared/money/cents';
import { basisPoints } from '@shared/money/rates';
import { DEFAULT_SETTINGS, zAppSettings, type AppSettings } from '@shared/schemas/api';
import { zHouseholdConfig, type HouseholdConfig } from '@shared/schemas/household';
import type { Provenance } from '@shared/schemas/primitives';
import type { Db } from './client';
import * as t from './schema';

export type AccountRow = typeof t.accounts.$inferSelect;
export type TransactionRowDb = typeof t.transactions.$inferSelect;

const toCents = (value: number | null): Cents | null => (value === null ? null : cents(value));

export function toDomainAccount(row: AccountRow): DomainAccount {
  return {
    id: row.id,
    institutionName: row.institutionName,
    name: row.name,
    mask: row.mask,
    type: row.type,
    role: row.role,
    side: row.side,
    isManual: row.isManual,
    includeInSafeToSpend: row.includeInSafeToSpend,
    includeInEmergencyReserve: row.includeInEmergencyReserve,
    supersededByAccountId: row.supersededByAccountId,
    retiredAt: row.retiredAt,
    linkPrompt: row.linkPrompt,
  };
}

export function listAccountRows(db: Db): AccountRow[] {
  return db.select().from(t.accounts).orderBy(asc(t.accounts.sortOrder), asc(t.accounts.institutionName), asc(t.accounts.name)).all();
}

export function listAccounts(db: Db): DomainAccount[] {
  return listAccountRows(db).map(toDomainAccount);
}

export function listInstitutions(db: Db): Array<typeof t.institutions.$inferSelect> {
  return db.select().from(t.institutions).orderBy(asc(t.institutions.name)).all();
}

export function listBalances(db: Db): Map<string, DomainBalance> {
  const rows = db.select().from(t.accountBalances).all();
  return new Map(
    rows.map((r) => [
      r.accountId,
      {
        accountId: r.accountId,
        amount: toCents(r.amountCents),
        unknownReason: r.unknownReason,
        provenance: {
          source: r.source,
          asOf: r.asOf,
          retrievedAt: r.retrievedAt,
          confidence: r.confidence,
          evidenceNote: r.evidenceNote,
        } satisfies Provenance,
      },
    ]),
  );
}

export function listCategories(db: Db): Array<typeof t.categories.$inferSelect> {
  return db.select().from(t.categories).orderBy(asc(t.categories.sortOrder), asc(t.categories.name)).all();
}

export function categoryMap(db: Db): Map<string, DomainCategory> {
  return new Map(
    listCategories(db).map((c) => [
      c.id,
      {
        id: c.id,
        name: c.name,
        groupName: c.groupName,
        treatment: c.treatment,
        colorIndex: c.colorIndex,
        icon: c.icon,
        isEssential: c.isEssential,
        isGiving: c.isGiving,
      },
    ]),
  );
}

export function toDomainTransaction(r: TransactionRowDb): DomainTransaction {
  return {
    id: r.id,
    accountId: r.accountId,
    providerTransactionId: r.providerTransactionId,
    pending: r.pending,
    date: r.date,
    amount: cents(r.amountCents),
    merchantName: r.merchantName,
    description: r.description,
    categoryId: r.categoryId,
    parentId: r.parentId,
    isSplitParent: r.isSplitParent,
    transferMatchId: r.transferMatchId,
    irregular: r.irregular,
    reviewedAt: r.reviewedAt,
  };
}

export function listTransactionRows(db: Db, range: { from?: CalendarDate; to?: CalendarDate } = {}): TransactionRowDb[] {
  const conditions: SQL[] = [];
  if (range.from) conditions.push(gte(t.transactions.date, range.from));
  if (range.to) conditions.push(lte(t.transactions.date, range.to));
  return db
    .select()
    .from(t.transactions)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(t.transactions.date), asc(t.transactions.id))
    .all();
}

export function listTransactions(db: Db, range: { from?: CalendarDate; to?: CalendarDate } = {}): DomainTransaction[] {
  return listTransactionRows(db, range).map(toDomainTransaction);
}

export function listTerms(db: Db, accountId?: string): DomainTerm[] {
  const rows = accountId
    ? db.select().from(t.accountTerms).where(eq(t.accountTerms.accountId, accountId)).all()
    : db.select().from(t.accountTerms).all();
  return rows.map((r) => ({
    id: r.id,
    accountId: r.accountId,
    key: r.key,
    rateBps: r.rateBps === null ? null : basisPoints(r.rateBps),
    amount: toCents(r.amountCents),
    dateValue: r.dateValue,
    intValue: r.intValue,
    textValue: r.textValue,
    label: r.label,
    status: r.status,
    provenance: { source: r.source, asOf: r.asOf, retrievedAt: r.retrievedAt, confidence: r.confidence, evidenceNote: r.evidenceNote },
  }));
}

export function listPromos(db: Db): DomainPromo[] {
  return db
    .select()
    .from(t.promos)
    .all()
    .map((r) => ({
      id: r.id,
      accountId: r.accountId,
      kind: r.kind,
      rateBps: basisPoints(r.rateBps),
      startedOn: r.startedOn,
      expiresOn: r.expiresOn,
      originalAmount: cents(r.originalAmountCents),
      fee: cents(r.feeCents),
      remaining: toCents(r.remainingCents),
      remainingAsOf: r.remainingAsOf,
      remainingConfidence: r.remainingConfidence,
      postPromoAprBps: r.postPromoAprBps === null ? null : basisPoints(r.postPromoAprBps),
      plannedMonthlyPayment: toCents(r.plannedMonthlyPaymentCents),
    }));
}

export function listHoldings(db: Db): DomainHolding[] {
  return db
    .select()
    .from(t.holdings)
    .all()
    .map((r) => ({
      id: r.id,
      accountId: r.accountId,
      symbol: r.symbol,
      name: r.name,
      securityType: r.securityType,
      quantity: r.quantity,
      priceDollars: r.priceDollars,
      priceAsOf: r.priceAsOf,
      value: cents(r.valueCents),
      costBasis: toCents(r.costBasisCents),
      source: r.source,
    }));
}

export function listSnapshots(db: Db): Array<{ accountId: string; date: CalendarDate; amount: Cents | null; source: typeof t.SOURCES[number] }> {
  return db
    .select()
    .from(t.balanceSnapshots)
    .orderBy(asc(t.balanceSnapshots.date))
    .all()
    .map((r) => ({ accountId: r.accountId, date: r.date, amount: toCents(r.amountCents), source: r.source }));
}

/**
 * Names a transaction so that the same one gets the same name after an undo and re-import (same
 * file, same dedupe hash) or a re-sync (same provider id). Rows with neither fall back to their id.
 */
export function transactionIdentity(row: { id: string; accountId: string; providerTransactionId: string | null; dedupeHash: string | null }): string {
  if (row.providerTransactionId) return `provider:${row.providerTransactionId}`;
  if (row.dedupeHash) return `file:${row.accountId}:${row.dedupeHash}`;
  return `row:${row.id}`;
}

/**
 * Forgets "not a transfer" choices about rows being deleted for good. Only `row:` names go: a bank or
 * file name still applies when the same transaction comes back (an undone import imported again).
 */
export function forgetRowRejections(db: Db, ids: readonly string[]): void {
  forgetRejections(db, ids.map((id) => `row:${id}`));
}

/** Forgets every "not a transfer" choice that names one of these transactionIdentity keys. */
export function forgetRejections(db: Db, keys: readonly string[]): void {
  // In batches: SQLite caps how many values one statement can bind.
  for (let start = 0; start < keys.length; start += 400) {
    const batch = keys.slice(start, start + 400);
    db.delete(t.rejectedTransferPairs)
      .where(or(inArray(t.rejectedTransferPairs.firstKey, batch), inArray(t.rejectedTransferPairs.secondKey, batch)))
      .run();
  }
}

/** Pairs the user unmatched, as transferPairKey keys of the rows they name now. */
export function listRejectedTransferPairKeys(db: Db): Set<string> {
  const rejected = db.select().from(t.rejectedTransferPairs).all();
  if (rejected.length === 0) return new Set();
  const idsOf = new Map<string, string[]>();
  for (const row of db.select({ id: t.transactions.id, accountId: t.transactions.accountId, providerTransactionId: t.transactions.providerTransactionId, dedupeHash: t.transactions.dedupeHash }).from(t.transactions).all()) {
    const key = transactionIdentity(row);
    idsOf.set(key, [...(idsOf.get(key) ?? []), row.id]);
  }
  const keys = new Set<string>();
  for (const pair of rejected) for (const a of idsOf.get(pair.firstKey) ?? []) for (const b of idsOf.get(pair.secondKey) ?? []) keys.add(transferPairKey(a, b));
  return keys;
}

/* ───────────── settings ───────────── */

export function getSetting<T>(db: Db, key: string): T | null {
  const row = db.select().from(t.settings).where(eq(t.settings.key, key)).get();
  return row ? (JSON.parse(row.valueJson) as T) : null;
}

export function setSetting(db: Db, key: string, value: unknown): void {
  const valueJson = JSON.stringify(value);
  db.insert(t.settings)
    .values({ key, valueJson, updatedAt: new Date().toISOString() })
    .onConflictDoUpdate({ target: t.settings.key, set: { valueJson, updatedAt: new Date().toISOString() } })
    .run();
}

export function getAppSettings(db: Db): AppSettings {
  const stored = getSetting<unknown>(db, 'app');
  const parsed = zAppSettings.safeParse(stored);
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

export function getHousehold(db: Db): HouseholdConfig | null {
  const stored = getSetting<unknown>(db, 'household');
  if (stored === null) return null;
  const parsed = zHouseholdConfig.safeParse(stored);
  return parsed.success ? parsed.data : null;
}

export function isDemoMode(db: Db): boolean {
  return getSetting<boolean>(db, 'demoData') === true;
}

/** Upsert one balance and record a snapshot for its as-of date. */
export function writeBalance(
  db: Db,
  args: {
    accountId: string;
    amount: Cents | null;
    unknownReason: string | null;
    provenance: Provenance;
    availableCents?: number | null;
    includesPending?: boolean;
  },
): void {
  const values = {
    accountId: args.accountId,
    amountCents: args.amount,
    unknownReason: args.amount === null ? (args.unknownReason ?? 'Unknown') : null,
    availableCents: args.availableCents ?? null,
    includesPending: args.includesPending ?? true,
    source: args.provenance.source,
    asOf: args.provenance.asOf,
    retrievedAt: args.provenance.retrievedAt,
    confidence: args.provenance.confidence,
    evidenceNote: args.provenance.evidenceNote,
  };
  db.insert(t.accountBalances).values(values).onConflictDoUpdate({ target: t.accountBalances.accountId, set: values }).run();
  const snapshot = {
    accountId: args.accountId,
    date: args.provenance.asOf,
    amountCents: args.amount,
    source: args.provenance.source,
    confidence: args.provenance.confidence,
    retrievedAt: args.provenance.retrievedAt,
  };
  db.insert(t.balanceSnapshots)
    .values(snapshot)
    .onConflictDoUpdate({ target: [t.balanceSnapshots.accountId, t.balanceSnapshots.date], set: snapshot })
    .run();
}
