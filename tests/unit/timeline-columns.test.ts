import { describe, expect, it } from 'vitest';
import { addDays, calendarDate } from '@shared/dates/calendar';
import { barBox, labelBox, placeLabels, timelineColumns, type Box } from '@shared/domain/timelineColumns';
import { cents } from '@shared/money/cents';
import type { TimelineEvent } from '@shared/schemas/api';

const today = calendarDate('2026-12-14');
const MAX = 82;

function event(date: string, label: string, amount: number | null, overrides: Partial<TimelineEvent> = {}): TimelineEvent {
  return { date: calendarDate(date), kind: 'bill', label, amount: amount === null ? null : cents(amount), approximate: false, paid: false, ...overrides };
}
const payday = (date: string) => event(date, 'Payday', 247432, { kind: 'payday', approximate: true });

const demo = [
  event('2026-12-15', 'Auto loan', 52000),
  payday('2026-12-18'),
  event('2026-12-18', 'Electric', 7500, { approximate: true }),
  event('2026-12-22', 'Quill Invest Quill Card payment', 148048),
  payday('2027-01-01'),
  event('2027-01-01', 'Giving: Grace Fellowship', 12500),
  event('2027-01-01', 'Giving: Grace Fellowship', 17500),
  event('2027-01-02', 'Giving: Grace Fellowship', 10000),
  event('2027-01-03', 'Arcadia Card Arcadia Rewards payment', 75000),
  event('2027-01-03', 'Rent', 165000, { approximate: true }),
  event('2027-01-05', 'Personal loan', 38814),
  event('2027-01-12', 'Internet', 5500),
];

const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const firstLabel = (events: readonly TimelineEvent[]) => placeLabels(timelineColumns(events, today, MAX), 1168)[0];

describe('timeline columns', () => {
  it('stacks same-day bills and draws both directions on one scale', () => {
    const columns = timelineColumns([payday('2026-12-18'), event('2026-12-20', 'Card', 75000), event('2026-12-20', 'Rent', 165000)], today, MAX);
    expect(columns.map((c) => c.day)).toEqual([4, 6]);
    expect(columns[0]?.incoming.map((b) => b.length)).toEqual([82]);
    expect(columns[1]?.outgoing.map((b) => b.length)).toEqual([25, 55]);
  });
  it('keeps small bars visible', () => {
    const columns = timelineColumns([payday('2026-12-18'), event('2026-12-20', 'Internet', 5500)], today, MAX);
    expect(columns[1]?.outgoing[0]?.length).toBe(4);
  });
  it('draws a missing amount as a fixed stub, even when every amount is missing', () => {
    const columns = timelineColumns([event('2026-12-18', 'A', null), event('2026-12-20', 'B', null)], today, MAX);
    expect(columns.flatMap((c) => c.outgoing.map((b) => b.length))).toEqual([16, 16]);
  });
  it('handles amounts that are all zero', () => {
    expect(timelineColumns([event('2026-12-18', 'A', 0)], today, MAX)[0]?.outgoing[0]?.length).toBe(4);
  });
  it('marks estimates, including paychecks, and paid items', () => {
    const columns = timelineColumns([payday('2026-12-18'), event('2026-12-20', 'Rent', 100, { paid: true })], today, MAX);
    expect(columns[0]?.incoming[0]).toMatchObject({ estimated: true, paid: false });
    expect(columns[1]?.outgoing[0]).toMatchObject({ estimated: false, paid: true });
  });
  it('puts overdue items on today, and drops anything past 30 days', () => {
    const columns = timelineColumns([event('2026-12-10', 'Late', 100), event('2027-01-13', 'Last day', 100), event('2027-01-14', 'Too far', 100)], today, MAX);
    expect(columns.map((c) => [c.day, c.date])).toEqual([[0, '2026-12-14'], [30, '2027-01-13']]);
  });
  it('has no columns without events', () => {
    expect(timelineColumns([], today, MAX)).toEqual([]);
    expect(placeLabels([], 1168)).toEqual([]);
  });
});

describe('timeline labels', () => {
  it('names one item, with its date and amount', () => {
    expect(firstLabel([event('2026-12-18', 'Electric', 7500, { approximate: true })])).toMatchObject({ title: 'Electric', when: 'Dec 18', text: '~$75.00' });
  });
  it('names two items, or counts two alike', () => {
    expect(firstLabel([event('2026-12-20', 'Arcadia Rewards payment', 75000), event('2026-12-20', 'Rent', 165000, { approximate: true })])).toMatchObject({ title: 'Arcadia Rewards payment, Rent', text: '~$2,400.00' });
    expect(firstLabel([event('2026-12-20', 'Giving', 12500), event('2026-12-20', 'Giving', 17500)])).toMatchObject({ title: 'Giving, 2 items', text: '$300.00' });
  });
  it('names the largest of three or more', () => {
    expect(firstLabel([event('2026-12-20', 'Internet', 5500), event('2026-12-20', 'Rent', 165000), event('2026-12-20', 'Water', 4000)])).toMatchObject({ title: 'Rent and 2 more', text: '$1,745.00' });
  });
  it('never hides a missing amount inside a sum', () => {
    expect(firstLabel([event('2026-12-20', 'Card', null)])).toMatchObject({ text: 'Unknown' });
    expect(firstLabel([event('2026-12-20', 'Card', null), event('2026-12-20', 'Rent', 75000)])).toMatchObject({ text: '$750.00 plus unknown' });
  });
  it('shows a paycheck as money in, without an approximate sign', () => {
    expect(firstLabel([payday('2026-12-18')])).toMatchObject({ direction: 'in', title: 'Payday', text: '+$2,474.32' });
  });
  it('says when an item is paid', () => {
    expect(firstLabel([event('2026-12-20', 'Internet', 5500, { paid: true })])).toMatchObject({ text: '$55.00, paid' });
    // Only what is still due is due.
    expect(firstLabel([event('2026-12-20', 'Rent', 100000, { paid: true }), event('2026-12-20', 'Internet', 5000)])).toMatchObject({ text: '$50.00 due, $1,000.00 paid' });
  });

  it.each([760, 1014, 1168])('never overlaps another label or a bar at %ipx', (width) => {
    const columns = timelineColumns(demo, today, MAX);
    const labels = placeLabels(columns, width);
    expect(labels).toHaveLength(10); // 2 paychecks and 8 days with bills
    const placed = labels.flatMap((l) => (l.row === null ? [] : [{ label: l, box: labelBox(l, width) }]));
    expect(placed.length).toBeGreaterThan(4);
    for (const [i, a] of placed.entries()) {
      expect(a.box.left).toBeGreaterThanOrEqual(0);
      expect(a.box.right).toBeLessThanOrEqual(width);
      for (const b of placed.slice(i + 1)) expect(a.label.direction === b.label.direction && overlaps(a.box, b.box), `${a.label.title} / ${b.label.title}`).toBe(false);
      for (const column of columns) expect(overlaps(a.box, barBox(column, a.label.direction, width)), `${a.label.title} / bar on day ${column.day}`).toBe(false);
    }
  });
  it('gives up after three rows instead of overlapping', () => {
    const crowded = Array.from({ length: 8 }, (_, i) => event(addDays(today, 10 + i), `A fairly long bill name ${i}`, 10000));
    // The paycheck sets the scale, so the bills are short and all three rows start out free.
    const rows = placeLabels(timelineColumns([payday('2026-12-18'), ...crowded], today, MAX), 760)
      .filter((l) => l.direction === 'out')
      .map((l) => l.row);
    expect(rows).toContain(null);
    expect(rows.filter((r) => r !== null).length).toBeGreaterThanOrEqual(3);
  });
});
