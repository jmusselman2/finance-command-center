import { eq, inArray, like } from 'drizzle-orm';
import type { CalendarDate } from '@shared/dates/calendar';
import type { Db } from '../db/client';
import { forgetRejections, getSetting, setSetting, transactionIdentity } from '../db/repo';
import * as t from '../db/schema';
import { DEFAULT_CATEGORIES } from '../seed/categories';
import { seedDemo } from '../seed/demo';
import { applyHousehold, readHouseholdFile, storeHousehold } from './household';
import { reclassify } from './ledger';

export function ensureCategories(db: Db): void {
  const existing = new Set(db.select({ id: t.categories.id }).from(t.categories).all().map((c) => c.id));
  DEFAULT_CATEGORIES.forEach((category, index) => {
    if (existing.has(category.id)) return;
    db.insert(t.categories).values({ ...category, archived: false, sortOrder: index }).run();
  });
}

/**
 * First run: demo mode (the default until Plaid is linked). Later runs: nothing to do.
 */
export function ensureInitialized(db: Db, options: { today: CalendarDate; nowIso: string; rootDir: string; seedDemoOnFirstRun: boolean }): void {
  ensureCategories(db);
  if (getSetting<boolean>(db, 'initialized') === true) return;
  db.transaction((tx) => {
    if (options.seedDemoOnFirstRun) {
      seedDemo(tx, options);
    } else {
      const { config, source } = readHouseholdFile(options.rootDir, 'local');
      storeHousehold(tx, config, source);
      applyHousehold(tx, config, { isDemo: false, today: options.today, nowIso: options.nowIso, createLinkedAccounts: false });
      setSetting(tx, 'demoData', false);
    }
    setSetting(tx, 'initialized', true);
  });
  reclassify(db, options.today);
}

export function hasRealData(db: Db): boolean {
  const plaid = db.select().from(t.institutions).where(eq(t.institutions.provider, 'plaid')).all().length;
  const imported = db.select({ id: t.importBatches.id }).from(t.importBatches).all().length;
  const snapshots = db.select({ id: t.snapshotImports.id }).from(t.snapshotImports).all().length;
  return plaid > 0 || imported > 0 || snapshots > 0;
}

/** Remove every demo row, then set up the real household config (manual accounts, terms, goals). */
export function clearDemoData(db: Db, options: { today: CalendarDate; nowIso: string; rootDir: string }): void {
  db.transaction((tx) => {
    const demoAccountIds = tx.select({ id: t.accounts.id }).from(t.accounts).where(eq(t.accounts.isDemo, true)).all().map((a) => a.id);
    const demoTxnIds = tx.select({ id: t.transactions.id, matchId: t.transactions.transferMatchId, accountId: t.transactions.accountId, providerTransactionId: t.transactions.providerTransactionId, dedupeHash: t.transactions.dedupeHash }).from(t.transactions).where(eq(t.transactions.isDemo, true)).all();
    // What was said about demo transactions goes with them.
    forgetRejections(tx, demoTxnIds.map(transactionIdentity));
    const matchIds = [...new Set(demoTxnIds.flatMap((r) => (r.matchId ? [r.matchId] : [])))];
    tx.delete(t.transactions).where(eq(t.transactions.isDemo, true)).run();
    if (matchIds.length > 0) tx.delete(t.transferMatches).where(inArray(t.transferMatches.id, matchIds)).run();
    tx.delete(t.holdings).where(eq(t.holdings.isDemo, true)).run();
    tx.delete(t.accountTerms).where(eq(t.accountTerms.isDemo, true)).run();
    tx.delete(t.promos).where(eq(t.promos.isDemo, true)).run();
    const demoGoalIds = tx.select({ id: t.goals.id }).from(t.goals).where(eq(t.goals.isDemo, true)).all().map((g) => g.id);
    if (demoGoalIds.length > 0) tx.delete(t.goalContributions).where(inArray(t.goalContributions.goalId, demoGoalIds)).run();
    tx.delete(t.goals).where(eq(t.goals.isDemo, true)).run();
    tx.delete(t.sinkingFunds).where(eq(t.sinkingFunds.isDemo, true)).run();
    tx.delete(t.budgets).where(like(t.budgets.id, 'demo-budget-%')).run();
    tx.delete(t.recurringDecisions).run();
    tx.delete(t.reviews).run();
    tx.delete(t.savedViews).run();
    if (demoAccountIds.length > 0) {
      tx.delete(t.balanceSnapshots).where(inArray(t.balanceSnapshots.accountId, demoAccountIds)).run();
      tx.delete(t.accountBalances).where(inArray(t.accountBalances.accountId, demoAccountIds)).run();
      tx.delete(t.accounts).where(inArray(t.accounts.id, demoAccountIds)).run();
    }
    tx.delete(t.institutions).where(eq(t.institutions.isDemo, true)).run();
    const { config, source } = readHouseholdFile(options.rootDir, 'local');
    storeHousehold(tx, config, source);
    applyHousehold(tx, config, { isDemo: false, today: options.today, nowIso: options.nowIso, createLinkedAccounts: false });
    setSetting(tx, 'demoData', false);
  });
}

/** Load demo data. Refused when real (linked or imported) data exists, so the two never mix. */
export function loadDemoData(db: Db, options: { today: CalendarDate; nowIso: string; rootDir: string }): { ok: boolean; reason?: string } {
  if (hasRealData(db)) return { ok: false, reason: 'Demo data can only be loaded when no accounts are linked or imported.' };
  db.transaction((tx) => {
    // Remove the manual household setup so demo accounts don't sit beside real ones.
    const manualIds = tx.select({ id: t.accounts.id }).from(t.accounts).all().map((a) => a.id);
    tx.delete(t.transactions).run();
    tx.delete(t.transferMatches).run();
    tx.delete(t.rejectedTransferPairs).run();
    tx.delete(t.goalContributions).run();
    tx.delete(t.goals).run();
    tx.delete(t.sinkingFunds).run();
    tx.delete(t.holdings).run();
    tx.delete(t.accountTerms).run();
    tx.delete(t.promos).run();
    tx.delete(t.budgets).run();
    tx.delete(t.recurringDecisions).run();
    tx.delete(t.reviews).run();
    if (manualIds.length > 0) {
      tx.delete(t.balanceSnapshots).where(inArray(t.balanceSnapshots.accountId, manualIds)).run();
      tx.delete(t.accountBalances).where(inArray(t.accountBalances.accountId, manualIds)).run();
      tx.delete(t.accounts).where(inArray(t.accounts.id, manualIds)).run();
    }
    tx.delete(t.institutions).run();
    seedDemo(tx, options);
  });
  reclassify(db, options.today);
  return { ok: true };
}
