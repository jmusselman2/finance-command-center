import {
  addDays,
  addMonthsToKey,
  daysBetween,
  daysInMonth,
  endOfMonth,
  formatShortDate,
  monthKey,
  monthRange,
  parts,
  startOfMonth,
  type CalendarDate,
} from '@shared/dates/calendar';
import { daysLeftInMonth } from '@shared/domain/budgets';
import { monthlyCashFlow } from '@shared/domain/cashflow';
import { computeNetWorth, isCounted, netWorthSeries } from '@shared/domain/networth';
import { computeSafeToSpend } from '@shared/domain/safeToSpend';
import { isOccurrencePaid, occurrencesBetween, type Occurrence } from '@shared/domain/schedule';
import { cents, divideCentsFloor, formatMoney, minCents, multiplyCents, negCents, ratioBasisPoints, subCents, sumCents, type Cents } from '@shared/money/cents';
import { basisPointsToPercent } from '@shared/money/rates';
import type { AttentionItem, Overview, SafeToSpend, TimelineEvent } from '@shared/schemas/api';
import type { Db } from '../db/client';
import { listInstitutions, listSnapshots } from '../db/repo';
import { spendingByMonth, totalFor } from './aggregates';
import { budgetEntries, budgetsResponse, sinkingFunds } from './budgets';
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
  paid: boolean;
  dueUnknown: boolean;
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
      paid: isOccurrencePaid(occurrence, commitment, ledger.transactions, ledger.today),
      dueUnknown: false,
    });
  }
  // Monthly commitments without a due day: owed this month until a matching payment appears.
  for (const commitment of ledger.commitments) {
    if (commitment.cadence !== 'monthly' || commitment.dayOfMonth !== null) continue;
    const monthStart = startOfMonth(ledger.today);
    const occurrence: Occurrence = { commitmentId: commitment.id, name: commitment.name, date: endOfMonth(ledger.today), amount: commitment.amount, approximate: commitment.approximate, kind: commitment.kind, essential: commitment.essential, nonNegotiable: commitment.nonNegotiable };
    const pattern = new RegExp((commitment.matchPattern ?? commitment.payee).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'iu');
    const paid = ledger.transactions.some((tx) => tx.amount < 0 && tx.date >= monthStart && tx.date <= ledger.today && pattern.test(`${tx.merchantName} ${tx.description}`));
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
    const paid = ledger.transactions.some((tx) => tx.accountId === account.id && tx.amount > 0 && tx.transferMatchId !== null && daysBetween(tx.date, due) <= 20 && tx.date <= ledger.today);
    result.push({ label: `${account.institutionName} ${account.name} payment`, date: due, amount, approximate: false, kind: 'card_payment', paid, dueUnknown: false });
  }
  return result.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.label.localeCompare(b.label)));
}

export function safeToSpend(db: Db, ledger: Ledger): SafeToSpend {
  const nextPayday = ledger.payday?.nextPayday ?? null;
  const pool = ledger.accounts
    .filter((a) => isCounted(a) && a.includeInSafeToSpend && a.side === 'asset')
    .map((a) => ({ label: accountLabel(a), figure: ledger.figures.get(a.id) ?? { status: 'unknown' as const, cents: null, explanation: 'No balance', provenance: null, staleDays: null } }));
  const obligations = nextPayday ? obligationsBetween(ledger, ledger.today, nextPayday).filter((o) => !o.paid) : [];
  const funds = sinkingFunds(db, ledger);
  const reserves = funds
    .filter((f) => f.fundedSource === 'accrual' && f.accruedToDate !== null)
    // A fund whose bill is already counted as due before payday is not reserved twice.
    .filter((f) => !(f.dueDate && nextPayday && f.dueDate >= ledger.today && f.dueDate < nextPayday))
    .map((f) => ({ label: f.name, accrued: f.accruedToDate ?? cents(0) }));
  const includeEmergency = ledger.settings.safeToSpend.includeEmergencyReserve;
  const target = includeEmergency ? emergencyTarget(ledger).target : cents(0);
  const held = ledger.accounts
    .filter((a) => isCounted(a) && a.includeInEmergencyReserve && !a.includeInSafeToSpend && a.role !== 'crypto')
    .map((a) => ({ label: `${a.name}`, figure: ledger.figures.get(a.id) ?? { status: 'unknown' as const, cents: null, explanation: 'No balance', provenance: null, staleDays: null } }));
  const result = computeSafeToSpend({
    today: ledger.today,
    nextPayday,
    pool,
    obligations: obligations.map((o) => ({ label: o.label, date: o.date, amount: o.amount, approximate: o.approximate })),
    sinkingReserves: reserves,
    emergencyTarget: target,
    emergencyHeldElsewhere: includeEmergency ? held : [],
  });
  return { figure: result.figure, nextPayday: result.nextPayday, daysUntilPayday: result.daysUntilPayday, lines: result.lines };
}

function netWorthChange(db: Db, ledger: Ledger, current: Cents): Cents | null {
  const then = addDays(ledger.today, -30);
  const [point] = netWorthSeries(ledger.accounts, listSnapshots(db), [then]);
  if (!point) return null;
  const hadData = listSnapshots(db).some((s) => s.date <= then);
  return hadData ? subCents(current, point.net) : null;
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
    }
  }
  const nextPayday = safe.nextPayday;
  if (nextPayday) {
    const due = obligationsBetween(ledger, ledger.today, nextPayday).filter((o) => !o.paid && !o.dueUnknown);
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
      if (line.usedBps === null || line.usedBps < ledger.settings.attention.budgetWarnBps || line.categoryId === 'giving') continue;
      // Fixed monthly bills (rent, utilities) reach 100% by design once paid; flag them only when over.
      const fixedBill = ledger.commitments.some((c) => c.cadence === 'monthly' && c.categoryId === line.categoryId);
      if (fixedBill && line.status !== 'over') continue;
      const name = ledger.categories.get(line.categoryId)?.name ?? line.categoryId;
      add(
        {
          id: `budget-${line.categoryId}`,
          kind: 'budget_over',
          severity: line.status === 'over' ? 'medium' : 'low',
          title: line.status === 'over' ? `${name} is over budget` : `${name} is at ${Math.floor(basisPointsToPercent(line.usedBps))}% of budget`,
          reason: `${formatMoney(line.spent)} of ${formatMoney(line.available ?? cents(0))} with ${daysLeft} days left in the month.`,
          action: { label: 'Review budget', href: '/budgets' },
        },
        60 + line.usedBps / 10000,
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
  const spent = totalFor(spending.get(month));
  const pendingIncluded = sumCents(ledger.classified.filter((row) => row.txn.pending && monthKey(row.txn.date) === month).map((row) => row.spending));
  const entries = budgetEntries(db).filter((b) => b.month === month);
  const budget = entries.length > 0 ? sumCents(entries.map((b) => b.amount)) : null;
  const { year, month: m, day } = parts(ledger.today);
  const days = daysInMonth(year, m);
  // Pace: variable categories accrue evenly through the month; fixed bills count as spent when paid.
  const budgetLines = budgetsResponse(db, ledger, month).lines.filter((l) => l.budget !== null);
  const paceTarget =
    budget === null
      ? null
      : budgetLines.length > 0
        ? sumCents(budgetLines.map((l) => l.paceTarget ?? minCents(l.spent, l.available ?? l.spent)))
        : divideCentsFloor(multiplyCents(budget, day), days);
  let paceStatus: Overview['monthSpending']['paceStatus'] = 'no_budget';
  if (budget !== null && paceTarget !== null) {
    if (spent > budget) paceStatus = 'over';
    else paceStatus = (ratioBasisPoints(spent, paceTarget > 0 ? paceTarget : cents(1)) ?? 0) > 10500 ? 'over_pace' : 'on_pace';
  }
  const debt = debtTotal(ledger);
  const prevMonthEnd = endOfMonth(addDays(startOfMonth(ledger.today), -1));
  const debtSeries = netWorthSeries(ledger.accounts, listSnapshots(db), [prevMonthEnd])[0];
  const months = monthRange(addMonthsToKey(month, -11), month);
  const flows = monthlyCashFlow(ledger.classified, ledger.categories, months);
  const categorySpending = [...(spending.get(month) ?? new Map<string, Cents>()).entries()]
    .filter(([, value]) => value > 0)
    .sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0))
    .map(([categoryId, value]) => ({ categoryId, cents: value }));
  const horizon = addDays(ledger.today, 30);
  const timeline: TimelineEvent[] = obligationsBetween(ledger, ledger.today, horizon)
    .filter((o) => !o.dueUnknown)
    .map((o) => ({ date: o.date, kind: o.kind, label: o.label, amount: o.amount, approximate: o.approximate, paid: o.paid }));
  for (const payday of ledger.payday?.upcoming ?? []) {
    if (payday <= horizon) timeline.push({ date: payday, kind: 'payday', label: 'Payday', amount: ledger.paycheckConfig?.netAmount ?? null, approximate: true, paid: false });
  }
  timeline.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind === 'payday' ? -1 : 1));
  return {
    netWorth: {
      total: { ...worth.assets, cents: worth.net, unknownCount: worth.unknownCount, staleCount: worth.staleCount, inferredCount: worth.assets.inferredCount + worth.liabilities.inferredCount, unknownLabels: [...worth.assets.unknownLabels, ...worth.liabilities.unknownLabels] },
      assets: worth.assets,
      liabilities: worth.liabilities,
      net: worth.net,
      change30d: netWorthChange(db, ledger, worth.net),
    },
    safeToSpend: safe,
    monthSpending: { month, spent, pendingIncluded, budget, paceTarget, paceStatus, dayOfMonth: day, daysInMonth: days },
    debt: {
      total: debt.total,
      changeThisMonth: debtSeries && listSnapshots(db).some((s) => s.date <= prevMonthEnd) ? subCents(debt.total.cents, debtSeries.liabilities) : null,
      marginExcluded: debt.margin,
    },
    attention: attentionItems(db, ledger, safe),
    cashFlow: flows,
    categorySpending,
    timeline,
  };
}
