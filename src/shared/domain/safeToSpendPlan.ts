/**
 * What the safe-to-spend block shows, decided from the server's calculation. The amounts are never
 * recomputed here: cash minus everything held back already equals the server's result.
 */
import { formatShortDate, formatWeekdayLong } from '../dates/calendar';
import { absCents, formatMoney, negCents, ratioBasisPoints, sumCents, type Cents } from '../money/cents';
import type { SafeToSpend } from '../schemas/api';
import { certaintyOf, type Certainty } from './certainty';
import { ESTIMATED_PREFIX } from './safeToSpend';

/** A bill or reserve taken out of the cash. `amount` is positive. */
export interface HeldLine {
  label: string;
  detail: string | null;
  amount: Cents;
  /** The bill's amount is only known approximately. */
  estimated: boolean;
}

export interface HeldList {
  /** The largest, for display. */
  lines: HeldLine[];
  /** Smaller lines left out of `lines`, and their sum. */
  moreCount: number;
  moreTotal: Cents;
  moreEstimated: boolean;
  /** Every line, for the explanation. */
  all: HeldLine[];
}

interface Doubt {
  /** Certainty of the available amount, including any estimated bills. */
  certainty: Certainty;
  /** Why it isn't known better, in words. */
  doubt: string | null;
}

export type SafeToSpendPlan =
  | { kind: 'unknown'; heading: string; reason: string; held: HeldList }
  | ({ kind: 'short'; heading: string; amount: Cents; note: string; heldTotal: Cents; held: HeldList } & Doubt)
  | ({ kind: 'open'; heading: string; amount: Cents; source: string } & Doubt)
  | ({ kind: 'split'; heading: string; amount: Cents; source: string; heldTotal: Cents; safeShareBps: number; sideBySide: boolean; held: HeldList } & Doubt);

const MAX_HELD_LINES = 5;

// Side by side, the amount and the held-back list each need a minimum width (measured in the design).
const SIDE_BY_SIDE_MIN_BPS = 5500;
const SIDE_BY_SIDE_MAX_BPS = 8000;
const SIDE_BY_SIDE_MAX_LENGTH = '$100,000.00'.length;

/** A weekday is only clear within the coming week. */
function untilPaycheck(input: SafeToSpend): string {
  if (input.nextPayday === null || input.daysUntilPayday === null) return '';
  if (input.daysUntilPayday <= 0) return ' until today’s paycheck';
  if (input.daysUntilPayday < 7) return ` until ${formatWeekdayLong(input.nextPayday)}’s paycheck`;
  return ` until the ${formatShortDate(input.nextPayday)} paycheck`;
}

function heldList(all: readonly HeldLine[]): HeldList {
  const sorted = [...all].sort((a, b) => (a.amount < b.amount ? 1 : a.amount > b.amount ? -1 : 0));
  const more = sorted.slice(MAX_HELD_LINES);
  return { lines: sorted.slice(0, MAX_HELD_LINES), moreCount: more.length, moreTotal: sumCents(more.map((l) => l.amount)), moreEstimated: more.some((l) => l.estimated), all: sorted };
}

function sourceSentence(cash: Cents, accounts: readonly string[]): string {
  const where = accounts.length > 2 ? `${accounts.length} accounts` : accounts.join(' and ');
  return `From ${formatMoney(cash)} in ${where}.`;
}

function shortNote(cash: Cents, amount: Cents, heldTotal: Cents): string {
  if (cash < 0) return `Your accounts are overdrawn by ${formatMoney(absCents(cash))}.`;
  if (heldTotal === 0) return 'There is no cash in your accounts.';
  if (amount === 0) return 'Bills and reserves use all of your cash.';
  return `Bills and reserves are ${formatMoney(absCents(amount))} more than your cash.`;
}

function heldLines(input: SafeToSpend): HeldLine[] {
  return input.lines
    .filter((l) => (l.kind === 'obligation' || l.kind === 'reserve') && l.amount !== 0)
    .map((l) => ({ label: l.label, detail: l.detail, amount: negCents(l.amount), estimated: l.detail?.startsWith(ESTIMATED_PREFIX) ?? false }));
}

/** The server's certainty covers the balances. Bills can be estimates too, and a result computed from an estimate is one. */
function doubtAbout(input: SafeToSpend, held: readonly HeldLine[]): Doubt {
  const certainty = certaintyOf(input.figure);
  if (certainty === 'stale') return { certainty, doubt: 'Uses a stale balance.' };
  if (certainty === 'inferred') return { certainty, doubt: 'Uses an inferred balance.' };
  if (held.some((l) => l.estimated)) return { certainty: 'inferred', doubt: 'Includes estimated bills.' };
  return { certainty, doubt: null };
}

export function safeToSpendPlan(input: SafeToSpend): SafeToSpendPlan {
  const until = untilPaycheck(input);
  const heading = `Safe to spend${until}`;
  const cashLines = input.lines.filter((l) => l.kind === 'cash');
  const amount = input.figure.cents;
  const unknownReason =
    input.figure.status === 'unknown' || amount === null
      ? (input.figure.explanation ?? 'Not known yet.')
      : // The server then subtracts the bills from nothing, which looks like a shortfall.
        cashLines.length === 0
        ? 'No account counts toward Safe to spend. Choose one in Accounts & Sync.'
        : null;
  if (unknownReason !== null || amount === null) {
    return { kind: 'unknown', heading, reason: unknownReason ?? 'Not known yet.', held: heldList(heldLines(input)) };
  }

  const held = heldLines(input);
  const cash = sumCents(cashLines.map((l) => l.amount));
  const heldTotal = sumCents(held.map((l) => l.amount));
  const doubt = doubtAbout(input, held);
  if (amount <= 0) {
    return { kind: 'short', heading: `Nothing is safe to spend${until}`, amount, note: shortNote(cash, amount, heldTotal), heldTotal, held: heldList(held), ...doubt };
  }

  const source = sourceSentence(
    cash,
    cashLines.map((l) => l.label),
  );
  if (heldTotal === 0) return { kind: 'open', heading, amount, source, ...doubt };

  const safeShareBps = ratioBasisPoints(amount, cash) ?? 0;
  const sideBySide = safeShareBps >= SIDE_BY_SIDE_MIN_BPS && safeShareBps <= SIDE_BY_SIDE_MAX_BPS && formatMoney(amount).length <= SIDE_BY_SIDE_MAX_LENGTH;
  return { kind: 'split', heading, amount, source, heldTotal, safeShareBps, sideBySide, held: heldList(held), ...doubt };
}
