import { eq } from 'drizzle-orm';
import {
  addDays,
  addMonthsToKey,
  daysBetween,
  daysInMonth,
  endOfMonth,
  formatLongDate,
  formatShortDate,
  monthKey,
  monthRange,
  parts,
  startOfMonth,
  type CalendarDate,
} from '@shared/dates/calendar';
import { daysLeftInMonth } from '@shared/domain/budgets';
import { monthlyCashFlow } from '@shared/domain/cashflow';
import { recordedRange, totalChange } from '@shared/domain/balanceChange';
import { computeNetWorth, isCounted } from '@shared/domain/networth';
import { computeSafeToSpend } from '@shared/domain/safeToSpend';
import { isOccurrencePaid, matchesCommitment, occurrencesBetween, paymentWindowStart, type Occurrence } from '@shared/domain/schedule';
import { cents, formatMoney, minCents, negCents, ratioBasisPoints, sumCents, type Cents } from '@shared/money/cents';
import { basisPointsToPercent } from '@shared/money/rates';
import type { AttentionItem, Overview, SafeToSpend, TimelineEvent } from '@shared/schemas/api';
import type { Db } from '../db/client';
import * as t from '../db/schema';
import { listInstitutions, listSnapshots } from '../db/repo';
import { spendingByMonth, totalFor } from './aggregates';
import { budgetsResponse, sinkingFunds } from './budgets';
import { debtTotal, promoTrackers } from './debt';
import { emergencyTarget } from './goals';
import { accountLabel, marginFor, type Ledger } from './ledger';
import { recurringItems } from './recurring';
import { conflictsFor, nextDueDate, amountTerm } from './terms';
import { unusualTransactionIds } from './transactions';

interface Obligation {
  label: string;
  date: CalendarDate;
  amount: Cents;
  approximate: boolean;
  kind: TimelineEvent['kind'];
  /** Null = transactions don't cover the payment window, so there is no telling. */
  paid: boolean | null;
  dueUnknown: boolean;
}

/**
 * Seeing a payment proves it was made. Not seeing one proves nothing unless the account it would
 * come from is covered from the start of the payment window to today.
 */
function paymentStatus(ledger: Ledger, seen: boolean, windowStart: CalendarDate, accountId: string | null): boolean | null {
  if (seen) return true;
  if (windowStart > ledger.today) return false;
  const coverage = accountId !== null && ledger.coverage.windows.has(accountId) ? ledger.coverage.accounts([accountId], windowStart, ledger.today) : ledger.coverage.range(windowStart, ledger.today);
  return coverage.status === 'complete' ? false : null;
}

/** Bills, loan payments, giving and card payments between from (inclusive) and to (exclusive). */
export function obligationsBetween(ledger: Ledger, from: CalendarDate, to: CalendarDate): Obligation[] {
  const result: Obligation[] = [];
  const occurrences: Occurrence[] = occurrencesBetween(ledger.commitments, from, to);
  for (const occurrence of occurrences) {
    const commitment = ledger.commitments.find((c) => c.id === occurrence.commitmentId);
    if (!commitment) continue;
    result.push({
      label: occurrence.name,
      date: occurrence.date,
      amount: occurrence.amount,
      approximate: occurrence.approximate,
      kind: commitment.kind === 'loan_payment' ? 'loan_payment' : commitment.kind === 'giving' ? 'giving' : commitment.kind === 'transfer' ? 'transfer' : 'bill',
      paid: paymentStatus(ledger, isOccurrencePaid(occurrence, commitment, ledger.transactions, ledger.today), paymentWindowStart(occurrence.date), commitment.fromAccountId),
      dueUnknown: false,
    });
  }
  // Monthly commitments without a due day: owed this month until a matching payment appears.
  for (const commitment of ledger.commitments) {
    if (commitment.cadence !== 'monthly' || commitment.dayOfMonth !== null) continue;
    const monthStart = startOfMonth(ledger.today);
    const occurrence: Occurrence = { commitmentId: commitment.id, name: commitment.name, date: endOfMonth(ledger.today), amount: commitment.amount, approximate: commitment.approximate, kind: commitment.kind, essential: commitment.essential, nonNegotiable: commitment.nonNegotiable };
    const seen = ledger.transactions.some((tx) => tx.amount < 0 && tx.date >= monthStart && tx.date <= ledger.today && matchesCommitment(commitment, tx));
    const paid = paymentStatus(ledger, seen, monthStart, commitment.fromAccountId);
    if (from <= ledger.today) result.push({ label: `${commitment.name} (due date not set)`, date: from, amount: occurrence.amount, approximate: commitment.approximate, kind: commitment.kind === 'loan_payment' ? 'loan_payment' : 'bill', paid, dueUnknown: true });
  }
  // Credit card payments due in the window.
  for (const account of ledger.accounts) {
    if (!isCounted(account) || account.role !== 'credit_card') continue;
    const due = nextDueDate(ledger, account.id).date;
    if (!due || due < from || due >= to) continue;
    const promo = ledger.promos.find((p) => p.accountId === account.id);
    const statement = amountTerm(ledger, account.id, 'last_statement_balance');
    const minimum = amountTerm(ledger, account.id, 'minimum_payment');
    const amount = promo?.plannedMonthlyPayment ?? (promo ? minimum : statement ?? minimum);
    if (amount === null || amount <= 0) continue;
    const seen = ledger.transactions.some((tx) => tx.accountId === account.id && tx.amount > 0 && tx.transferMatchId !== null && daysBetween(tx.date, due) <= 20 && tx.date <= ledger.today);
    const paid = paymentStatus(ledger, seen, addDays(due, -20), account.id);
    result.push({ label: `${account.institutionName} ${account.name} payment`, date: due, amount, approximate: false, kind: 'card_payment', paid, dueUnknown: false });
  }
  return result.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.label.localeCompare(b.label)));
}

export function safeToSpend(db: Db, ledger: Ledger): SafeToSpend {
  const nextPayday = ledger.payday?.nextPayday ?? null;
  const poolAccounts = ledger.accounts.filter((a) => isCounted(a) && a.includeInSafeToSpend && a.side === 'asset');
  const pool = poolAccounts.map((a) => ({ label: accountLabel(a), figure: ledger.figures.get(a.id) ?? { status: 'unknown' as const, cents: null, explanation: 'No balance', provenance: null, staleDays: null } }));
  const obligations = nextPayday ? obligationsBetween(ledger, ledger.today, nextPayday).filter((o) => o.paid !== true) : [];
  const funds = sinkingFunds(db, ledger);
  const reserves = funds
    .filter((f) => f.fundedSource === 'accrual' && f.accruedToDate !== null)
    // A fund whose bill is already counted as due before payday is not reserved twice.
    .filter((f) => !(f.dueDate && nextPayday && f.dueDate >= ledger.today && f.dueDate < nextPayday))
    .map((f) => ({ label: f.name, accrued: f.accruedToDate ?? cents(0) }));
  const includeEmergency = ledger.settings.safeToSpend.includeEmergencyReserve;
  const poolCoverage = ledger.coverage.accounts(poolAccounts.map((a) => a.id), ledger.today, ledger.today);
  const held = ledger.accounts
    .filter((a) => isCounted(a) && a.includeInEmergencyReserve && !a.includeInSafeToSpend && a.role !== 'crypto')
    .map((a) => ({ label: `${a.name}`, figure: ledger.figures.get(a.id) ?? { status: 'unknown' as const, cents: null, explanation: 'No balance', provenance: null, staleDays: null } }));
  const result = computeSafeToSpend({
    today: ledger.today,
    nextPayday,
    pool,
    transactionsGap: poolCoverage.status === 'complete' ? null : (poolCoverage.note ?? 'Recent transactions are missing.'),
    obligations: obligations.map((o) => ({ label: o.label, date: o.date, amount: o.amount, approximate: o.approximate, paid: o.paid === null ? null : false })),
    sinkingReserves: reserves,
    emergency: includeEmergency ? { target: emergencyTarget(ledger).target, heldElsewhere: held } : null,
  });
  return result;
}


export function attentionItems(db: Db, ledger: Ledger, safe: SafeToSpend): AttentionItem[] {
  const items: AttentionItem[] = [];
  const add = (item: Omit<AttentionItem, 'rank'>, rank: number) => items.push({ ...item, rank });

  for (const inst of listInstitutions(db)) {
    if (inst.status === 'relink_required' || inst.status === 'error') {
      add(
        {
          id: `relink-${inst.id}`,
          kind: 'relink',
          severity: 'high',
          title: inst.status === 'relink_required' ? `${inst.name} needs you to sign in again` : `${inst.name} sync failed`,
          reason: inst.statusMessage ?? 'Balances and transactions from this institution are not updating.',
          action: { label: inst.status === 'relink_required' ? 'Re-link' : 'Retry sync', href: '/accounts' },
        },
        100,
      );
    }
  }
  const recent = ledger.coverage.range(ledger.today, ledger.today);
  if (ledger.coverage.through !== null && recent.status !== 'complete') {
    // Data up to a month old is good enough for a rough snapshot: within the balance staleness cutoff
    // (31 days by default) the gap is low priority; past it, it is the first thing to fix.
    const cutoff = Math.max(ledger.staleness.linkedBalanceDays, ledger.staleness.manualBalanceDays);
    const overdue = recent.status === 'none' && daysBetween(ledger.coverage.through, ledger.today) > cutoff;
    add(
      {
        id: 'data-gap',
        kind: 'data_gap',
        severity: overdue ? 'high' : 'low',
        title: recent.status === 'none' ? `Transactions stop at ${formatShortDate(ledger.coverage.through)}` : 'Some accounts have no recent transactions',
        reason: recent.status === 'none' ? 'Spending, paid bills and pace since then are unknown, not zero.' : (recent.note ?? ''),
        action: { label: 'Import', href: '/import' },
      },
      overdue ? 95 : 35,
    );
  }
  for (const conflict of conflictsFor(ledger)) {
    add(
      {
        id: `conflict-${conflict.accountId}-${conflict.key}`,
        kind: 'conflict',
        severity: 'high',
        title: `${conflict.keyLabel} conflict on ${conflict.accountLabel}`,
        reason: `${conflict.terms.map((term) => `${term.display} (${term.label ?? term.provenance.source})`).join(' vs ')}. Pick the correct one.`,
        action: { label: 'Resolve', href: `/accounts?account=${conflict.accountId}` },
      },
      90,
    );
  }
  for (const promo of promoTrackers(ledger)) {
    if (promo.status === 'at_risk' || promo.status === 'will_miss' || promo.status === 'expired') {
      add(
        {
          id: `promo-${promo.promoId}`,
          kind: 'promo_off_pace',
          severity: 'high',
          title: promo.status === 'expired' ? `Promo on ${promo.accountLabel} has expired` : `Promo balance ${promo.status === 'will_miss' ? 'will miss' : 'at risk of missing'} its deadline`,
          reason:
            promo.requiredPayment !== null
              ? `Needs ${formatMoney(promo.requiredPayment)}/month for ${promo.paymentsRemaining} payments; recent paydown is ${formatMoney(promo.effectivePromoPaydown ?? cents(0))}. Short ${formatMoney(promo.shortfall)}.`
              : `${formatMoney(promo.shortfall)} still on the promo balance.`,
          action: { label: 'Open promo tracker', href: '/debt#promo' },
        },
        85,
      );
    } else if (promo.status === 'insufficient_history' && promo.requiredPayment !== null) {
      // The deadline and the payment it takes are known even when the pace isn't.
      add(
        {
          id: `promo-${promo.promoId}`,
          kind: 'promo_off_pace',
          severity: 'medium',
          title: `Promo on ${promo.accountLabel} ends ${formatLongDate(promo.expiresOn)}`,
          reason: `Needs ${formatMoney(promo.requiredPayment)} a month to clear it by then. Not enough history to judge your pace.`,
          action: { label: 'Open promo tracker', href: '/debt#promo' },
        },
        85,
      );
    }
  }
  const nextPayday = safe.nextPayday;
  if (nextPayday) {
    const due = obligationsBetween(ledger, ledger.today, nextPayday).filter((o) => o.paid === false && !o.dueUnknown);
    due.slice(0, 3).forEach((o) => {
      add(
        {
          id: `bill-${o.label}-${o.date}`,
          kind: 'bill_before_payday',
          severity: 'medium',
          title: `${o.label} due ${formatShortDate(o.date)}`,
          reason: `${o.approximate ? 'About ' : ''}${formatMoney(o.amount)} before the next payday on ${formatShortDate(nextPayday)}.`,
          action: { label: 'See timeline', href: '/#timeline' },
        },
        70 - daysBetween(ledger.today, o.date) / 1000,
      );
    });
  }
  const daysLeft = daysLeftInMonth(ledger.today);
  if (daysLeft > ledger.settings.attention.budgetMinDaysLeft) {
    const budgets = budgetsResponse(db, ledger, monthKey(ledger.today));
    for (const line of budgets.lines) {
      if (line.categoryId === 'giving') continue;
      if (line.status !== 'over' && (line.usedBps === null || line.usedBps < ledger.settings.attention.budgetWarnBps)) continue;
      // Fixed monthly bills (rent, utilities) reach 100% by design once paid; flag them only when over.
      const fixedBill = ledger.commitments.some((c) => c.cadence === 'monthly' && c.categoryId === line.categoryId);
      if (fixedBill && line.status !== 'over') continue;
      const name = ledger.categories.get(line.categoryId)?.name ?? line.categoryId;
      add(
        {
          id: `budget-${line.categoryId}`,
          kind: 'budget_over',
          severity: line.status === 'over' ? 'medium' : 'low',
          title: line.status === 'over' ? `${name} is over budget` : `${name} is at ${Math.floor(basisPointsToPercent(line.usedBps ?? 0))}% of budget`,
          // No percent when the month is only partly covered: the seen spending is all that is known.
          reason:
            line.usedBps === null
              ? `${formatMoney(line.spent ?? cents(0))} seen in the dates covered, of ${formatMoney(line.available ?? cents(0))}, with ${daysLeft} days left in the month.`
              : `${formatMoney(line.spent ?? cents(0))} of ${formatMoney(line.available ?? cents(0))} with ${daysLeft} days left in the month.`,
          action: { label: 'Review budget', href: '/budgets' },
        },
        60 + (line.usedBps ?? 10000) / 10000,
      );
    }
  }
  const unusual = unusualTransactionIds(ledger, ledger.settings.attention.unusualMultipleTenths);
  const recentUnusual = ledger.transactions.filter((tx) => unusual.has(tx.id) && tx.reviewedAt === null && daysBetween(tx.date, ledger.today) <= 45);
  for (const tx of recentUnusual.slice(0, 3)) {
    add(
      {
        id: `unusual-${tx.id}`,
        kind: 'unusual_transaction',
        severity: 'medium',
        title: `Unusual charge at ${tx.merchantName}`,
        reason: `${formatMoney(negCents(tx.amount))} on ${formatShortDate(tx.date)} is more than ${ledger.settings.attention.unusualMultipleTenths / 10}× your typical charge there.`,
        action: { label: 'Review', href: `/transactions?focus=${tx.id}` },
      },
      55,
    );
  }
  for (const item of recurringItems(db, ledger)) {
    if (item.status === 'dismissed' || item.stopped) continue;
    if (item.isNew) {
      add(
        {
          id: `sub-new-${item.merchantKey}`,
          kind: 'subscription_change',
          severity: 'medium',
          title: `New recurring charge: ${item.displayName}`,
          reason: `${formatMoney(item.lastAmount)} ${item.cadenceLabel.toLowerCase()} since ${formatShortDate(item.firstDate)}. Confirm or dismiss it.`,
          action: { label: 'Review', href: '/recurring' },
        },
        50,
      );
    } else if (item.priceIncrease) {
      add(
        {
          id: `sub-up-${item.merchantKey}`,
          kind: 'subscription_change',
          severity: 'medium',
          title: `${item.displayName} went up`,
          reason: `${formatMoney(item.priceIncrease.from)} → ${formatMoney(item.priceIncrease.to)} per charge.`,
          action: { label: 'Review', href: '/recurring' },
        },
        50,
      );
    }
  }
  for (const account of ledger.accounts) {
    if (!isCounted(account)) continue;
    const figure = ledger.figures.get(account.id);
    if (!figure) continue;
    if (account.supersededByAccountId === null && account.isManual && figure.status === 'stale') {
      add(
        {
          id: `stale-${account.id}`,
          kind: 'stale_manual',
          severity: 'low',
          title: `${accountLabel(account)} balance is ${figure.staleDays ?? 0} days old`,
          reason: 'Manual balances older than the threshold are flagged as stale.',
          action: { label: 'Update balance', href: `/accounts?account=${account.id}` },
        },
        40,
      );
    }
    if (account.isManual && figure.status === 'unknown' && account.role !== 'asset') {
      add(
        {
          id: `unknown-${account.id}`,
          kind: 'unknown_balance',
          severity: 'low',
          title: `${accountLabel(account)} balance is unknown`,
          reason: figure.explanation ?? 'Excluded from totals until you enter it.',
          action: { label: 'Enter balance', href: `/accounts?account=${account.id}` },
        },
        38,
      );
    }
  }
  for (const account of ledger.accounts.filter((a) => a.supersededByAccountId !== null && a.retiredAt === null)) {
    add(
      {
        id: `merge-${account.id}`,
        kind: 'merge_account',
        severity: 'medium',
        title: `${accountLabel(account)} is now linked`,
        reason: 'The manual copy is excluded from totals. Retire it to finish the merge.',
        action: { label: 'Review', href: '/accounts' },
      },
      45,
    );
  }
  // Only rows the review list can show: a merged-away copy's rows aren't counted anywhere.
  const counted = new Set(ledger.transactions.map((tx) => tx.id));
  const flagsToCheck = db.select({ id: t.transactions.id }).from(t.transactions).where(eq(t.transactions.irregularReviewPending, true)).all().filter((r) => counted.has(r.id)).length;
  if (flagsToCheck > 0) {
    add(
      {
        id: 'irregular-review',
        kind: 'irregular_review',
        severity: 'low',
        title: `${flagsToCheck} irregular-income flag${flagsToCheck === 1 ? '' : 's'} to check`,
        reason: 'Set before the app recorded who set a flag, so some may have been set automatically. Irregular deposits are left out of typical income and payday detection.',
        action: { label: 'Review', href: '/transactions?irregular-review=1' },
      },
      31,
    );
  }
  const since = addDays(ledger.today, -60);
  const uncategorized = ledger.classified.filter((row) => row.treatment === 'uncategorized' && row.txn.date >= since);
  if (uncategorized.length > 0) {
    add(
      {
        id: 'uncategorized',
        kind: 'uncategorized',
        severity: 'low',
        title: `${uncategorized.length} uncategorized transaction${uncategorized.length === 1 ? '' : 's'}`,
        reason: `${formatMoney(sumCents(uncategorized.map((row) => row.spending)))} of spending is counted without a category.`,
        action: { label: 'Categorize', href: '/transactions?uncategorized=1' },
      },
      30,
    );
  }
  return items.sort((a, b) => b.rank - a.rank);
}

export function overview(db: Db, ledger: Ledger): Overview {
  const inputs = ledger.accounts.map((account) => ({ account, figure: ledger.figures.get(account.id) ?? { status: 'unknown' as const, cents: null, explanation: null, provenance: null, staleDays: null }, margin: marginFor(ledger, account.id) }));
  const worth = computeNetWorth(inputs, 'net');
  const safe = safeToSpend(db, ledger);
  const month = monthKey(ledger.today);
  const spending = spendingByMonth(ledger);
  const monthCoverage = ledger.coverage.month(month);
  const spent = totalFor(spending.get(month));
  const pendingIncluded = sumCents(ledger.classified.filter((row) => row.txn.pending && monthKey(row.txn.date) === month).map((row) => row.spending));
  const { year, month: m, day } = parts(ledger.today);
  const days = daysInMonth(year, m);
  // The month's budget comes from its budget lines, as on the Budgets page: a budget the page
  // doesn't show doesn't count, and only spending in budgeted categories is measured against it.
  const budgetLines = budgetsResponse(db, ledger, month).lines.filter((l) => l.budget !== null);
  const budget = budgetLines.length > 0 ? sumCents(budgetLines.map((l) => l.budget ?? cents(0))) : null;
  const budgetedSpent = budget === null || monthCoverage.status === 'none' ? null : sumCents(budgetLines.map((l) => l.spent ?? cents(0)));
  // A rollover whose carry is unknown makes the month's amount unknown: no pace and no verdict.
  const amountUnknown = budgetLines.some((l) => l.available === null);
  // Pace: variable categories accrue evenly through the month; fixed bills count as spent when paid.
  const paceTarget =
    budget === null || monthCoverage.status !== 'complete' || amountUnknown
      ? null
      : sumCents(budgetLines.map((l) => l.paceTarget ?? minCents(l.spent ?? cents(0), l.available ?? l.spent ?? cents(0))));
  // What can be spent this month: the budgets plus what rolled over into them, as on the Budgets page.
  const available = budget === null || amountUnknown ? null : sumCents(budgetLines.map((l) => l.available ?? cents(0)));
  let paceStatus: Overview['monthSpending']['paceStatus'] = 'no_budget';
  // Partly covered: "over" when the spending already seen is more than what's available; otherwise unknown.
  if (budget !== null && (available === null || budgetedSpent === null)) paceStatus = 'unknown';
  else if (available !== null && budgetedSpent !== null && monthCoverage.status !== 'complete') paceStatus = budgetedSpent > available ? 'over' : 'unknown';
  else if (available !== null && budgetedSpent !== null && paceTarget !== null) {
    if (budgetedSpent > available) paceStatus = 'over';
    else paceStatus = (ratioBasisPoints(budgetedSpent, paceTarget > 0 ? paceTarget : cents(1)) ?? 0) > 10500 ? 'over_pace' : 'on_pace';
  }
  const debt = debtTotal(ledger);
  const prevMonthEnd = endOfMonth(addDays(startOfMonth(ledger.today), -1));
  const snapshots = listSnapshots(db);
  const figuresOf = (accounts: typeof ledger.accounts) => accounts.filter(isCounted).flatMap((a) => ledger.figures.get(a.id) ?? []);
  const months = monthRange(addMonthsToKey(month, -11), month);
  const flows = monthlyCashFlow(ledger.classified, ledger.categories, months, ledger.coverage.month);
  const categorySpending = [...(spending.get(month) ?? new Map<string, Cents>()).entries()]
    .filter(([, value]) => value > 0)
    .sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0))
    .map(([categoryId, value]) => ({ categoryId, cents: value }));
  const horizon = addDays(ledger.today, 30);
  const upcoming = obligationsBetween(ledger, ledger.today, horizon);
  const timeline: TimelineEvent[] = upcoming
    .filter((o) => !o.dueUnknown)
    .map((o) => ({ date: o.date, kind: o.kind, label: o.label, amount: o.amount, approximate: o.approximate, paid: o.paid }));
  for (const payday of ledger.payday?.upcoming ?? []) {
    if (payday <= horizon) timeline.push({ date: payday, kind: 'payday', label: 'Payday', amount: ledger.paycheckConfig?.netAmount ?? null, approximate: true, paid: false });
  }
  const undated = upcoming.filter((o) => o.dueUnknown).map((o) => ({ kind: o.kind, label: o.label.replace(' (due date not set)', ''), amount: o.amount, approximate: o.approximate, paid: o.paid }));
  timeline.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind === 'payday' ? -1 : 1));
  return {
    dataSpan: { from: ledger.coverage.from, through: ledger.coverage.through },
    netWorth: {
      total: { ...worth.assets, cents: worth.net, unknownCount: worth.unknownCount, staleCount: worth.staleCount, inferredCount: worth.assets.inferredCount + worth.liabilities.inferredCount, unknownLabels: [...worth.assets.unknownLabels, ...worth.liabilities.unknownLabels] },
      assets: worth.assets,
      liabilities: worth.liabilities,
      net: worth.net,
      recorded: recordedRange(figuresOf(ledger.accounts)),
      change: totalChange(ledger.accounts, snapshots, addDays(ledger.today, -30), 'net_worth'),
    },
    safeToSpend: safe,
    monthSpending: { month, coverage: monthCoverage, spent: monthCoverage.status === 'none' ? null : spent, pendingIncluded, budget, budgetedSpent, available, paceTarget, paceStatus, dayOfMonth: day, daysInMonth: days },
    debt: {
      total: debt.total,
      recorded: recordedRange(figuresOf(ledger.accounts.filter((a) => a.side === 'liability'))),
      change: totalChange(ledger.accounts, snapshots, prevMonthEnd, 'owed'),
      marginExcluded: debt.margin,
    },
    attention: attentionItems(db, ledger, safe),
    cashFlow: flows,
    categorySpending,
    timeline,
    undated,
  };
}
