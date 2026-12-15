/**
 * Household configuration → database rows.
 *  - Demo mode: every configured account is created (linked ones under a "demo" institution).
 *  - Live mode: only manual (not-yet-linked) accounts are created. Linked accounts arrive from
 *    Plaid and pick up their configured role/terms by matching the last 4 (applyConfigToAccount).
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import type { CalendarDate } from '@shared/dates/calendar';
import type { Commitment } from '@shared/domain/types';
import { cents } from '@shared/money/cents';
import { zHouseholdConfig, type HouseholdConfig } from '@shared/schemas/household';
import type { AccountRole } from '@shared/schemas/primitives';
import type { Db } from '../db/client';
import { getHousehold, setSetting, writeBalance } from '../db/repo';
import * as t from '../db/schema';
import { newId } from '../lib/ids';

export type HouseholdSource = 'local' | 'example';

export function readHouseholdFile(rootDir: string, prefer: 'local' | 'example' = 'local'): { config: HouseholdConfig; source: HouseholdSource } {
  const local = resolve(rootDir, 'config', 'household.local.json');
  const example = resolve(rootDir, 'config', 'household.example.json');
  const useLocal = prefer === 'local' && existsSync(local);
  const path = useLocal ? local : example;
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
  return { config: zHouseholdConfig.parse(raw), source: useLocal ? 'local' : 'example' };
}

export function sideForRole(role: AccountRole): 'asset' | 'liability' {
  return role === 'credit_card' || role === 'line_of_credit' || role === 'installment_loan' || role === 'liability_other'
    ? 'liability'
    : 'asset';
}

interface ApplyOptions {
  isDemo: boolean;
  today: CalendarDate;
  nowIso: string;
  /** Create linked accounts too (demo only). */
  createLinkedAccounts: boolean;
}

/** Creates accounts, terms, promos, goals and sinking funds. Returns config key → account id. */
export function applyHousehold(db: Db, config: HouseholdConfig, options: ApplyOptions): Map<string, string> {
  const keyToId = new Map<string, string>();
  let sort = 0;
  for (const institution of config.institutions) {
    const linkedAccounts = institution.accounts.filter((a) => a.linked);
    let institutionId: string | null = null;
    if (options.createLinkedAccounts && linkedAccounts.length > 0) {
      institutionId = newId();
      db.insert(t.institutions)
        .values({
          id: institutionId,
          name: institution.name,
          provider: options.isDemo ? 'demo' : 'plaid',
          status: 'ok',
          lastSuccessfulSyncAt: options.nowIso,
          lastAttemptAt: options.nowIso,
          isDemo: options.isDemo,
          createdAt: options.nowIso,
        })
        .run();
    }
    for (const account of institution.accounts) {
      sort += 1;
      if (account.linked && !options.createLinkedAccounts) continue;
      const id = newId();
      keyToId.set(account.key, id);
      db.insert(t.accounts)
        .values({
          id,
          institutionId: account.linked ? institutionId : null,
          institutionName: institution.name,
          providerAccountId: account.linked && options.isDemo ? `demo-${account.key}` : null,
          configKey: account.key,
          name: account.name,
          mask: account.mask,
          type: account.type,
          role: account.role,
          side: sideForRole(account.role),
          isManual: !account.linked,
          includeInSafeToSpend: account.includeInSafeToSpend,
          includeInEmergencyReserve: account.includeInEmergencyReserve,
          linkPrompt: !account.linked,
          notes: account.notes,
          sortOrder: sort,
          isDemo: options.isDemo,
          createdAt: options.nowIso,
          updatedAt: options.nowIso,
        })
        .run();
      if (!account.linked) {
        writeBalance(db, {
          accountId: id,
          amount: account.manualBalanceCents === null ? null : cents(account.manualBalanceCents),
          unknownReason: account.unknownReason ?? 'Balance not recorded yet.',
          provenance: {
            source: 'manual',
            asOf: account.manualBalanceAsOf ?? options.today,
            retrievedAt: options.nowIso,
            confidence: 'user_confirmed',
            evidenceNote: account.manualBalanceCents === null ? null : 'From household configuration',
          },
        });
      }
    }
  }

  for (const asset of config.unvaluedAssets) {
    const id = newId();
    keyToId.set(asset.key, id);
    sort += 1;
    db.insert(t.accounts)
      .values({
        id,
        institutionName: 'Other assets',
        configKey: asset.key,
        name: asset.name,
        type: 'other',
        role: 'asset',
        side: 'asset',
        isManual: true,
        notes: asset.notes,
        sortOrder: sort,
        isDemo: options.isDemo,
        createdAt: options.nowIso,
        updatedAt: options.nowIso,
      })
      .run();
    writeBalance(db, {
      accountId: id,
      amount: null,
      unknownReason: 'Known asset with no tracked value. Excluded from net worth.',
      provenance: { source: 'manual', asOf: options.today, retrievedAt: options.nowIso, confidence: 'user_confirmed', evidenceNote: null },
    });
  }

  for (const liability of config.unknownLiabilities) {
    const id = newId();
    keyToId.set(liability.key, id);
    sort += 1;
    db.insert(t.accounts)
      .values({
        id,
        institutionName: liability.institutionName,
        configKey: liability.key,
        name: liability.name,
        type: 'loan',
        role: 'liability_other',
        side: 'liability',
        isManual: true,
        notes: liability.notes,
        sortOrder: sort,
        isDemo: options.isDemo,
        createdAt: options.nowIso,
        updatedAt: options.nowIso,
      })
      .run();
    writeBalance(db, {
      accountId: id,
      amount: null,
      unknownReason: 'Placeholder: confirm this liability exists and enter its balance, or delete it.',
      provenance: { source: 'manual', asOf: options.today, retrievedAt: options.nowIso, confidence: 'inferred', evidenceNote: null },
    });
  }

  for (const debt of config.debts) {
    const accountId = keyToId.get(debt.accountKey);
    if (accountId) applyDebtTerms(db, config, debt.accountKey, accountId, options);
  }

  for (const fund of config.sinkingFunds) {
    db.insert(t.sinkingFunds)
      .values({
        id: `sf-${fund.key}`,
        name: fund.name,
        categoryId: fund.categoryId,
        targetCents: fund.targetCents,
        targetNote: fund.targetNote,
        dueDate: fund.dueDate,
        cadenceMonths: fund.cadenceMonths,
        startDate: fund.startDate,
        linkedAccountId: fund.linkedAccountKey ? (keyToId.get(fund.linkedAccountKey) ?? null) : null,
        isDemo: options.isDemo,
      })
      .run();
  }

  let goalSort = 0;
  for (const goal of config.goals) {
    goalSort += 1;
    db.insert(t.goals)
      .values({
        id: `goal-${goal.key}`,
        name: goal.name,
        kind: goal.kind,
        targetCents: goal.targetCents,
        targetDate: goal.targetDate,
        linkedAccountIdsJson: JSON.stringify(goal.linkedAccountKeys.map((k) => `key:${k}`)),
        linkedSinkingFundId: goal.linkedSinkingFundKey ? `sf-${goal.linkedSinkingFundKey}` : null,
        startDate: options.today,
        notes: goal.notes,
        sortOrder: goalSort,
        isDemo: options.isDemo,
      })
      .run();
  }
  return keyToId;
}

function applyDebtTerms(db: Db, config: HouseholdConfig, accountKey: string, accountId: string, options: ApplyOptions): void {
  const debt = config.debts.find((d) => d.accountKey === accountKey);
  if (!debt) return;
  for (const term of debt.terms) {
    db.insert(t.accountTerms)
      .values({
        id: newId(),
        accountId,
        key: term.key,
        rateBps: term.rateBps ?? null,
        amountCents: term.amountCents ?? null,
        dateValue: term.date ?? null,
        intValue: term.int ?? null,
        textValue: term.text ?? null,
        label: term.label ?? null,
        source: term.source,
        asOf: options.today,
        retrievedAt: options.nowIso,
        confidence: term.confidence,
        evidenceNote: term.evidence ?? null,
        isDemo: options.isDemo,
      })
      .run();
  }
  if (debt.promo) {
    db.insert(t.promos)
      .values({
        id: newId(),
        accountId,
        kind: debt.promo.kind,
        rateBps: debt.promo.rateBps,
        startedOn: debt.promo.startedOn,
        expiresOn: debt.promo.expiresOn,
        originalAmountCents: debt.promo.originalCents,
        feeCents: debt.promo.feeCents,
        postPromoAprBps: debt.promo.postPromoAprBps,
        plannedMonthlyPaymentCents: debt.promo.plannedMonthlyPaymentCents,
        evidenceNote: debt.notes,
        isDemo: options.isDemo,
      })
      .run();
  }
}

/**
 * A newly linked account picks up its configured role and terms if its last 4 matches a
 * configured account. If a manual account with the same last 4 and side exists, it is
 * superseded immediately (never double-counted) and the user is prompted to retire it.
 */
export function applyConfigToLinkedAccount(db: Db, accountId: string, options: { today: CalendarDate; nowIso: string }): void {
  const account = db.select().from(t.accounts).where(eq(t.accounts.id, accountId)).get();
  const config = getHousehold(db);
  if (!account || !account.mask) return;
  const manualTwin = db
    .select()
    .from(t.accounts)
    .all()
    .find((a) => a.isManual && a.id !== account.id && a.mask === account.mask && a.side === account.side && a.retiredAt === null && a.supersededByAccountId === null);
  if (manualTwin) {
    db.update(t.accounts).set({ supersededByAccountId: account.id, updatedAt: options.nowIso }).where(eq(t.accounts.id, manualTwin.id)).run();
    // Terms entered manually stay attached to the linked account.
    db.update(t.accountTerms).set({ accountId: account.id }).where(eq(t.accountTerms.accountId, manualTwin.id)).run();
    db.update(t.promos).set({ accountId: account.id }).where(eq(t.promos.accountId, manualTwin.id)).run();
  }
  if (!config) return;
  const configured = config.institutions.flatMap((i) => i.accounts).find((a) => a.mask === account.mask && sideForRole(a.role) === account.side);
  if (!configured) return;
  db.update(t.accounts)
    .set({
      configKey: configured.key,
      role: configured.role,
      includeInSafeToSpend: configured.includeInSafeToSpend,
      includeInEmergencyReserve: configured.includeInEmergencyReserve,
      notes: account.notes ?? configured.notes,
      updatedAt: options.nowIso,
    })
    .where(eq(t.accounts.id, account.id))
    .run();
  const hasTerms = db.select().from(t.accountTerms).where(eq(t.accountTerms.accountId, account.id)).all().length > 0;
  if (!hasTerms && !manualTwin) {
    applyDebtTerms(db, config, configured.key, account.id, { isDemo: false, today: options.today, nowIso: options.nowIso, createLinkedAccounts: false });
  }
}

/** Fixed commitments from config (plus the giving gifts), with account keys resolved to ids. */
export function commitmentsFromConfig(db: Db, config: HouseholdConfig): Commitment[] {
  const byKey = new Map(
    db
      .select()
      .from(t.accounts)
      .all()
      // After a merge, the linked account carries the key; its manual copy no longer counts.
      .filter((a) => a.configKey !== null && a.supersededByAccountId === null)
      .map((a) => [a.configKey ?? '', a.id]),
  );
  const result: Commitment[] = config.commitments.map((c) => ({
    id: c.key,
    name: c.name,
    payee: c.payee,
    amount: cents(c.amountCents),
    approximate: c.approximate,
    cadence: c.cadence,
    dayOfMonth: c.dayOfMonth,
    months: c.months,
    kind: c.kind,
    categoryId: c.categoryId,
    fromAccountId: c.fromAccountKey ? (byKey.get(c.fromAccountKey) ?? null) : null,
    toAccountId: c.toAccountKey ? (byKey.get(c.toAccountKey) ?? null) : null,
    matchPattern: c.matchPattern,
    essential: c.essential,
    nonNegotiable: c.nonNegotiable,
    sinkingFund: c.sinkingFund,
  }));
  config.giving.giftsCents.forEach((amount, index) => {
    const day = index === config.giving.giftsCents.length - 1 ? config.giving.dayRange[1] : config.giving.dayRange[0];
    result.push({
      id: `giving-${index + 1}`,
      name: `Giving: ${config.giving.recipient}`,
      payee: config.giving.recipient,
      amount: cents(amount),
      approximate: false,
      cadence: 'monthly',
      dayOfMonth: day,
      months: null,
      kind: 'giving',
      categoryId: 'giving',
      fromAccountId: null,
      toAccountId: null,
      matchPattern: config.giving.matchPattern,
      essential: true,
      nonNegotiable: true,
      sinkingFund: false,
    });
  });
  return result;
}

export function storeHousehold(db: Db, config: HouseholdConfig, source: HouseholdSource): void {
  setSetting(db, 'household', config);
  setSetting(db, 'householdSource', source);
}
