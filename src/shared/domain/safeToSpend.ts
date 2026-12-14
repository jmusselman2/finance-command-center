/**
 * Safe to spend until next payday =
 *     cash in the safe-to-spend accounts (default: main checking + main savings)
 *   − bills and transfers due before the next paycheck that are not yet paid
 *   − sinking-fund reserves accrued to date (money already set aside in these accounts)
 *   − the part of the emergency-reserve target NOT already held in dedicated reserve accounts
 *
 * Any unknown input makes the result unknown (never a guess presented as a number).
 */
import { daysBetween, formatShortDate, type CalendarDate } from '../dates/calendar';
import { cents, maxCents, negCents, subCents, sumCents, type Cents } from '../money/cents';
import type { Figure } from '../schemas/primitives';
import { derivedFigure, unknownFigure } from './provenance';

export interface SafeToSpendInput {
  today: CalendarDate;
  nextPayday: CalendarDate | null;
  pool: ReadonlyArray<{ label: string; figure: Figure }>;
  obligations: ReadonlyArray<{ label: string; date: CalendarDate; amount: Cents; approximate: boolean }>;
  sinkingReserves: ReadonlyArray<{ label: string; accrued: Cents }>;
  emergencyTarget: Cents | null;
  /** Known balances of dedicated reserve accounts (never crypto, never the pool accounts). */
  emergencyHeldElsewhere: ReadonlyArray<{ label: string; figure: Figure }>;
}

export interface SafeToSpendLine {
  label: string;
  detail: string | null;
  amount: Cents;
  kind: 'cash' | 'obligation' | 'reserve' | 'emergency' | 'result';
}

export interface SafeToSpendResult {
  figure: Figure;
  lines: SafeToSpendLine[];
  nextPayday: CalendarDate | null;
  daysUntilPayday: number | null;
}

export function computeSafeToSpend(input: SafeToSpendInput): SafeToSpendResult {
  const lines: SafeToSpendLine[] = [];
  if (input.nextPayday === null) {
    return {
      figure: unknownFigure('Next payday is unknown: no recognised paycheck deposits yet.'),
      lines,
      nextPayday: null,
      daysUntilPayday: null,
    };
  }
  const unknownPool = input.pool.filter((p) => p.figure.cents === null);
  for (const p of input.pool) {
    if (p.figure.cents !== null) lines.push({ label: p.label, detail: null, amount: p.figure.cents, kind: 'cash' });
  }
  const cash = sumCents(input.pool.flatMap((p) => (p.figure.cents === null ? [] : [p.figure.cents])));

  for (const o of input.obligations) {
    lines.push({
      label: o.label,
      detail: `${o.approximate ? 'About, due ' : 'Due '}${formatShortDate(o.date)}`,
      amount: negCents(o.amount),
      kind: 'obligation',
    });
  }
  const obligations = sumCents(input.obligations.map((o) => o.amount));

  for (const r of input.sinkingReserves) {
    if (r.accrued > 0) lines.push({ label: `${r.label} reserve`, detail: 'Accrued to date', amount: negCents(r.accrued), kind: 'reserve' });
  }
  const reserves = sumCents(input.sinkingReserves.map((r) => r.accrued));

  let emergencyWithheld = cents(0);
  const heldUnknown = input.emergencyHeldElsewhere.some((h) => h.figure.cents === null);
  if (input.emergencyTarget !== null) {
    const held = sumCents(input.emergencyHeldElsewhere.flatMap((h) => (h.figure.cents === null ? [] : [h.figure.cents])));
    emergencyWithheld = maxCents(cents(0), subCents(input.emergencyTarget, held));
    lines.push({
      label: 'Emergency reserve',
      detail:
        held > 0
          ? `Target minus ${input.emergencyHeldElsewhere.map((h) => h.label).join(' + ')}`
          : 'Target not held in a separate reserve account',
      amount: negCents(emergencyWithheld),
      kind: 'emergency',
    });
  }

  const result = subCents(subCents(subCents(cash, obligations), reserves), emergencyWithheld);
  lines.push({ label: 'Safe to spend', detail: null, amount: result, kind: 'result' });
  const daysUntilPayday = daysBetween(input.today, input.nextPayday);

  const components = [...input.pool.map((p) => p.figure), ...input.emergencyHeldElsewhere.map((h) => h.figure)];
  if (unknownPool.length > 0) {
    return {
      figure: unknownFigure(`Balance unknown for ${unknownPool.map((p) => p.label).join(', ')}.`),
      lines,
      nextPayday: input.nextPayday,
      daysUntilPayday,
    };
  }
  if (input.emergencyTarget === null) {
    return {
      figure: unknownFigure('Emergency reserve target is unknown (needs essential-expense history).'),
      lines,
      nextPayday: input.nextPayday,
      daysUntilPayday,
    };
  }
  if (heldUnknown) {
    return {
      figure: unknownFigure('A reserve account balance is unknown, so the amount to hold back is unknown.'),
      lines,
      nextPayday: input.nextPayday,
      daysUntilPayday,
    };
  }
  return {
    figure: derivedFigure(result, components, input.today, 'Cash minus bills due before payday, sinking-fund reserves and the unfunded emergency reserve.'),
    lines,
    nextPayday: input.nextPayday,
    daysUntilPayday,
  };
}
