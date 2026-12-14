import { monthKey, type MonthKey } from '@shared/dates/calendar';
import { addCents, cents, type Cents } from '@shared/money/cents';
import type { Ledger } from './ledger';

/** month → categoryId → net spending (refunds subtracted). Includes pending, excludes transfers. */
export function spendingByMonth(ledger: Ledger): Map<MonthKey, Map<string, Cents>> {
  const result = new Map<MonthKey, Map<string, Cents>>();
  for (const row of ledger.classified) {
    if (row.treatment !== 'expense' && row.treatment !== 'uncategorized') continue;
    const month = monthKey(row.txn.date);
    const byCategory = result.get(month) ?? new Map<string, Cents>();
    const key = row.categoryId ?? 'uncategorized';
    byCategory.set(key, addCents(byCategory.get(key) ?? cents(0), row.spending));
    result.set(month, byCategory);
  }
  return result;
}

export function totalFor(map: ReadonlyMap<string, Cents> | undefined): Cents {
  let total = cents(0);
  for (const value of map?.values() ?? []) total = addCents(total, value);
  return total;
}
