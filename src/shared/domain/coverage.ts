/**
 * Which dates the transactions actually cover. Without this, a month nobody has data for looks
 * exactly like a month with no spending.
 *
 * Display rule: complete → show everything; partial → amounts with their limit, but no pace,
 * comparison or verdict; none → unknown.
 */
import { addDays, daysBetween, formatLongDate, formatShortDate, maxDate, minDate, parts, type CalendarDate } from '../dates/calendar';

/** A stretch of days, both ends inclusive. */
export interface DateSpan {
  from: CalendarDate;
  through: CalendarDate;
}

/** One account's transactions are known from `from` to `through`, except on the days in `gaps`. */
export interface AccountWindow extends DateSpan {
  accountId: string;
  label: string;
  /** Days no sync or import covers, in order. They lie strictly between `from` and `through`. */
  gaps?: readonly DateSpan[];
  /** The account was opened when its data starts, so earlier periods aren't missing anything. */
  nothingEarlier?: boolean;
  /** The account is closed, so later periods aren't missing anything. */
  nothingLater?: boolean;
}

export type CoverageStatus = 'complete' | 'partial' | 'none';

export interface RangeCoverage {
  status: CoverageStatus;
  /** First and last covered day inside the range. Null when nothing is covered. */
  from: CalendarDate | null;
  through: CalendarDate | null;
  /** Stretches between `from` and `through` that no account covers. */
  gaps: DateSpan[];
  /** Accounts that have data, but not for the whole range. */
  missing: string[];
  /** Why the range isn't complete, ready to show. Null when it is. */
  note: string | null;
}

/**
 * Transactions that reach within this many days of today count as current (the normal wait between
 * syncs). Separate from the balance staleness setting: a month-old balance is still roughly right,
 * but a month of missing transactions would read as a month of no spending.
 */
export const TRANSACTION_GRACE_DAYS = 3;

export interface CoverageOptions {
  today: CalendarDate;
  /** A window ending this many days before today still counts as current (normal gap between syncs). */
  graceDays: number;
}

export function formatCoveredSpan(from: CalendarDate, through: CalendarDate): string {
  return parts(from).year === parts(through).year ? `${formatShortDate(from)} – ${formatLongDate(through)}` : `${formatLongDate(from)} – ${formatLongDate(through)}`;
}

const formatSpan = (span: DateSpan): string => (span.from === span.through ? formatLongDate(span.from) : formatCoveredSpan(span.from, span.through));

/** In order, with touching and overlapping stretches joined. */
export function mergeSpans(spans: readonly DateSpan[]): DateSpan[] {
  const merged: DateSpan[] = [];
  for (const span of [...spans].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))) {
    const previous = merged[merged.length - 1];
    if (previous && span.from <= addDays(previous.through, 1)) previous.through = maxDate(previous.through, span.through);
    else merged.push({ from: span.from, through: span.through });
  }
  return merged;
}

/** The stretches of `range` that the merged spans leave out. */
function uncovered(merged: readonly DateSpan[], range: DateSpan): DateSpan[] {
  const result: DateSpan[] = [];
  let next = range.from;
  for (const span of merged) {
    if (span.from > next) result.push({ from: next, through: addDays(span.from, -1) });
    next = addDays(span.through, 1);
  }
  if (next <= range.through) result.push({ from: next, through: range.through });
  return result;
}

const clip = (spans: readonly DateSpan[], range: DateSpan): DateSpan[] =>
  spans.map((s) => ({ from: maxDate(s.from, range.from), through: minDate(s.through, range.through) })).filter((s) => s.from <= s.through);

/** The outer dates of some covered stretches, and the gaps between them. Null when there are none. */
export function windowFromSpans(spans: readonly DateSpan[]): (DateSpan & { gaps: DateSpan[] }) | null {
  const merged = mergeSpans(spans);
  const first = merged[0];
  const last = merged[merged.length - 1];
  if (!first || !last) return null;
  const outer = { from: first.from, through: last.through };
  return { ...outer, gaps: uncovered(merged, outer) };
}

/** The opposite of `windowFromSpans`: the stretches a window does cover. */
export function coveredSpans(window: DateSpan & Pick<AccountWindow, 'gaps'>): DateSpan[] {
  return uncovered(window.gaps ?? [], window);
}

/** How many days of `range` fall in the window's gaps. */
export function gapDays(window: Pick<AccountWindow, 'gaps'>, range: DateSpan): number {
  return clip(window.gaps ?? [], range).reduce((days, gap) => days + daysBetween(gap.from, gap.through) + 1, 0);
}

function listed(labels: readonly string[]): string {
  if (labels.length <= 2) return labels.join(' and ');
  return `${labels.slice(0, 2).join(', ')} and ${labels.length - 2} more`;
}

/** The last day a window can vouch for: today, if it is recent enough to be current. */
export function effectiveThrough(window: AccountWindow, options: CoverageOptions): CalendarDate {
  return daysBetween(window.through, options.today) <= options.graceDays ? maxDate(options.today, window.through) : window.through;
}

/** How well the windows cover start…end (inclusive). Days after today are ignored. */
export function rangeCoverage(windows: readonly AccountWindow[], start: CalendarDate, end: CalendarDate, options: CoverageOptions): RangeCoverage {
  const nothing = (note: string): RangeCoverage => ({ status: 'none', from: null, through: null, gaps: [], missing: [], note });
  if (windows.length === 0) return nothing('No transactions have been linked or imported yet.');
  if (start > options.today) return nothing('This period hasn’t started yet.');
  const range = { from: start, through: minDate(end, options.today) };
  const entries = windows.map((window) => {
    const current = { ...window, through: effectiveThrough(window, options) };
    const spans = clip(coveredSpans(current), range);
    // Days before a new account opened, or after an old one closed, aren't missing anything.
    const missing = uncovered(spans, range).flatMap((s) => {
      const from = window.nothingEarlier ? maxDate(s.from, current.from) : s.from;
      const through = window.nothingLater ? minDate(s.through, current.through) : s.through;
      return from <= through ? [{ from, through }] : [];
    });
    return { label: window.label, spans, missing, gaps: clip(current.gaps ?? [], range) };
  });
  const shared = windowFromSpans(entries.flatMap((e) => e.spans));
  if (!shared) {
    const all = mergeSpans(windows.flatMap(coveredSpans));
    const outer = windowFromSpans(all);
    const covers = all.length <= 2 ? all.map(formatSpan).join(' and ') : outer ? `${formatSpan(outer)}, with gaps` : '';
    return nothing(`No data for this period. Transactions cover ${covers}.`);
  }
  const { from, through, gaps } = shared;
  const short = entries.filter((e) => e.missing.length > 0);
  const missing = short.map((e) => e.label);
  if (missing.length === 0) return { status: 'complete', from, through, gaps, missing, note: null };
  const outside = from > range.from || through < range.through ? `Covers ${formatSpan({ from, through })} only.` : null;
  const inside = gaps.length > 0 ? `No data for ${listed(gaps.map(formatSpan))}.` : null;
  const accounts = `Incomplete for ${listed(short.map((e) => (e.gaps.length > 0 && gaps.length === 0 ? `${e.label} (no data ${listed(e.gaps.map(formatSpan))})` : e.label)))}.`;
  const note = [outside, inside, missing.length < windows.length ? accounts : null].filter((x) => x !== null).join(' ');
  return { status: 'partial', from, through, gaps, missing, note: note || accounts };
}

/** How many days a window covers, leaving out its gaps. */
export function coveredDays(window: DateSpan & Pick<AccountWindow, 'gaps'>): number {
  return coveredSpans(window).reduce((days, s) => days + daysBetween(s.from, s.through) + 1, 0);
}

/**
 * Put the window of the manual copy an account replaced in front of its own. The copy's rows only
 * count until the account's own data starts, and any days between the two stay visible as a gap.
 */
export function joinWindows(current: AccountWindow, replaced: AccountWindow | undefined): AccountWindow {
  if (!replaced || replaced.from >= current.from) return current;
  const earlier = clip(coveredSpans(replaced), { from: replaced.from, through: addDays(current.from, -1) });
  const joined = windowFromSpans([...earlier, ...coveredSpans(current)]);
  // Either side starting at its opening date means the joined history does too: it starts no later.
  return joined ? { ...current, ...joined, nothingEarlier: replaced.nothingEarlier === true || current.nothingEarlier === true } : current;
}
