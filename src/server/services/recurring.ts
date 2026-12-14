import { eq } from 'drizzle-orm';
import { addDays } from '@shared/dates/calendar';
import { CADENCE_LABELS, detectRecurring } from '@shared/domain/recurring';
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
  return detectRecurring(charges, ledger.today).map((series) => {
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
      priceIncrease,
      stopped: series.stopped,
      annualized: series.annualized,
      amountMin: series.amountMin,
      amountMax: series.amountMax,
      status: decision?.status ?? 'detected',
      isNew: !decision && series.firstDate >= newSince,
    };
  });
}

export function recurringResponse(db: Db, ledger: Ledger): RecurringResponse {
  const items = recurringItems(db, ledger);
  return {
    items,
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
