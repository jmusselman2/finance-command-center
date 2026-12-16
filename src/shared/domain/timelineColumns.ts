/**
 * Layout of the 30-day timeline: one bar per day in each direction, on one scale, with labels that
 * never overlap. Everything is in pixels measured from the axis, so the component only draws it.
 */
import { addDays, daysBetween, formatShortDate, type CalendarDate } from '../dates/calendar';
import { formatMoney, maxCents, ratioBasisPoints, sumCents, ZERO_CENTS, type Cents } from '../money/cents';
import type { TimelineEvent } from '../schemas/api';

export const TIMELINE_DAYS = 30;
export const BAR_WIDTH = 16;
export const LABEL_LINE_HEIGHT = 17;
const MIN_LENGTH = 4;
const UNKNOWN_LENGTH = 16;
const LABEL_GAP = 6;
const LABEL_CHAR_WIDTH = 7;
const ROW_TOP = 4;
const ROW_HEIGHT = 36;
const ROWS = [0, 1, 2] as const;

export type Direction = 'in' | 'out';

export interface TimelineBar {
  label: string;
  /** Null when the amount is not known. */
  amount: Cents | null;
  estimated: boolean;
  paid: boolean | null;
  length: number;
}

export interface TimelineColumn {
  date: CalendarDate;
  /** Days from today, 0 to 30. */
  day: number;
  incoming: TimelineBar[];
  outgoing: TimelineBar[];
}

export interface PlacedLabel {
  day: number;
  direction: Direction;
  title: string;
  when: string;
  text: string;
  /** Null when there is no free space. The component then shows the words on hover and focus. */
  row: 0 | 1 | 2 | null;
  side: 'right' | 'left';
}

/** `top` and `bottom` are distances from the axis, in either direction. */
export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const known = (amounts: ReadonlyArray<Cents | null>): Cents[] => amounts.filter((a) => a !== null);

/** Days 0 to 30. Lengths share one scale, where the tallest day reaches maxLength. */
export function timelineColumns(events: readonly TimelineEvent[], today: CalendarDate, maxLength: number): TimelineColumn[] {
  const byDay = new Map<number, { incoming: TimelineEvent[]; outgoing: TimelineEvent[] }>();
  for (const event of events) {
    const day = Math.max(0, daysBetween(today, event.date));
    if (day > TIMELINE_DAYS) continue;
    const group = byDay.get(day) ?? { incoming: [], outgoing: [] };
    (event.kind === 'payday' ? group.incoming : group.outgoing).push(event);
    byDay.set(day, group);
  }
  const totals = [...byDay.values()].flatMap((g) => [g.incoming, g.outgoing].map((list) => sumCents(known(list.map((e) => e.amount)))));
  const tallest = totals.reduce(maxCents, ZERO_CENTS);

  const bar = (event: TimelineEvent): TimelineBar => ({
    label: event.label,
    amount: event.amount,
    estimated: event.approximate,
    paid: event.paid,
    length: event.amount === null ? UNKNOWN_LENGTH : Math.max(MIN_LENGTH, Math.round(((ratioBasisPoints(event.amount, tallest) ?? 0) * maxLength) / 10000)),
  });
  return [...byDay.entries()]
    .sort(([a], [b]) => a - b)
    .map(([day, group]) => ({ date: addDays(today, day), day, incoming: group.incoming.map(bar), outgoing: group.outgoing.map(bar) }));
}

export function barsOf(column: TimelineColumn, direction: Direction): TimelineBar[] {
  return direction === 'in' ? column.incoming : column.outgoing;
}

export function barLeft(day: number, width: number): number {
  return (day * (width - BAR_WIDTH)) / TIMELINE_DAYS;
}

export function barBox(column: TimelineColumn, direction: Direction, width: number): Box {
  const left = barLeft(column.day, width);
  return { left, right: left + BAR_WIDTH, top: 0, bottom: barsOf(column, direction).reduce((sum, b) => sum + b.length, 0) };
}

/** The second line of a label. */
export function labelDetail(label: Pick<PlacedLabel, 'when' | 'text'>): string {
  return `${label.when}, ${label.text}`;
}

export function labelBox(label: PlacedLabel, width: number): Box {
  const textWidth = Math.max(label.title.length, labelDetail(label).length) * LABEL_CHAR_WIDTH;
  const bar = barLeft(label.day, width);
  const left = label.side === 'right' ? bar + BAR_WIDTH + LABEL_GAP : bar - LABEL_GAP - textWidth;
  const top = ROW_TOP + (label.row ?? 0) * ROW_HEIGHT;
  return { left, right: left + textWidth, top, bottom: top + LABEL_LINE_HEIGHT * 2 };
}

function labelTitle(bars: readonly TimelineBar[]): string {
  const [first, second] = bars;
  if (!first) return '';
  if (!second) return first.label;
  if (bars.every((b) => b.label === first.label)) return `${first.label}, ${bars.length} items`;
  if (bars.length === 2) return `${first.label}, ${second.label}`;
  const largest = bars.reduce((best, b) => ((b.amount ?? -1) > (best.amount ?? -1) ? b : best), first);
  return `${largest.label} and ${bars.length - 1} more`;
}

function labelText(bars: readonly TimelineBar[], direction: Direction): string {
  const amounts = known(bars.map((b) => b.amount));
  if (amounts.length === 0) return 'Unknown';
  // Paychecks are estimates too, but a decision from the first design review leaves out the "~".
  const sign = direction === 'in' ? '+' : bars.some((b) => b.estimated) ? '~' : '';
  const sum = `${sign}${formatMoney(sumCents(amounts))}`;
  if (bars.some((bar) => bar.paid === null)) return `${sum}${amounts.length < bars.length ? ' plus unknown' : ''}, payment uncertain`;
  if (amounts.length < bars.length) return `${sum} plus unknown`;
  const paid = bars.filter((b) => b.paid);
  if (paid.length === bars.length) return `${sum}, paid`;
  if (paid.length === 0) return sum;
  const due = known(bars.filter((b) => !b.paid).map((b) => b.amount));
  return `${sign}${formatMoney(sumCents(due))} due, ${formatMoney(sumCents(known(paid.map((b) => b.amount))))} paid`;
}

const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** One label per day and direction, left to right. Each takes the first free row, right of its bar or else left. */
export function placeLabels(columns: readonly TimelineColumn[], width: number): PlacedLabel[] {
  const result: PlacedLabel[] = [];
  for (const direction of ['in', 'out'] as const) {
    const taken = columns.map((column) => barBox(column, direction, width));
    for (const column of columns) {
      const bars = barsOf(column, direction);
      if (bars.length === 0) continue;
      const label: PlacedLabel = { day: column.day, direction, title: labelTitle(bars), when: formatShortDate(column.date), text: labelText(bars, direction), row: null, side: 'right' };
      const spot = (['right', 'left'] as const)
        .flatMap((side) => ROWS.map((row): PlacedLabel => ({ ...label, side, row })))
        .find((candidate) => {
          const box = labelBox(candidate, width);
          return box.left >= 0 && box.right <= width && !taken.some((other) => overlaps(box, other));
        });
      if (spot) taken.push(labelBox(spot, width));
      result.push(spot ?? label);
    }
  }
  return result;
}
