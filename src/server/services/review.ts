import { and, eq } from 'drizzle-orm';
import { addDays, monthKey, type CalendarDate } from '@shared/dates/calendar';
import { balanceAsOf, isCounted } from '@shared/domain/networth';
import { knownFigure, unknownFigure } from '@shared/domain/provenance';
import { buildReviewMarkdown, reviewWindow, type ReviewNames } from '@shared/domain/review';
import { absCents, addCents, averageCents, cents, formatMoney, negCents, ratioBasisPoints, subCents, sumCents } from '@shared/money/cents';
import { formatPercentFromBasisPoints } from '@shared/money/rates';
import type { WeeklyReview } from '@shared/schemas/api';
import type { Figure } from '@shared/schemas/primitives';
import type { Db } from '../db/client';
import { listInstitutions, listSnapshots } from '../db/repo';
import * as t from '../db/schema';
import { newId } from '../lib/ids';
import { budgetsResponse } from './budgets';
import { debtTotal, promoTrackers } from './debt';
import { accountLabel, type Ledger } from './ledger';
import { attentionItems, overview, safeToSpend } from './overview';
import { conflictsFor } from './terms';

const PROMO_STATUS: Record<string, string> = {
  paid_off: 'Paid off',
  on_track: 'On track',
  at_risk: 'At risk',
  will_miss: 'Will miss',
  expired: 'Expired',
  insufficient_history: 'Not enough payment history',
  unknown: 'Unknown (needs the statement due day)',
};

function weekTotals(ledger: Ledger, start: CalendarDate, end: CalendarDate) {
  let moneyIn = cents(0);
  let irregular = cents(0);
  let out = cents(0);
  let transfersOut = cents(0);
  let loanPayments = cents(0);
  for (const row of ledger.classified) {
    if (row.txn.date < start || row.txn.date > end) continue;
    if (row.treatment === 'income') {
      moneyIn = addCents(moneyIn, row.income);
      if (row.txn.irregular) irregular = addCents(irregular, row.income);
    }
    if (row.treatment === 'expense' || row.treatment === 'uncategorized') out = addCents(out, row.spending);
    if (row.treatment === 'transfer' && row.txn.amount < 0 && ledger.accountsById.get(row.txn.accountId)?.side === 'asset') {
      if (row.categoryId === 'loan-payment') loanPayments = addCents(loanPayments, negCents(row.txn.amount));
      else transfersOut = addCents(transfersOut, negCents(row.txn.amount));
    }
  }
  return { moneyIn, irregular, out, transfersOut, loanPayments };
}

export function weeklyReview(db: Db, ledger: Ledger): WeeklyReview {
  const { start, end } = reviewWindow(ledger.today, ledger.settings.review.weekStartDay);
  const totals = weekTotals(ledger, start, end);
  const previousWeeks = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => weekTotals(ledger, addDays(start, -7 * i), addDays(end, -7 * i)));
  const hasHistory = ledger.transactions.some((tx) => tx.date < addDays(start, -56));
  // Average (not median): biweekly pay makes half the weeks $0, so a median would mislead.
  const typicalIn = hasHistory ? averageCents(previousWeeks.map((w) => subCents(w.moneyIn, w.irregular))) : null;
  const typicalOut = hasHistory ? averageCents(previousWeeks.map((w) => w.out)) : null;

  const topSpends = ledger.classified
    .filter((row) => row.txn.date >= start && row.txn.date <= end && (row.treatment === 'expense' || row.treatment === 'uncategorized') && row.spending > 0)
    .sort((a, b) => (b.spending > a.spending ? 1 : b.spending < a.spending ? -1 : 0))
    .slice(0, 5)
    .map((row) => ({ id: row.txn.id, date: row.txn.date, merchant: row.txn.merchantName, categoryId: row.categoryId, amount: row.spending }));

  const month = monthKey(ledger.today);
  const budgets = budgetsResponse(db, ledger, month);
  const lastReview = db.select().from(t.reviews).all().filter((r) => r.weekEnd < end && r.completedAt !== null).sort((a, b) => (a.weekEnd < b.weekEnd ? 1 : -1))[0] ?? null;
  const thisWeek = db.select().from(t.reviews).where(and(eq(t.reviews.weekStart, start), eq(t.reviews.weekEnd, end))).get();
  const snapshots = listSnapshots(db);
  const baselineDate = lastReview?.weekEnd ?? addDays(start, -1);
  const savedBalances = lastReview ? (JSON.parse(lastReview.balancesJson) as Record<string, number | null>) : null;

  const balanceChanges = ledger.accounts
    .filter((a) => isCounted(a))
    .map((account) => {
      const after = ledger.figures.get(account.id) ?? unknownFigure('No balance.');
      let before: Figure;
      if (savedBalances && account.id in savedBalances) {
        const value = savedBalances[account.id];
        before = value === null || value === undefined ? unknownFigure('Unknown at the last review.') : knownFigure(cents(value), { source: 'derived', asOf: baselineDate, retrievedAt: lastReview?.createdAt ?? '', confidence: 'verified', evidenceNote: 'Saved at last review' });
      } else {
        const point = balanceAsOf(snapshots.filter((s) => s.accountId === account.id), baselineDate);
        before = point === null || point.amount === null ? unknownFigure('No balance recorded at the start of the week.') : knownFigure(point.amount, { source: point.source, asOf: point.date, retrievedAt: point.date, confidence: 'verified', evidenceNote: null });
      }
      const change = after.cents !== null && before.cents !== null ? subCents(after.cents, before.cents) : null;
      return { accountId: account.id, label: accountLabel(account), side: account.side, before, after, change };
    });

  const debt = debtTotal(ledger);
  const debtBefore = sumCents(balanceChanges.filter((b) => b.side === 'liability' && b.before.cents !== null && b.after.cents !== null).map((b) => b.before.cents ?? cents(0)));
  const debtAfter = sumCents(balanceChanges.filter((b) => b.side === 'liability' && b.before.cents !== null && b.after.cents !== null).map((b) => b.after.cents ?? cents(0)));
  const promo = promoTrackers(ledger)[0];

  const dataQuality: WeeklyReview['dataQuality'] = [];
  for (const inst of listInstitutions(db)) {
    if (inst.status === 'relink_required' || inst.status === 'error') dataQuality.push({ label: inst.name, detail: inst.statusMessage ?? 'Not syncing.' });
  }
  for (const account of ledger.accounts.filter(isCounted)) {
    const figure = ledger.figures.get(account.id);
    if (figure?.status === 'stale') dataQuality.push({ label: accountLabel(account), detail: `Balance is stale (${figure.staleDays ?? 0} days old).` });
    // Known unvalued assets (e.g. a car) are unknown by design, not a data-quality problem.
    if (figure?.status === 'unknown' && account.role !== 'asset') dataQuality.push({ label: accountLabel(account), detail: figure.explanation ?? 'Balance unknown.' });
  }
  for (const conflict of conflictsFor(ledger)) dataQuality.push({ label: `${conflict.accountLabel} ${conflict.keyLabel.toLowerCase()}`, detail: `Conflict: ${conflict.terms.map((term) => term.display).join(' vs ')}.` });
  const uncategorized = ledger.classified.filter((row) => row.treatment === 'uncategorized' && row.txn.date >= addDays(ledger.today, -60)).length;
  if (uncategorized > 0) dataQuality.push({ label: 'Uncategorized', detail: `${uncategorized} transaction${uncategorized === 1 ? '' : 's'} in the last 60 days.` });

  const savedActions = thisWeek ? (JSON.parse(thisWeek.actionsJson) as WeeklyReview['actions']) : [];
  const attention = attentionItems(db, ledger, safeToSpend(db, ledger));
  const actions: WeeklyReview['actions'] =
    savedActions.length > 0
      ? savedActions
      : attention.slice(0, 3).map((item) => ({ id: item.id, label: `${item.action.label}: ${item.title}`, href: item.action.href, done: false }));
  while (actions.length < 3) {
    const fallback = [
      { id: 'fallback-categorize', label: 'Skim this week’s transactions for miscategorized items', href: '/transactions', done: false },
      { id: 'fallback-balances', label: 'Update any manual balances that changed', href: '/accounts', done: false },
      { id: 'fallback-goals', label: 'Check goal progress', href: '/goals', done: false },
    ].find((f) => !actions.some((a) => a.id === f.id));
    if (!fallback) break;
    actions.push(fallback);
  }

  const unresolved: string[] = [];
  for (const conflict of conflictsFor(ledger)) unresolved.push(`Which ${conflict.keyLabel.toLowerCase()} is correct for ${conflict.accountLabel}: ${conflict.terms.map((term) => term.display).join(' or ')}?`);
  for (const account of ledger.accounts.filter(isCounted)) {
    const figure = ledger.figures.get(account.id);
    if (figure?.status === 'unknown' && account.role === 'liability_other') unresolved.push(`Does "${account.name}" exist? Confirm its balance or delete the placeholder.`);
    else if (figure?.status === 'unknown' && account.role !== 'asset') unresolved.push(`What is the current balance of ${accountLabel(account)}?`);
  }
  for (const p of promoTrackers(ledger)) {
    if (p.postPromoApr.bps === null) unresolved.push(`What APR applies to ${p.accountLabel} after the promo ends on ${p.expiresOn}?`);
    if (p.dueDayInferred) unresolved.push(`Confirm the statement due day for ${p.accountLabel}.`);
    if (p.remaining.provenance?.confidence === 'inferred') unresolved.push(`What is the exact promo balance on ${p.accountLabel}? (Currently estimated.)`);
  }

  const significantReasons: string[] = [];
  const thresholds = ledger.settings.review;
  if (typicalOut !== null && typicalOut > 0) {
    const ratio = ratioBasisPoints(absCents(subCents(totals.out, typicalOut)), typicalOut) ?? 0;
    if (ratio >= thresholds.detailedSpendingChangeBps) significantReasons.push(`spending differs from a typical week by ${formatPercentFromBasisPoints(ratio)}`);
  }
  const bigBalance = balanceChanges.find((b) => b.change !== null && absCents(b.change) >= thresholds.detailedBalanceChangeCents);
  if (bigBalance?.change) significantReasons.push(`${bigBalance.label} changed by ${formatMoney(absCents(bigBalance.change))}`);
  if (absCents(subCents(debtAfter, debtBefore)) >= thresholds.detailedDebtChangeCents) significantReasons.push('debt changed by more than the debt threshold');
  if (attention.some((a) => a.severity === 'high' && (a.kind === 'relink' || a.kind === 'promo_off_pace'))) significantReasons.push('a high-severity item needs attention');

  const netWorth = overview(db, ledger).netWorth.total;
  return {
    weekStart: start,
    weekEnd: end,
    generatedOn: ledger.today,
    lastReview: lastReview ? { weekEnd: lastReview.weekEnd, completedAt: lastReview.completedAt } : null,
    moneyIn: totals.moneyIn,
    moneyOut: totals.out,
    typicalIn,
    typicalOut,
    irregularIn: totals.irregular,
    transfersOut: totals.transfersOut,
    loanPayments: totals.loanPayments,
    topSpends,
    budget: {
      month,
      spent: budgets.totals.spent,
      budget: budgets.lines.some((l) => l.budget !== null) ? budgets.totals.budget : null,
      overCategories: budgets.lines.filter((l) => l.status === 'over').map((l) => ({ categoryId: l.categoryId, spent: l.spent, available: l.available ?? cents(0) })),
    },
    debt: {
      total: debt.total,
      change: subCents(debtAfter, debtBefore),
      promo: promo ? { label: promo.accountLabel, status: PROMO_STATUS[promo.status] ?? promo.status, requiredPayment: promo.requiredPayment } : null,
    },
    balanceChanges,
    dataQuality,
    actions: actions.slice(0, 3),
    significant: significantReasons.length > 0,
    significantReasons,
    unresolvedQuestions: unresolved,
    netWorth,
  };
}

export function reviewNames(ledger: Ledger): ReviewNames {
  return {
    categories: Object.fromEntries([...ledger.categories.values()].map((c) => [c.id, c.name])),
    accounts: Object.fromEntries(ledger.accounts.map((a) => [a.id, accountLabel(a)])),
  };
}

export function reviewMarkdown(db: Db, ledger: Ledger, variant: 'standard' | 'detailed'): string {
  return buildReviewMarkdown(weeklyReview(db, ledger), reviewNames(ledger), variant);
}

/** Save checkbox state; marking all three done completes the review and snapshots balances. */
export function saveReview(db: Db, ledger: Ledger, actions: WeeklyReview['actions'], nowIso: string): void {
  const review = weeklyReview(db, ledger);
  const balances: Record<string, number | null> = Object.fromEntries(review.balanceChanges.map((b) => [b.accountId, b.after.cents]));
  const completed = actions.length > 0 && actions.every((a) => a.done);
  const existing = db.select().from(t.reviews).where(and(eq(t.reviews.weekStart, review.weekStart), eq(t.reviews.weekEnd, review.weekEnd))).get();
  const values = {
    actionsJson: JSON.stringify(actions),
    balancesJson: JSON.stringify(balances),
    completedAt: completed ? nowIso : null,
  };
  if (existing) db.update(t.reviews).set(values).where(eq(t.reviews.id, existing.id)).run();
  else db.insert(t.reviews).values({ id: newId(), weekStart: review.weekStart, weekEnd: review.weekEnd, createdAt: nowIso, ...values }).run();
}
