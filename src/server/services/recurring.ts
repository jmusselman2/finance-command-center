import { eq } from 'drizzle-orm';
import { addDays, daysBetween, type CalendarDate } from '@shared/dates/calendar';
import { coveredDays, effectiveThrough, gapDays, TRANSACTION_GRACE_DAYS } from '@shared/domain/coverage';
import { CADENCE_DAYS, CADENCE_LABELS, detectRecurring } from '@shared/domain/recurring';
import { sumCents } from '@shared/money/cents';
import type { RecurringItem, RecurringResponse } from '@shared/schemas/api';
import type { Db } from '../db/client';
import * as t from '../db/schema';
import type { Ledger } from './ledger';

export function recurringItems(db: Db, ledger: Ledger): RecurringItem[] {
  const decisions = new Map(db.select().from(t.recurringDecisions).all().map((d) => [d.merchantKey, d]));
  const charges = ledger.classified
    .filter((row) => row.treatment === 'expense' || row.treatment === 'uncategorized')
    // Interest charges and giving have their own pages; they are not bills or subscriptions.
    .filter((row) => row.categoryId !== 'interest-fees' && !(row.categoryId && ledger.categories.get(row.categoryId)?.isGiving))
    .map((row) => row.txn);
  const newSince = addDays(ledger.today, -60);
  const options = { today: ledger.today, graceDays: TRANSACTION_GRACE_DAYS };
  const windowOf = (accountId: string) => ledger.coverage.windows.get(accountId);
  const knownThrough = (accountId: string) => {
    const window = windowOf(accountId);
    return window ? effectiveThrough(window, options) : ledger.today;
  };
  const unseenDays = (accountId: string, from: CalendarDate, through: CalendarDate) => gapDays(windowOf(accountId) ?? {}, { from, through });
  const accountOf = new Map(charges.map((charge) => [charge.id, charge.accountId]));
  return detectRecurring(charges, ledger.today, knownThrough, unseenDays).map((series) => {
    const accountId = accountOf.get(series.transactionIds[series.transactionIds.length - 1] ?? '') ?? '';
    const from = windowOf(accountId)?.from ?? null;
    // First seen right where the data starts, or right after a gap, says nothing about when it really began.
    const beginningSeen = from !== null && daysBetween(from, series.firstDate) - unseenDays(accountId, from, series.firstDate) >= CADENCE_DAYS[series.cadence];
    // It can only be late if every day since it was due has been seen.
    const seenSinceDue = series.nextExpected !== null && series.nextExpected <= knownThrough(accountId) && unseenDays(accountId, series.nextExpected, knownThrough(accountId)) === 0;
    const sumsActualCharges = series.cadence === 'usage' || series.cadence === 'on_off';
    const decision = decisions.get(series.merchantKey);
    const acknowledged = decision?.acknowledgedAmountCents ?? null;
    const priceIncrease = series.priceIncrease && acknowledged !== series.priceIncrease.to ? series.priceIncrease : null;
    return {
      merchantKey: series.merchantKey,
      displayName: series.displayName,
      categoryId: series.categoryId,
      cadence: series.cadence,
      cadenceLabel: CADENCE_LABELS[series.cadence],
      occurrences: series.occurrences,
      typicalAmount: series.typicalAmount,
      lastAmount: series.lastAmount,
      lastDate: series.lastDate,
      firstDate: series.firstDate,
      nextExpected: series.nextExpected,
      nextStatus: series.nextExpected === null ? null : series.nextExpected >= ledger.today ? 'upcoming' : seenSinceDue ? 'late' : 'no_data',
      annualizedSince: sumsActualCharges && !series.stopped && from !== null && from > addDays(ledger.today, -365) ? from : null,
      priceIncrease,
      stopped: series.stopped,
      annualized: series.annualized,
      amountMin: series.amountMin,
      amountMax: series.amountMax,
      status: decision?.status ?? 'detected',
      isNew: !decision && series.firstDate >= newSince && beginningSeen,
    };
  });
}

export function recurringResponse(db: Db, ledger: Ledger): RecurringResponse {
  const items = recurringItems(db, ledger);
  const { from, through, gaps } = ledger.coverage;
  return {
    items,
    historyDays: from && through ? coveredDays({ from, through, gaps }) : 0,
    annualizedConfirmed: sumCents(items.filter((i) => i.status === 'confirmed').map((i) => i.annualized)),
    annualizedAll: sumCents(items.filter((i) => i.status !== 'dismissed').map((i) => i.annualized)),
  };
}

export function decideRecurring(db: Db, merchantKey: string, status: 'confirmed' | 'dismissed' | 'detected', ledger: Ledger, nowIso: string): void {
  if (status === 'detected') {
    db.delete(t.recurringDecisions).where(eqKey(merchantKey)).run();
    return;
  }
  const item = recurringItems(db, ledger).find((i) => i.merchantKey === merchantKey);
  const acknowledged = item?.lastAmount ?? null;
  db.insert(t.recurringDecisions)
    .values({ merchantKey, status, acknowledgedAmountCents: acknowledged, decidedAt: nowIso })
    .onConflictDoUpdate({ target: t.recurringDecisions.merchantKey, set: { status, acknowledgedAmountCents: acknowledged, decidedAt: nowIso } })
    .run();
}

function eqKey(merchantKey: string) {
  return eq(t.recurringDecisions.merchantKey, merchantKey);
}
