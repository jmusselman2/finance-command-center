import { addMonths, calendarDate, dateInMonth, formatLongDate, isCalendarDate, parts, type CalendarDate } from '@shared/dates/calendar';
import { rateFigureFrom, ageInDays, thresholdFor } from '@shared/domain/provenance';
import type { DomainTerm } from '@shared/domain/types';
import { formatMoney, parseMoney, type Cents } from '@shared/money/cents';
import { formatRate, parseRate, type BasisPoints } from '@shared/money/rates';
import type { Conflict, Term } from '@shared/schemas/api';
import type { RateFigure } from '@shared/schemas/primitives';
import { accountLabel, type Ledger } from './ledger';

export const TERM_LABELS: Record<string, string> = {
  purchase_apr: 'Purchase APR',
  interest_rate: 'Interest rate',
  apr: 'APR',
  minimum_payment: 'Minimum payment',
  scheduled_payment: 'Scheduled payment',
  actual_payment: 'Actual payment',
  due_day: 'Due day',
  autopay_day: 'Autopay day',
  next_due_date: 'Next due date',
  maturity_date: 'Maturity',
  origination_date: 'Originated',
  term_months: 'Term',
  credit_limit: 'Credit limit',
  last_statement_balance: 'Statement balance',
  last_statement_date: 'Statement date',
  original_principal: 'Original principal',
  prepayment_penalty: 'Prepayment penalty',
  margin_rate: 'Margin rate',
};

export const RATE_KEYS = new Set(['purchase_apr', 'interest_rate', 'apr', 'margin_rate']);
export const MONEY_KEYS = new Set(['minimum_payment', 'scheduled_payment', 'actual_payment', 'credit_limit', 'last_statement_balance', 'original_principal']);
export const DATE_KEYS = new Set(['next_due_date', 'maturity_date', 'origination_date', 'last_statement_date']);
export const INT_KEYS = new Set(['due_day', 'autopay_day', 'term_months']);

function ordinal(n: number): string {
  const suffix = n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th';
  return `${n}${suffix}`;
}

export function displayTerm(term: Pick<DomainTerm, 'key' | 'rateBps' | 'amount' | 'dateValue' | 'intValue' | 'textValue'>): string {
  if (term.rateBps !== null) return formatRate(term.rateBps);
  if (term.amount !== null) return formatMoney(term.amount);
  if (term.dateValue !== null) return formatLongDate(term.dateValue);
  if (term.intValue !== null) {
    if (term.key === 'term_months') return `${term.intValue} months`;
    if (term.key === 'due_day' || term.key === 'autopay_day') return `${ordinal(term.intValue)} of the month`;
    return String(term.intValue);
  }
  return term.textValue ?? '—';
}

export function toTermDto(term: DomainTerm, ledger: Ledger): Term {
  const limit = thresholdFor(term.provenance, 'term', ledger.staleness);
  const age = ageInDays(term.provenance, ledger.today);
  const stale = term.provenance.source === 'manual' && limit !== null && age > limit;
  return {
    id: term.id,
    accountId: term.accountId,
    key: term.key,
    keyLabel: TERM_LABELS[term.key] ?? term.key,
    display: displayTerm(term),
    rateBps: term.rateBps,
    amountCents: term.amount,
    dateValue: term.dateValue,
    intValue: term.intValue,
    textValue: term.textValue,
    label: term.label,
    status: term.status,
    provenance: term.provenance,
    stale,
    staleDays: stale ? age : null,
  };
}

function termValueKey(term: DomainTerm): string {
  return JSON.stringify([term.rateBps, term.amount, term.dateValue, term.intValue, term.textValue]);
}

/** Two or more ACTIVE terms of the same key with different values = a conflict to resolve. */
export function conflictsFor(ledger: Ledger, accountId?: string): Conflict[] {
  const groups = new Map<string, DomainTerm[]>();
  for (const term of ledger.terms) {
    if (term.status !== 'active' || (accountId && term.accountId !== accountId)) continue;
    const key = `${term.accountId}|${term.key}`;
    groups.set(key, [...(groups.get(key) ?? []), term]);
  }
  const conflicts: Conflict[] = [];
  for (const terms of groups.values()) {
    const first = terms[0];
    if (!first || terms.length < 2 || new Set(terms.map(termValueKey)).size < 2) continue;
    const account = ledger.accountsById.get(first.accountId);
    conflicts.push({
      accountId: first.accountId,
      accountLabel: account ? accountLabel(account) : 'Account',
      key: first.key,
      keyLabel: TERM_LABELS[first.key] ?? first.key,
      terms: terms.map((term) => toTermDto(term, ledger)),
    });
  }
  return conflicts;
}

/**
 * The rate to show for a debt. Conflicts win (they must be resolved), then the most specific
 * rate key for the account kind. Unknown when nothing is recorded.
 */
export function rateFigureForAccount(ledger: Ledger, accountId: string, preferredKeys: readonly string[]): RateFigure {
  for (const key of preferredKeys) {
    const active = ledger.terms.filter((term) => term.accountId === accountId && term.key === key && term.status === 'active' && term.rateBps !== null);
    if (active.length === 0) continue;
    if (new Set(active.map((term) => term.rateBps)).size > 1) {
      return {
        status: 'conflict',
        bps: null,
        explanation: `${active.length} sources disagree: ${active.map((term) => `${formatRate(term.rateBps as BasisPoints)} (${term.label ?? term.provenance.source})`).join(' vs ')}. Pick the correct one.`,
        provenance: null,
        staleDays: null,
        label: TERM_LABELS[key] ?? key,
        candidates: active.map((term) => ({ termId: term.id, bps: term.rateBps as BasisPoints, label: term.label, provenance: term.provenance })),
      };
    }
    const term = active[0];
    if (!term) continue;
    const figure = rateFigureFrom({ bps: term.rateBps, provenance: term.provenance, label: term.label ?? TERM_LABELS[key] ?? key, today: ledger.today, thresholds: ledger.staleness });
    if (term.provenance.confidence === 'conditional' || term.provenance.confidence === 'inferred') {
      figure.explanation = term.provenance.evidenceNote ?? 'Not verified against a statement.';
    }
    return figure;
  }
  return rateFigureFrom({ bps: null, provenance: null, unknownReason: 'No rate recorded. Add it from a statement or agreement.', today: ledger.today, thresholds: ledger.staleness });
}

/** Next due date on/after today from next_due_date or due_day terms. */
export function nextDueDate(ledger: Ledger, accountId: string): { date: CalendarDate | null; inferred: boolean } {
  const explicit = ledger.terms.find((term) => term.accountId === accountId && term.key === 'next_due_date' && term.status === 'active' && term.dateValue !== null);
  if (explicit?.dateValue && explicit.dateValue >= ledger.today) return { date: explicit.dateValue, inferred: false };
  const day = ledger.terms.find((term) => term.accountId === accountId && term.key === 'due_day' && term.status === 'active' && term.intValue !== null);
  if (!day?.intValue) return { date: null, inferred: false };
  const { year, month } = parts(ledger.today);
  let candidate = dateInMonth(year, month, day.intValue);
  if (candidate < ledger.today) {
    const next = parts(addMonths(dateInMonth(year, month, 1), 1));
    candidate = dateInMonth(next.year, next.month, day.intValue);
  }
  return { date: candidate, inferred: day.provenance.confidence === 'inferred' };
}

export function dueDayFor(ledger: Ledger, accountId: string): { day: number | null; inferred: boolean } {
  const day = ledger.terms.find((term) => term.accountId === accountId && term.key === 'due_day' && term.status === 'active' && term.intValue !== null);
  if (day?.intValue) return { day: day.intValue, inferred: day.provenance.confidence === 'inferred' };
  const explicit = ledger.terms.find((term) => term.accountId === accountId && term.key === 'next_due_date' && term.dateValue !== null);
  if (explicit?.dateValue) return { day: parts(explicit.dateValue).day, inferred: false };
  return { day: null, inferred: false };
}

export function amountTerm(ledger: Ledger, accountId: string, key: string): Cents | null {
  return ledger.terms.find((term) => term.accountId === accountId && term.key === key && term.status === 'active' && term.amount !== null)?.amount ?? null;
}

/** Parse a term value typed by the user into the right column. */
export function parseTermValue(key: string, value: string): { rateBps?: number; amountCents?: number; dateValue?: CalendarDate; intValue?: number; textValue?: string } {
  const trimmed = value.trim();
  if (RATE_KEYS.has(key)) return { rateBps: parseRate(trimmed) };
  if (MONEY_KEYS.has(key)) return { amountCents: parseMoney(trimmed) };
  if (DATE_KEYS.has(key)) return isCalendarDate(trimmed) ? { dateValue: calendarDate(trimmed) } : { textValue: trimmed };
  if (INT_KEYS.has(key)) {
    if (!/^\d{1,3}$/u.test(trimmed)) throw new RangeError('Enter a whole number.');
    const n = Number.parseInt(trimmed, 10);
    if ((key === 'due_day' || key === 'autopay_day') && (n < 1 || n > 31)) throw new RangeError('Day must be 1–31.');
    return { intValue: n };
  }
  return { textValue: trimmed };
}
