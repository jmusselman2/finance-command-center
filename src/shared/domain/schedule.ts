/**
 * Fixed commitments → dated occurrences, and "already paid this cycle" detection.
 */
import { addDays, addMonths, dateInMonth, daysBetween, parts, type CalendarDate } from '../dates/calendar';
import { absCents, divideCentsFloor, multiplyCents, subCents, type Cents } from '../money/cents';
import type { Commitment, DomainTransaction } from './types';

export interface Occurrence {
  commitmentId: string;
  name: string;
  date: CalendarDate;
  amount: Cents;
  approximate: boolean;
  kind: Commitment['kind'];
  essential: boolean;
  nonNegotiable: boolean;
}

/** Occurrences with from <= date < to. Semiannual/annual items appear only in their months. */
export function occurrencesBetween(commitments: readonly Commitment[], from: CalendarDate, to: CalendarDate): Occurrence[] {
  const result: Occurrence[] = [];
  for (const c of commitments) {
    for (const date of datesFor(c, from, to)) {
      result.push({
        commitmentId: c.id,
        name: c.name,
        date,
        amount: c.amount,
        approximate: c.approximate,
        kind: c.kind,
        essential: c.essential,
        nonNegotiable: c.nonNegotiable,
      });
    }
  }
  return result.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name)));
}

function datesFor(c: Commitment, from: CalendarDate, to: CalendarDate): CalendarDate[] {
  const dates: CalendarDate[] = [];
  if (c.cadence === 'biweekly' || c.dayOfMonth === null) return dates;
  const start = parts(from);
  for (let i = -1; i < 24; i += 1) {
    const monthStart = addMonths(dateInMonth(start.year, start.month, 1), i);
    const p = parts(monthStart);
    if (c.cadence !== 'monthly' && !(c.months ?? []).includes(p.month)) continue;
    const date = dateInMonth(p.year, p.month, c.dayOfMonth);
    if (date >= from && date < to) dates.push(date);
    if (monthStart >= to) break;
  }
  return dates;
}

/** Monthly-equivalent amount: semiannual $498.00 → $83.00. */
export function monthlyEquivalent(c: Commitment): Cents {
  switch (c.cadence) {
    case 'monthly':
      return c.amount;
    case 'semiannual':
      return divideCentsFloor(c.amount, 6);
    case 'annual':
      return divideCentsFloor(c.amount, 12);
    case 'biweekly':
      return divideCentsFloor(multiplyCents(c.amount, 26), 12);
  }
}

/** A payment this early still counts for an occurrence. */
export function paymentWindowStart(due: CalendarDate): CalendarDate {
  return addDays(due, -10);
}

/** Does this transaction's text name the commitment's payee? Amount and date are checked separately. */
export function matchesCommitment(commitment: Pick<Commitment, 'matchPattern' | 'payee'>, txn: DomainTransaction): boolean {
  return new RegExp(escapeRegex(commitment.matchPattern ?? commitment.payee), 'iu').test(`${txn.merchantName} ${txn.description}`);
}

/**
 * An occurrence counts as paid if a posted or pending outflow matching the commitment's pattern
 * (or payee) and amount (±10%, or any amount if approximate) appears in the window
 * [due − 10 days, today].
 */
export function isOccurrencePaid(
  occurrence: Occurrence,
  commitment: Commitment,
  transactions: readonly DomainTransaction[],
  today: CalendarDate,
): boolean {
  const windowStart = paymentWindowStart(occurrence.date);
  const tolerance = divideCentsFloor(occurrence.amount, 10);
  return transactions.some((t) => {
    if (t.amount >= 0 || t.date < windowStart || t.date > today) return false;
    if (daysBetween(t.date, occurrence.date) > 10) return false;
    if (!matchesCommitment(commitment, t)) return false;
    if (occurrence.approximate) return true;
    return absCents(subCents(absCents(t.amount), occurrence.amount)) <= tolerance;
  });
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
