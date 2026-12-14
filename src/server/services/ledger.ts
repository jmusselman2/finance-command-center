/**
 * Loads everything most pages need, once per request, and derives the common facts
 * (figures with staleness, paychecks, next payday, commitments).
 */
import { eq, inArray, isNull, or } from 'drizzle-orm';
import { addDays, type CalendarDate } from '@shared/dates/calendar';
import { classifyAll, type ClassifiedTransaction } from '@shared/domain/classification';
import { inferPaydays, recognizePaychecks, type PaycheckAnalysis, type PaycheckConfig, type PaydayInference } from '@shared/domain/paychecks';
import { DEFAULT_STALENESS, figureFrom, unknownFigure, type StalenessThresholds } from '@shared/domain/provenance';
import { proposeTransferMatches } from '@shared/domain/transfers';
import type {
  Commitment,
  DomainAccount,
  DomainBalance,
  DomainCategory,
  DomainHolding,
  DomainPromo,
  DomainTerm,
  DomainTransaction,
} from '@shared/domain/types';
import { addCents, cents, negCents, type Cents } from '@shared/money/cents';
import type { AppSettings } from '@shared/schemas/api';
import type { HouseholdConfig } from '@shared/schemas/household';
import type { Figure } from '@shared/schemas/primitives';
import type { Db } from '../db/client';
import {
  categoryMap,
  getAppSettings,
  getHousehold,
  listAccountRows,
  listBalances,
  listHoldings,
  listPromos,
  listTerms,
  listTransactionRows,
  listTransactions,
  toDomainAccount,
  type AccountRow,
} from '../db/repo';
import * as t from '../db/schema';
import { newId } from '../lib/ids';
import { TRANSFER_CATEGORY_IDS } from '../seed/categories';
import { commitmentsFromConfig } from './household';

export interface Ledger {
  today: CalendarDate;
  settings: AppSettings;
  staleness: StalenessThresholds;
  household: HouseholdConfig | null;
  accountRows: AccountRow[];
  accounts: DomainAccount[];
  accountsById: Map<string, DomainAccount>;
  balances: Map<string, DomainBalance>;
  figures: Map<string, Figure>;
  categories: Map<string, DomainCategory>;
  transactions: DomainTransaction[];
  classified: ClassifiedTransaction[];
  terms: DomainTerm[];
  promos: DomainPromo[];
  holdings: DomainHolding[];
  commitments: Commitment[];
  paycheckConfig: PaycheckConfig | null;
  paychecks: PaycheckAnalysis;
  payday: PaydayInference | null;
}

export function accountLabel(account: Pick<DomainAccount, 'institutionName' | 'name' | 'mask'>): string {
  return account.mask ? `${account.institutionName} ${account.name} ••${account.mask}` : `${account.institutionName} ${account.name}`;
}

export function paycheckConfigFrom(config: HouseholdConfig | null, accountRows: readonly AccountRow[]): PaycheckConfig | null {
  if (!config) return null;
  const byKey = new Map(accountRows.filter((a) => a.configKey).map((a) => [a.configKey ?? '', a.id]));
  const pay = config.income.paycheck;
  const fixedSplits = pay.fixedSplits.flatMap((s) => {
    const accountId = byKey.get(s.accountKey);
    return accountId ? [{ accountId, amount: cents(s.amountCents) }] : [];
  });
  if (fixedSplits.length !== pay.fixedSplits.length) return null;
  return {
    netAmount: cents(pay.netCents),
    fixedSplits,
    remainderAccountId: pay.remainderAccountKey ? (byKey.get(pay.remainderAccountKey) ?? null) : null,
    payrollPattern: pay.payrollPattern,
    cadenceDays: pay.cadenceDays,
  };
}

export function figureForAccount(
  balance: DomainBalance | undefined,
  today: CalendarDate,
  staleness: StalenessThresholds,
): Figure {
  if (!balance) return unknownFigure('No balance has been recorded for this account.');
  return figureFrom({
    amount: balance.amount,
    unknownReason: balance.unknownReason,
    provenance: balance.provenance,
    today,
    kind: 'balance',
    thresholds: staleness,
    explanation: balance.provenance.confidence === 'inferred' ? (balance.provenance.evidenceNote ?? 'Estimated value.') : null,
  });
}

export function loadLedger(db: Db, today: CalendarDate): Ledger {
  const settings = getAppSettings(db);
  const staleness = settings.staleness ?? DEFAULT_STALENESS;
  const household = getHousehold(db);
  const accountRows = listAccountRows(db);
  const accounts = accountRows.map(toDomainAccount);
  const balances = listBalances(db);
  const figures = new Map(accounts.map((a) => [a.id, figureForAccount(balances.get(a.id), today, staleness)]));
  const categories = categoryMap(db);
  const transactions = listTransactions(db);
  const classified = classifyAll(transactions, categories);
  const paycheckConfig = paycheckConfigFrom(household, accountRows);
  const paychecks = paycheckConfig ? recognizePaychecks(transactions, paycheckConfig) : { paychecks: [], irregularIds: [] };
  const payday = paycheckConfig ? inferPaydays(paychecks.paychecks, today, paycheckConfig.cadenceDays) : null;
  return {
    today,
    settings,
    staleness,
    household,
    accountRows,
    accounts,
    accountsById: new Map(accounts.map((a) => [a.id, a])),
    balances,
    figures,
    categories,
    transactions,
    classified,
    terms: listTerms(db),
    promos: listPromos(db),
    holdings: listHoldings(db),
    commitments: household ? commitmentsFromConfig(db, household) : [],
    paycheckConfig,
    paychecks,
    payday,
  };
}

/** Active terms of one key for an account (superseded excluded). */
export function activeTerms(ledger: Ledger, accountId: string, key: string): DomainTerm[] {
  return ledger.terms.filter((term) => term.accountId === accountId && term.key === key && term.status === 'active');
}

export function firstTerm(ledger: Ledger, accountId: string, key: string): DomainTerm | null {
  return activeTerms(ledger, accountId, key)[0] ?? null;
}

/** Margin owed inside a brokerage (positive cents) from negative cash holdings. */
export function marginFor(ledger: Ledger, accountId: string): Cents {
  return ledger.holdings
    .filter((h) => h.accountId === accountId && h.securityType === 'cash' && h.value < 0)
    .reduce((sum, h) => addCents(sum, negCents(h.value)), cents(0));
}

/**
 * Post-sync/import housekeeping, idempotent:
 *  1. merchant rules → uncategorized or provider-categorized rows (never user-set ones)
 *  2. auto-match transfers between own accounts (one-to-one and one-to-many)
 *  3. flag irregular payroll deposits
 */
export function reclassify(db: Db, today: CalendarDate): { rulesApplied: number; matches: number; irregular: number } {
  const rulesApplied = applyMerchantRules(db);
  const transactions = listTransactions(db, { from: addDays(today, -800) });
  const proposals = proposeTransferMatches(transactions, TRANSFER_CATEGORY_IDS);
  const accountsById = new Map(listAccountRows(db).map((a) => [a.id, a]));
  const byId = new Map(transactions.map((tx) => [tx.id, tx]));
  const rowsById = new Map(listTransactionRows(db, { from: addDays(today, -800) }).map((row) => [row.id, row]));
  const now = new Date().toISOString();
  db.transaction((tx) => {
    for (const proposal of proposals) {
      const matchId = newId();
      tx.insert(t.transferMatches).values({ id: matchId, method: 'auto', createdAt: now }).run();
      const legs = proposal.legIds.map((id) => byId.get(id)).filter((leg): leg is DomainTransaction => leg !== undefined);
      const liabilityLeg = legs.find((leg) => accountsById.get(leg.accountId)?.side === 'liability');
      const transferCategory = liabilityLeg
        ? accountsById.get(liabilityLeg.accountId)?.role === 'installment_loan'
          ? 'loan-payment'
          : 'card-payment'
        : 'transfer';
      for (const leg of legs) {
        const update: Partial<typeof t.transactions.$inferInsert> = { transferMatchId: matchId, updatedAt: now };
        const row = rowsById.get(leg.id);
        if (row && row.categorySource !== 'user' && (leg.categoryId === null || !TRANSFER_CATEGORY_IDS.has(leg.categoryId))) {
          update.categoryId = transferCategory;
          update.categorySource = 'system';
        }
        tx.update(t.transactions).set(update).where(eq(t.transactions.id, leg.id)).run();
      }
    }
  });

  const household = getHousehold(db);
  const config = paycheckConfigFrom(household, listAccountRows(db));
  let irregular = 0;
  if (config) {
    const analysis = recognizePaychecks(listTransactions(db), config);
    if (analysis.irregularIds.length > 0) {
      db.update(t.transactions).set({ irregular: true }).where(inArray(t.transactions.id, analysis.irregularIds)).run();
      irregular = analysis.irregularIds.length;
    }
  }
  return { rulesApplied, matches: proposals.length, irregular };
}

export function ruleMatches(rule: { matchType: 'contains' | 'equals'; pattern: string }, merchantName: string, description: string): boolean {
  const pattern = rule.pattern.toLowerCase();
  const merchant = merchantName.toLowerCase();
  if (rule.matchType === 'equals') return merchant === pattern;
  return merchant.includes(pattern) || description.toLowerCase().includes(pattern);
}

export function applyMerchantRules(db: Db, onlyRuleId?: string): number {
  const rules = db.select().from(t.merchantRules).all().filter((r) => !onlyRuleId || r.id === onlyRuleId);
  if (rules.length === 0) return 0;
  const candidates = db
    .select()
    .from(t.transactions)
    .where(or(isNull(t.transactions.categorySource), inArray(t.transactions.categorySource, ['provider', 'import', 'rule'])))
    .all()
    .filter((tx) => !tx.isSplitParent && tx.transferMatchId === null);
  let applied = 0;
  const now = new Date().toISOString();
  for (const tx of candidates) {
    const rule = rules.find((r) => ruleMatches(r, tx.merchantName, tx.description));
    if (!rule || tx.categoryId === rule.categoryId) continue;
    db.update(t.transactions).set({ categoryId: rule.categoryId, categorySource: 'rule', updatedAt: now }).where(eq(t.transactions.id, tx.id)).run();
    applied += 1;
  }
  return applied;
}
