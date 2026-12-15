import {
  addDays,
  addMonths,
  addMonthsToKey,
  endOfMonth,
  monthStart,
  dateInMonth,
  daysBetween,
  formatMonthKey,
  monthKey,
  parts,
  type CalendarDate,
  type MonthKey,
} from '@shared/dates/calendar';
import { amortizationSchedule } from '@shared/finance/amortization';
import { simulatePayoff, type PayoffDebt } from '@shared/finance/payoff';
import { estimatePromoPortion, trackPromo } from '@shared/finance/promo';
import { derivedFigure, rateFigureFrom, sumFigures, unknownFigure } from '@shared/domain/provenance';
import type { DomainAccount, DomainPromo } from '@shared/domain/types';
import { addCents, cents, compareCents, maxCents, negCents, parseMoney, subCents, sumCents, type Cents } from '@shared/money/cents';
import { basisPoints, formatRate, type BasisPoints } from '@shared/money/rates';
import type { AmortizationDto, DebtCard, DebtResponse, PayoffRequest, PayoffResponse, PlannerDebt, PlannerExclusion, PromoTrackerDto } from '@shared/schemas/api';
import { zPayoffRequest } from '@shared/schemas/api';
import type { Figure, RateFigure } from '@shared/schemas/primitives';
import { isCounted } from '@shared/domain/networth';
import { accountLabel, firstTerm, marginFor, type Ledger } from './ledger';
import { amountTerm, dueDayFor, nextDueDate, rateFigureForAccount } from './terms';

export const DEFAULT_ASSUMED_POST_PROMO_APR = basisPoints(2499);

function monthlyFlows(ledger: Ledger, accountId: string, months: readonly MonthKey[]): { payments: Cents[]; purchases: Cents[] } {
  const payments: Cents[] = [];
  const purchases: Cents[] = [];
  for (const month of months) {
    let paid = cents(0);
    let bought = cents(0);
    for (const row of ledger.classified) {
      if (row.txn.accountId !== accountId || row.txn.pending || monthKey(row.txn.date) !== month) continue;
      if (row.txn.amount > 0 && row.treatment === 'transfer') paid = addCents(paid, row.txn.amount);
      if (row.txn.amount < 0 && (row.treatment === 'expense' || row.treatment === 'uncategorized') && row.categoryId !== 'interest-fees') {
        bought = addCents(bought, negCents(row.txn.amount));
      }
    }
    payments.push(paid);
    purchases.push(bought);
  }
  return { payments, purchases };
}

function purchasesSince(ledger: Ledger, accountId: string, since: CalendarDate): Cents {
  return sumCents(
    ledger.classified
      .filter((row) => row.txn.accountId === accountId && row.txn.date > since && row.txn.amount < 0 && (row.treatment === 'expense' || row.treatment === 'uncategorized') && row.categoryId !== 'interest-fees')
      .map((row) => negCents(row.txn.amount)),
  );
}

export function promoRemainingFigure(ledger: Ledger, promo: DomainPromo): Figure {
  const total = ledger.figures.get(promo.accountId);
  if (promo.remaining !== null) {
    return {
      status: 'known',
      cents: promo.remaining,
      explanation: null,
      provenance: {
        source: 'manual',
        asOf: promo.remainingAsOf ?? ledger.today,
        retrievedAt: ledger.today,
        confidence: promo.remainingConfidence ?? 'user_confirmed',
        evidenceNote: 'Promo balance from statement',
      },
      staleDays: null,
    };
  }
  if (!total || total.cents === null) return unknownFigure('The card balance is unknown, so the promo balance cannot be estimated.');
  // Without a statement date, look back from when the balance was recorded, not from today.
  const lastStatement = firstTerm(ledger, promo.accountId, 'last_statement_date')?.dateValue ?? addDays(total.provenance?.asOf ?? ledger.today, -30);
  const estimate = estimatePromoPortion({
    totalBalance: total.cents,
    purchasesSinceLastStatement: purchasesSince(ledger, promo.accountId, lastStatement),
    originalPromoAmount: addCents(promo.originalAmount, promo.fee),
  });
  return {
    status: total.status === 'stale' ? 'stale' : 'known',
    cents: estimate.estimate,
    explanation: estimate.explanation,
    provenance: { source: 'derived', asOf: total.provenance?.asOf ?? ledger.today, retrievedAt: ledger.today, confidence: 'inferred', evidenceNote: null },
    staleDays: total.staleDays,
  };
}

/** Fewer fully covered months than this can't show a paydown pace. */
const MIN_PROMO_MONTHS = 2;

export function promoTrackers(ledger: Ledger): PromoTrackerDto[] {
  return ledger.promos
    .filter((promo) => {
      const account = ledger.accountsById.get(promo.accountId);
      return account !== undefined && isCounted(account);
    })
    .map((promo) => {
      const account = ledger.accountsById.get(promo.accountId) as DomainAccount;
      const remaining = promoRemainingFigure(ledger, promo);
      const due = dueDayFor(ledger, promo.accountId);
      const startMonth = promo.startedOn ? monthKey(promo.startedOn) : monthKey(addMonths(ledger.today, -4));
      const current = monthKey(ledger.today);
      // Only months this card's transactions fully cover: a month without data isn't a month without payments.
      const covered: MonthKey[] = [];
      for (let i = 3; i >= 1; i -= 1) {
        const m = addMonthsToKey(current, -i);
        if (m > startMonth && ledger.coverage.accounts([promo.accountId], monthStart(m), endOfMonth(monthStart(m))).status === 'complete') covered.push(m);
      }
      const months = covered.length >= MIN_PROMO_MONTHS ? covered : [];
      const flows = monthlyFlows(ledger, promo.accountId, months);
      const hasNewPurchases = purchasesSince(ledger, promo.accountId, promo.startedOn ?? addDays(ledger.today, -120)) > 0;
      const postPromoApr: RateFigure =
        promo.postPromoAprBps === null
          ? rateFigureFrom({ bps: null, provenance: null, unknownReason: "Post-promo APR unknown. Check your card's terms.", today: ledger.today, thresholds: ledger.staleness })
          : rateFigureFrom({ bps: promo.postPromoAprBps, provenance: null, today: ledger.today, thresholds: ledger.staleness });
      const base = {
        promoId: promo.id,
        accountId: promo.accountId,
        accountLabel: accountLabel(account),
        kind: promo.kind,
        rate: promo.rateBps,
        expiresOn: promo.expiresOn,
        originalAmount: promo.originalAmount,
        fee: promo.fee,
        remaining,
        totalCardBalance: ledger.figures.get(promo.accountId) ?? unknownFigure('No balance.'),
        dueDayKnown: due.day !== null,
        dueDayInferred: due.inferred,
        hasNewPurchases,
        postPromoApr,
        historyMonths: covered.length,
      };
      if (remaining.cents === null || due.day === null) {
        return {
          ...base,
          daysLeft: daysBetween(ledger.today, promo.expiresOn),
          paymentsRemaining: 0,
          dueDatesRemaining: [],
          requiredPayment: null,
          recentAveragePayment: null,
          recentAveragePurchases: null,
          effectivePromoPaydown: null,
          projectedBalanceAtExpiry: null,
          shortfall: cents(0),
          status: 'unknown' as const,
        };
      }
      const result = trackPromo({
        today: ledger.today,
        expiresOn: promo.expiresOn,
        dueDayOfMonth: due.day,
        remaining: remaining.cents,
        recentMonthlyPayments: flows.payments,
        recentMonthlyPurchases: flows.purchases,
      });
      return { ...base, ...result };
    });
}

function debtKind(account: DomainAccount): DebtCard['kind'] {
  switch (account.role) {
    case 'credit_card':
      return 'card';
    case 'installment_loan':
      return 'loan';
    case 'line_of_credit':
      return 'line';
    default:
      return 'other';
  }
}

function rateKeysFor(account: DomainAccount): string[] {
  return account.role === 'installment_loan' ? ['interest_rate', 'apr'] : ['purchase_apr', 'apr', 'interest_rate'];
}

/** The rate to model with: the known rate, or the HIGHER side of a conflict (conservative). */
export function modelingRate(rate: RateFigure): { bps: BasisPoints | null; note: string | null } {
  if (rate.status === 'conflict') {
    const highest = rate.candidates.reduce<BasisPoints | null>((max, c) => (max === null || c.bps > max ? c.bps : max), null);
    return { bps: highest, note: highest === null ? null : `Using ${formatRate(highest)}, the higher of the conflicting rates, until you resolve the conflict.` };
  }
  return { bps: rate.bps, note: null };
}

function isPaidInFull(ledger: Ledger, account: DomainAccount): boolean {
  if (account.role !== 'credit_card') return false;
  if (ledger.promos.some((p) => p.accountId === account.id)) return false;
  const since = addDays(ledger.today, -100);
  const interest = ledger.classified.some((row) => row.txn.accountId === account.id && row.txn.date >= since && row.categoryId === 'interest-fees' && row.txn.amount < 0);
  const payments = ledger.classified.filter((row) => row.txn.accountId === account.id && row.txn.date >= since && row.treatment === 'transfer' && row.txn.amount > 0);
  return !interest && payments.length >= 2;
}

function paymentFor(ledger: Ledger, account: DomainAccount): { amount: Cents | null; label: string } {
  const promo = ledger.promos.find((p) => p.accountId === account.id);
  if (account.role === 'installment_loan') {
    const actual = amountTerm(ledger, account.id, 'actual_payment');
    if (actual !== null) return { amount: actual, label: 'You pay' };
    const scheduled = amountTerm(ledger, account.id, 'scheduled_payment');
    if (scheduled !== null) return { amount: scheduled, label: 'Scheduled' };
    return { amount: amountTerm(ledger, account.id, 'minimum_payment'), label: 'Minimum' };
  }
  if (promo?.plannedMonthlyPayment) return { amount: promo.plannedMonthlyPayment, label: 'Planned' };
  if (isPaidInFull(ledger, account)) return { amount: amountTerm(ledger, account.id, 'last_statement_balance'), label: 'Statement balance' };
  return { amount: amountTerm(ledger, account.id, 'minimum_payment'), label: 'Minimum' };
}

function firstPaymentDate(ledger: Ledger, accountId: string): CalendarDate {
  const due = nextDueDate(ledger, accountId).date;
  if (due) return due;
  const next = parts(addMonths(ledger.today, 1));
  return dateInMonth(next.year, next.month, 1);
}

export function debtCards(ledger: Ledger): DebtCard[] {
  const cards: DebtCard[] = [];
  for (const account of ledger.accounts) {
    if (!isCounted(account) || account.side !== 'liability') continue;
    const balance = ledger.figures.get(account.id) ?? unknownFigure('No balance.');
    const apr = rateFigureForAccount(ledger, account.id, rateKeysFor(account));
    const payment = paymentFor(ledger, account);
    const due = nextDueDate(ledger, account.id);
    const paidInFull = isPaidInFull(ledger, account);
    const hasPromo = ledger.promos.some((p) => p.accountId === account.id);
    let payoffDate: string | null = null;
    let payoffNote: string | null = null;
    if (balance.cents !== null && balance.cents <= 0) payoffNote = 'No balance';
    else if (paidInFull) payoffNote = 'Paid in full monthly';
    else if (hasPromo) payoffNote = 'See the promo tracker above';
    else if (balance.cents !== null && payment.amount !== null) {
      const rate = modelingRate(apr);
      if (rate.bps === null) payoffNote = 'Needs a rate';
      else {
        const schedule = amortizationSchedule({ balance: balance.cents, apr: rate.bps, payment: payment.amount, firstPaymentDate: firstPaymentDate(ledger, account.id) });
        if (schedule.ok && schedule.payoffDate) payoffDate = formatMonthKey(monthKey(schedule.payoffDate));
        else payoffNote = schedule.ok ? null : schedule.message;
        if (rate.note) payoffNote = 'Estimated at the higher conflicting rate';
      }
    } else if (balance.cents === null) payoffNote = 'Balance unknown';
    else payoffNote = 'Needs a payment amount';
    const row = ledger.accountRows.find((r) => r.id === account.id);
    cards.push({
      accountId: account.id,
      label: accountLabel(account),
      institutionName: account.institutionName,
      name: account.name,
      mask: account.mask,
      role: account.role,
      kind: debtKind(account),
      balance,
      apr,
      payment: { amount: payment.amount, label: payment.label, provenance: null },
      minimumPayment: amountTerm(ledger, account.id, 'minimum_payment'),
      dueDate: due.date,
      dueLabel: due.date ? (due.inferred ? 'Due (inferred)' : 'Due') : 'Due date not set',
      payoffDate,
      payoffNote,
      creditLimit: amountTerm(ledger, account.id, 'credit_limit'),
      isPaidInFull: paidInFull,
      hasPromo,
      notes: row?.notes ?? null,
      isPlaceholder: account.role === 'liability_other' && balance.cents === null,
    });
  }
  // Largest balances first; zero balances and unknowns last.
  cards.sort((a, b) => {
    const rank = (c: DebtCard) => (c.balance.cents === null ? 2 : c.balance.cents === 0 ? 1 : 0);
    return rank(a) - rank(b) || compareCents(b.balance.cents ?? cents(0), a.balance.cents ?? cents(0));
  });
  // Margin lines (gross view): debt you owe, but already netted inside brokerage equity.
  for (const account of ledger.accounts) {
    if (!isCounted(account) || account.role !== 'brokerage') continue;
    const margin = marginFor(ledger, account.id);
    if (margin <= 0) continue;
    const brokerage = ledger.figures.get(account.id);
    const rate = rateFigureForAccount(ledger, account.id, ['margin_rate']);
    cards.push({
      accountId: account.id,
      label: `${accountLabel(account)} margin`,
      institutionName: account.institutionName,
      name: `${account.name} margin`,
      mask: account.mask,
      role: account.role,
      kind: 'margin',
      balance: derivedFigure(margin, brokerage ? [brokerage] : [], ledger.today, 'Negative cash in the brokerage account.'),
      apr: rate.status === 'known' && rate.provenance?.confidence !== 'verified' ? { ...rate, explanation: rate.explanation ?? 'Unverified rate.' } : rate,
      payment: { amount: null, label: 'No fixed payment', provenance: null },
      minimumPayment: null,
      dueDate: null,
      dueLabel: 'No due date',
      payoffDate: null,
      payoffNote: 'Already netted inside brokerage equity',
      creditLimit: null,
      isPaidInFull: false,
      hasPromo: false,
      notes: null,
      isPlaceholder: false,
    });
  }
  return cards;
}

export function amortizations(ledger: Ledger): AmortizationDto[] {
  return ledger.accounts
    .filter((a) => isCounted(a) && a.role === 'installment_loan')
    .map((account) => {
      const balance = ledger.figures.get(account.id);
      const rate = modelingRate(rateFigureForAccount(ledger, account.id, rateKeysFor(account)));
      const payment = paymentFor(ledger, account).amount;
      const base = { accountId: account.id, label: accountLabel(account), rateUsed: rate.bps, rateNote: rate.note, payment };
      if (!balance || balance.cents === null) return { ...base, ok: false, message: 'Enter the current balance to see the schedule.', rows: [], totalInterest: null, payoffDate: null };
      if (rate.bps === null) return { ...base, ok: false, message: 'Enter the interest rate to see the schedule.', rows: [], totalInterest: null, payoffDate: null };
      if (payment === null) return { ...base, ok: false, message: 'Enter the monthly payment to see the schedule.', rows: [], totalInterest: null, payoffDate: null };
      const schedule = amortizationSchedule({ balance: balance.cents, apr: rate.bps, payment, firstPaymentDate: firstPaymentDate(ledger, account.id) });
      if (!schedule.ok) return { ...base, ok: false, message: schedule.message, rows: [], totalInterest: null, payoffDate: null };
      return { ...base, ok: true, message: null, rows: schedule.rows, totalInterest: schedule.totalInterest, payoffDate: schedule.payoffDate };
    });
}

/**
 * Debts the planner can model, and the ones it leaves out. `intentional` ones don't belong in a
 * payoff plan; the rest are missing information, so no result may be called "debt-free".
 */
export function plannerDebts(ledger: Ledger, assumedPostPromoApr: BasisPoints): { debts: PlannerDebt[]; excluded: PlannerExclusion[] } {
  const debts: PlannerDebt[] = [];
  const excluded: PlannerExclusion[] = [];
  const promos = promoTrackers(ledger);
  for (const card of debtCards(ledger)) {
    if (card.kind === 'margin') {
      excluded.push({ accountId: card.accountId, label: card.label, balance: card.balance.cents, reason: 'Margin has no fixed payment and is netted inside brokerage equity.', intentional: true });
      continue;
    }
    if (card.balance.cents === null) {
      excluded.push({ accountId: card.accountId, label: card.label, balance: null, reason: 'Balance unknown.', intentional: false });
      continue;
    }
    if (card.balance.cents <= 0) continue;
    if (card.isPaidInFull) {
      excluded.push({ accountId: card.accountId, label: card.label, balance: card.balance.cents, reason: 'Paid in full monthly; no balance is carried.', intentional: true });
      continue;
    }
    const rate = modelingRate(card.apr);
    const promo = promos.find((p) => p.accountId === card.accountId);
    const minimum = card.minimumPayment ?? card.payment.amount;
    if (minimum === null) {
      excluded.push({ accountId: card.accountId, label: card.label, balance: card.balance.cents, reason: 'No minimum or scheduled payment recorded.', intentional: false });
      continue;
    }
    if (promo && promo.remaining.cents !== null) {
      const promoBalance = promo.remaining.cents;
      const purchaseBalance = maxCents(cents(0), subCents(card.balance.cents, promoBalance));
      const postApr = promo.postPromoApr.bps ?? assumedPostPromoApr;
      const purchaseApr = rate.bps ?? assumedPostPromoApr;
      debts.push({
        id: `${card.accountId}:promo`,
        name: `${card.name} (promo)`,
        balance: promoBalance,
        apr: promo.rate,
        aprAssumed: promo.postPromoApr.bps === null,
        aprNote: promo.postPromoApr.bps === null ? `${formatRate(promo.rate)} until ${promo.expiresOn}, then an assumed ${formatRate(postApr)}.` : null,
        minimumPayment: minimum,
        promoExpiresOn: promo.expiresOn,
        postPromoApr: postApr,
      });
      if (purchaseBalance > 0) {
        debts.push({
          id: `${card.accountId}:purchases`,
          name: `${card.name} (purchases)`,
          balance: purchaseBalance,
          apr: purchaseApr,
          aprAssumed: rate.bps === null,
          aprNote: rate.bps === null ? `Purchase APR unknown; assumed ${formatRate(purchaseApr)}.` : null,
          minimumPayment: cents(0),
          promoExpiresOn: null,
          postPromoApr: null,
        });
      }
      continue;
    }
    if (rate.bps === null) {
      excluded.push({ accountId: card.accountId, label: card.label, balance: card.balance.cents, reason: 'Rate unknown.', intentional: false });
      continue;
    }
    debts.push({
      id: card.accountId,
      name: card.name,
      balance: card.balance.cents,
      apr: rate.bps,
      aprAssumed: rate.note !== null,
      aprNote: rate.note,
      minimumPayment: card.payment.amount ?? minimum,
      promoExpiresOn: null,
      postPromoApr: null,
    });
  }
  return { debts, excluded };
}

export function debtResponse(ledger: Ledger): DebtResponse {
  const cards = debtCards(ledger);
  const planner = plannerDebts(ledger, DEFAULT_ASSUMED_POST_PROMO_APR);
  const nonMargin = cards.filter((c) => c.kind !== 'margin');
  const margin = sumCents(cards.filter((c) => c.kind === 'margin').map((c) => c.balance.cents ?? cents(0)));
  return {
    cards,
    promos: promoTrackers(ledger),
    amortizations: amortizations(ledger),
    planner: { ...planner, assumedPostPromoApr: DEFAULT_ASSUMED_POST_PROMO_APR },
    totals: {
      net: sumFigures(nonMargin.map((c) => ({ figure: c.balance, label: c.label }))),
      gross: sumFigures(cards.map((c) => ({ figure: c.balance, label: c.label }))),
      margin,
    },
  };
}

export function runPayoff(ledger: Ledger, request: PayoffRequest): PayoffResponse {
  const parsed = zPayoffRequest.parse(request);
  const extra = parsed.extraMonthly.trim() === '' ? cents(0) : parseMoney(parsed.extraMonthly);
  if (extra < 0) throw new RangeError('Extra payment cannot be negative.');
  const { debts } = plannerDebts(ledger, basisPoints(parsed.assumedPostPromoAprBps));
  const payoffDebts: PayoffDebt[] = debts.map((d) => ({
    id: d.id,
    name: d.name,
    balance: d.balance,
    apr: d.apr,
    minimumPayment: d.minimumPayment,
    promoExpiresOn: d.promoExpiresOn ?? undefined,
    postPromoApr: d.postPromoApr ?? undefined,
  }));
  const startMonth = addMonthsToKey(monthKey(ledger.today), 1);
  const strategies = ['avalanche', 'snowball', 'custom'] as const;
  return {
    startMonth,
    results: strategies.map((strategy) => {
      const result = simulatePayoff({
        debts: payoffDebts,
        extraMonthly: extra,
        strategy,
        customOrder: parsed.customOrder.length > 0 ? parsed.customOrder : payoffDebts.map((d) => d.id),
        startMonth,
      });
      return {
        strategy,
        totalInterest: result.totalInterest,
        totalPaid: result.totalPaid,
        debtFreeMonth: result.debtFreeMonth,
        neverPaysOff: result.neverPaysOff,
        payoffMonthByDebt: result.payoffMonthByDebt,
        series: result.months.map((m) => ({ month: m.month, balances: m.balances, total: m.total })),
      };
    }),
  };
}

export function debtTotal(ledger: Ledger): { total: ReturnType<typeof sumFigures>; margin: Cents } {
  const cards = debtCards(ledger);
  return {
    total: sumFigures(cards.filter((c) => c.kind !== 'margin').map((c) => ({ figure: c.balance, label: c.label }))),
    margin: sumCents(cards.filter((c) => c.kind === 'margin').map((c) => c.balance.cents ?? cents(0))),
  };
}
