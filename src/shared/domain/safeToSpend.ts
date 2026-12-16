/**
 * Safe to spend until next payday =
 *     cash in the safe-to-spend accounts (default: main checking + main savings)
 *   − bills and transfers due before the next paycheck that are not known to be paid
 *   − planned sinking-fund set-asides to date
 *
 * The gap to the emergency-reserve target is reported beside it, never subtracted: a negative
 * headline has to mean "not enough cash", not "savings below target".
 *
 * Any unknown input makes the result unknown (never a guess presented as a number). Old cash still
 * gives a number, dated by the oldest balance, with a caveat: spending since then isn't in it, and
 * bills nobody can confirm as paid are still subtracted, so it errs low rather than high.
 */
import { daysBetween, formatShortDate, minDate, type CalendarDate } from '../dates/calendar';
import { cents, maxCents, negCents, subCents, sumCents, type Cents } from '../money/cents';
import type { Figure } from '../schemas/primitives';
import { derivedFigure, unknownFigure } from './provenance';

export const ESTIMATED_PREFIX = 'About, ';

export interface SafeToSpendInput {
  today: CalendarDate;
  nextPayday: CalendarDate | null;
  pool: ReadonlyArray<{ label: string; figure: Figure }>;
  /** Why the cash accounts' transactions don't reach today. Null when they do. */
  transactionsGap: string | null;
  /** `paid: null` = there is no data to tell. */
  obligations: ReadonlyArray<{ label: string; date: CalendarDate; amount: Cents; approximate: boolean; paid: false | null }>;
  sinkingReserves: ReadonlyArray<{ label: string; accrued: Cents }>;
  emergency: {
    target: Cents | null;
    /** Known balances of dedicated reserve accounts (never crypto, never the pool accounts). */
    heldElsewhere: ReadonlyArray<{ label: string; figure: Figure }>;
  } | null;
}

export interface SafeToSpendLine {
  label: string;
  detail: string | null;
  amount: Cents;
  kind: 'cash' | 'obligation' | 'reserve' | 'result';
}

/** Progress toward the emergency-reserve target. `gap` is null when an input is unknown. */
export interface ReserveGap {
  target: Cents | null;
  held: Cents | null;
  gap: Cents | null;
}

export interface SafeToSpendResult {
  figure: Figure;
  lines: SafeToSpendLine[];
  nextPayday: CalendarDate | null;
  daysUntilPayday: number | null;
  /** Oldest cash balance used. */
  cashAsOf: CalendarDate | null;
  /** What the figure can't account for because the data is old. Null when it is current. */
  caveat: string | null;
  reserve: ReserveGap | null;
}

function reserveGap(emergency: SafeToSpendInput['emergency']): ReserveGap | null {
  if (emergency === null) return null;
  const balances = emergency.heldElsewhere.map((h) => h.figure.cents);
  const held = balances.some((b) => b === null) ? null : sumCents(balances.flatMap((b) => (b === null ? [] : [b])));
  const gap = emergency.target === null || held === null ? null : maxCents(cents(0), subCents(emergency.target, held));
  return { target: emergency.target, held, gap };
}

export function computeSafeToSpend(input: SafeToSpendInput): SafeToSpendResult {
  const reserve = reserveGap(input.emergency);
  if (input.nextPayday === null) {
    return { figure: unknownFigure('Next payday is unknown: no recognised paycheck deposits yet.'), lines: [], nextPayday: null, daysUntilPayday: null, cashAsOf: null, caveat: null, reserve };
  }
  const lines: SafeToSpendLine[] = [];
  for (const p of input.pool) {
    if (p.figure.cents !== null) lines.push({ label: p.label, detail: p.figure.provenance ? `As of ${formatShortDate(p.figure.provenance.asOf)}` : null, amount: p.figure.cents, kind: 'cash' });
  }
  for (const o of input.obligations) {
    const due = `${o.approximate ? ESTIMATED_PREFIX + 'due ' : 'Due '}${formatShortDate(o.date)}`;
    lines.push({ label: o.label, detail: o.paid === null ? `${due}. Can’t tell if it’s paid` : due, amount: negCents(o.amount), kind: 'obligation' });
  }
  for (const r of input.sinkingReserves) {
    if (r.accrued > 0) lines.push({ label: `${r.label} set-aside`, detail: 'Planned amount to date', amount: negCents(r.accrued), kind: 'reserve' });
  }
  const dates = input.pool.flatMap((p) => (p.figure.provenance && p.figure.cents !== null ? [p.figure.provenance.asOf] : []));
  const cashAsOf = dates.length > 0 ? dates.reduce(minDate) : null;
  // Each balance is judged by its own staleness setting (linked or manual), already applied to its figure.
  const pastSetting = input.pool.some((p) => p.figure.status === 'stale');
  const cashNote =
    cashAsOf === null || cashAsOf >= input.today
      ? null
      : `Cash as of ${formatShortDate(cashAsOf)}${pastSetting ? ', older than the staleness setting' : ''}. Spending since then isn’t included.`;
  const caveats = [cashNote, input.transactionsGap === null ? null : `Can’t tell which bills are already paid, so they are subtracted. ${input.transactionsGap}`].filter((c) => c !== null);
  const base = { lines, nextPayday: input.nextPayday, daysUntilPayday: daysBetween(input.today, input.nextPayday), cashAsOf, caveat: caveats.length > 0 ? caveats.join(' ') : null, reserve };

  if (input.pool.length === 0) return { ...base, figure: unknownFigure('No account is marked as Safe to spend.') };
  const unknownPool = input.pool.filter((p) => p.figure.cents === null);
  if (unknownPool.length > 0) return { ...base, figure: unknownFigure(`Balance unknown for ${unknownPool.map((p) => p.label).join(', ')}.`) };

  const result = sumCents(lines.map((line) => line.amount));
  const figure = derivedFigure(result, input.pool.map((p) => p.figure), input.today, 'Cash minus bills due before payday and planned sinking-fund set-asides.');
  return { ...base, figure, lines: [...lines, { label: 'Safe to spend', detail: null, amount: result, kind: 'result' }] };
}
