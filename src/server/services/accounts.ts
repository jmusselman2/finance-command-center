import { and, eq } from 'drizzle-orm';
import type { DomainAccount } from '@shared/domain/types';
import { parseMoney } from '@shared/money/cents';
import type { AccountDetail, AccountsResponse, AccountSummary, BalanceUpdateInput, InstitutionSummary, ManualAccountValues, TermInput } from '@shared/schemas/api';
import type { Db } from '../db/client';
import { listInstitutions, listSnapshots, writeBalance } from '../db/repo';
import * as t from '../db/schema';
import { newId } from '../lib/ids';
import { sideForRole } from './household';
import { accountLabel, type Ledger } from './ledger';
import { conflictsFor, parseTermValue, toTermDto } from './terms';

export function toAccountSummary(ledger: Ledger, account: DomainAccount): AccountSummary {
  const row = ledger.accountRows.find((r) => r.id === account.id);
  const superseding = account.supersededByAccountId ? ledger.accountsById.get(account.supersededByAccountId) : undefined;
  return {
    id: account.id,
    institutionId: row?.institutionId ?? null,
    institutionName: account.institutionName,
    name: account.name,
    mask: account.mask,
    type: account.type,
    role: account.role,
    side: account.side,
    isManual: account.isManual,
    linkPrompt: account.linkPrompt && account.supersededByAccountId === null,
    includeInSafeToSpend: account.includeInSafeToSpend,
    includeInEmergencyReserve: account.includeInEmergencyReserve,
    supersededBy: superseding ? { id: superseding.id, label: accountLabel(superseding) } : null,
    retiredAt: account.retiredAt,
    notes: row?.notes ?? null,
    balance: ledger.figures.get(account.id) ?? { status: 'unknown', cents: null, explanation: 'No balance recorded.', provenance: null, staleDays: null },
  };
}

export function accountsResponse(db: Db, ledger: Ledger): AccountsResponse {
  const institutions = listInstitutions(db);
  const active = ledger.accounts.filter((a) => a.retiredAt === null);
  const result: InstitutionSummary[] = institutions.map((inst) => ({
    id: inst.id,
    name: inst.name,
    provider: inst.provider,
    status: inst.status,
    statusMessage: inst.statusMessage,
    lastSuccessfulSyncAt: inst.lastSuccessfulSyncAt,
    accounts: active.filter((a) => ledger.accountRows.find((r) => r.id === a.id)?.institutionId === inst.id).map((a) => toAccountSummary(ledger, a)),
  }));
  const manual = active.filter((a) => !ledger.accountRows.find((r) => r.id === a.id)?.institutionId);
  const manualByInstitution = new Map<string, DomainAccount[]>();
  for (const account of manual) manualByInstitution.set(account.institutionName, [...(manualByInstitution.get(account.institutionName) ?? []), account]);
  for (const [name, accounts] of manualByInstitution) {
    result.push({ id: null, name, provider: 'manual', status: 'ok', statusMessage: null, lastSuccessfulSyncAt: null, accounts: accounts.map((a) => toAccountSummary(ledger, a)) });
  }
  const mergeSuggestions = ledger.accounts
    .filter((a) => a.supersededByAccountId !== null && a.retiredAt === null)
    .flatMap((a) => {
      const linked = ledger.accountsById.get(a.supersededByAccountId ?? '');
      return linked ? [{ manualAccountId: a.id, manualLabel: accountLabel(a), linkedAccountId: linked.id, linkedLabel: accountLabel(linked) }] : [];
    });
  return {
    institutions: result.filter((i) => i.accounts.length > 0 || i.provider === 'plaid'),
    mergeSuggestions,
    retired: ledger.accounts.filter((a) => a.retiredAt !== null).map((a) => toAccountSummary(ledger, a)),
  };
}

export function accountDetail(db: Db, ledger: Ledger, accountId: string): AccountDetail | null {
  const account = ledger.accountsById.get(accountId);
  if (!account) return null;
  return {
    account: toAccountSummary(ledger, account),
    terms: ledger.terms.filter((term) => term.accountId === accountId).map((term) => toTermDto(term, ledger)),
    conflicts: conflictsFor(ledger, accountId),
    balanceHistory: listSnapshots(db)
      .filter((s) => s.accountId === accountId)
      .slice(-60)
      .map((s) => ({ date: s.date, cents: s.amount, source: s.source })),
  };
}

export function createManualAccount(db: Db, parsed: ManualAccountValues, nowIso: string): string {
  const id = newId();
  db.insert(t.accounts)
    .values({
      id,
      institutionName: parsed.institutionName,
      name: parsed.name,
      mask: parsed.mask,
      type: parsed.type,
      role: parsed.role,
      side: sideForRole(parsed.role),
      isManual: true,
      linkPrompt: true,
      includeInSafeToSpend: parsed.includeInSafeToSpend,
      includeInEmergencyReserve: parsed.role !== 'crypto' && parsed.includeInEmergencyReserve,
      notes: parsed.notes,
      sortOrder: 1000,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .run();
  return id;
}

export function updateAccount(db: Db, accountId: string, parsed: ManualAccountValues, nowIso: string): void {
  const row = db.select().from(t.accounts).where(eq(t.accounts.id, accountId)).get();
  if (!row) throw new Error('Account not found');
  db.update(t.accounts)
    .set({
      // Linked accounts keep provider identity; only presentation and roles are editable.
      ...(row.isManual ? { institutionName: parsed.institutionName, name: parsed.name, mask: parsed.mask, type: parsed.type } : {}),
      role: parsed.role,
      side: sideForRole(parsed.role),
      includeInSafeToSpend: parsed.includeInSafeToSpend,
      includeInEmergencyReserve: parsed.role !== 'crypto' && parsed.includeInEmergencyReserve,
      notes: parsed.notes,
      updatedAt: nowIso,
    })
    .where(eq(t.accounts.id, accountId))
    .run();
}

export function updateManualBalance(db: Db, accountId: string, input: BalanceUpdateInput, nowIso: string): void {
  const row = db.select().from(t.accounts).where(eq(t.accounts.id, accountId)).get();
  if (!row) throw new Error('Account not found');
  if (!row.isManual) throw new Error('Linked balances come from the provider. Use Refresh instead.');
  writeBalance(db, {
    accountId,
    amount: input.known ? parseMoney(input.amount) : null,
    unknownReason: input.known ? null : input.unknownReason.trim(),
    provenance: {
      source: 'manual',
      asOf: input.asOf,
      retrievedAt: nowIso,
      confidence: input.confidence,
      evidenceNote: input.evidenceNote.trim() === '' ? null : input.evidenceNote.trim(),
    },
  });
}

export function retireAccount(db: Db, accountId: string, nowIso: string): void {
  db.update(t.accounts).set({ retiredAt: nowIso, updatedAt: nowIso }).where(eq(t.accounts.id, accountId)).run();
}

export function restoreAccount(db: Db, accountId: string, nowIso: string): void {
  db.update(t.accounts).set({ retiredAt: null, updatedAt: nowIso }).where(eq(t.accounts.id, accountId)).run();
}

/** "Not the same account": undo an automatic supersede. */
export function unsupersede(db: Db, accountId: string, nowIso: string): void {
  db.update(t.accounts).set({ supersededByAccountId: null, updatedAt: nowIso }).where(eq(t.accounts.id, accountId)).run();
}

/** Delete a manual account that has no transactions (e.g. the 401(k) loan placeholder). */
export function deleteManualAccount(db: Db, accountId: string): { ok: boolean; reason?: string } {
  const row = db.select().from(t.accounts).where(eq(t.accounts.id, accountId)).get();
  if (!row) return { ok: false, reason: 'Account not found.' };
  if (!row.isManual) return { ok: false, reason: 'Linked accounts cannot be deleted here. Retire them instead.' };
  const hasTransactions = db.select({ id: t.transactions.id }).from(t.transactions).where(eq(t.transactions.accountId, accountId)).limit(1).all().length > 0;
  if (hasTransactions) return { ok: false, reason: 'This account has transactions. Retire it instead.' };
  db.transaction((tx) => {
    tx.delete(t.accountTerms).where(eq(t.accountTerms.accountId, accountId)).run();
    tx.delete(t.promos).where(eq(t.promos.accountId, accountId)).run();
    tx.delete(t.holdings).where(eq(t.holdings.accountId, accountId)).run();
    tx.delete(t.balanceSnapshots).where(eq(t.balanceSnapshots.accountId, accountId)).run();
    tx.delete(t.accountBalances).where(eq(t.accountBalances.accountId, accountId)).run();
    tx.update(t.accounts).set({ supersededByAccountId: null }).where(eq(t.accounts.supersededByAccountId, accountId)).run();
    tx.delete(t.accounts).where(eq(t.accounts.id, accountId)).run();
  });
  return { ok: true };
}

export function addTerm(db: Db, accountId: string, input: TermInput, nowIso: string): void {
  const values = parseTermValue(input.key, input.value);
  db.insert(t.accountTerms)
    .values({
      id: newId(),
      accountId,
      key: input.key as (typeof t.TERM_KEYS)[number],
      rateBps: values.rateBps ?? null,
      amountCents: values.amountCents ?? null,
      dateValue: values.dateValue ?? null,
      intValue: values.intValue ?? null,
      textValue: values.textValue ?? null,
      label: input.label.trim() === '' ? null : input.label.trim(),
      source: 'manual',
      asOf: input.asOf,
      retrievedAt: nowIso,
      confidence: input.confidence,
      evidenceNote: input.evidenceNote.trim() === '' ? null : input.evidenceNote.trim(),
    })
    .run();
}

export function deleteTerm(db: Db, termId: string): void {
  db.delete(t.accountTerms).where(eq(t.accountTerms.id, termId)).run();
}

/** Resolve a conflict: keep this term, supersede the other active terms of the same key. */
export function preferTerm(db: Db, termId: string): void {
  const term = db.select().from(t.accountTerms).where(eq(t.accountTerms.id, termId)).get();
  if (!term) throw new Error('Term not found');
  db.transaction((tx) => {
    tx.update(t.accountTerms)
      .set({ status: 'superseded' })
      .where(and(eq(t.accountTerms.accountId, term.accountId), eq(t.accountTerms.key, term.key)))
      .run();
    tx.update(t.accountTerms).set({ status: 'active', confidence: 'user_confirmed' }).where(eq(t.accountTerms.id, termId)).run();
  });
}

/** Reopen a resolved conflict. */
export function reactivateTerm(db: Db, termId: string): void {
  db.update(t.accountTerms).set({ status: 'active' }).where(eq(t.accountTerms.id, termId)).run();
}
