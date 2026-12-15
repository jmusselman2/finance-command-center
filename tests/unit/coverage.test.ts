import { describe, expect, it } from 'vitest';
import { calendarDate as d } from '@shared/dates/calendar';
import { coveredDays, joinWindows, rangeCoverage, windowFromSpans, type AccountWindow } from '@shared/domain/coverage';

const options = { today: d('2026-12-13'), graceDays: 3 };
const win = (label: string, from: string, through: string): AccountWindow => ({ accountId: label, label, from: d(from), through: d(through) });
const spans = (label: string, ...ranges: Array<[string, string]>): AccountWindow => ({ accountId: label, label, ...windowFromSpans(ranges.map(([from, through]) => ({ from: d(from), through: d(through) })))! });
const status = (windows: AccountWindow[], start: string, end: string) => rangeCoverage(windows, d(start), d(end), options);

describe('transaction coverage', () => {
  const checking = win('Checking', '2026-10-01', '2026-11-23');
  const card = win('Card', '2026-10-01', '2026-12-13');

  it('is complete when every account covers the whole range', () => {
    expect(status([checking, card], '2026-10-01', '2026-10-31')).toMatchObject({ status: 'complete', note: null, missing: [] });
  });
  it('is partial, with its limit, when the data stops inside the range', () => {
    const result = status([checking], '2026-11-01', '2026-11-30');
    expect(result).toMatchObject({ status: 'partial', from: '2026-11-01', through: '2026-11-23' });
    expect(result.note).toBe('Covers Nov 1 – Nov 23, 2026 only.');
  });
  it('names the account that falls short when another one is complete', () => {
    const result = status([checking, card], '2026-12-01', '2026-12-31');
    expect(result).toMatchObject({ status: 'partial', missing: ['Checking'], note: 'Incomplete for Checking.' });
  });
  it('is none when no account covers any day, and says what is covered', () => {
    const result = status([checking], '2026-12-01', '2026-12-31');
    expect(result).toMatchObject({ status: 'none', from: null });
    expect(result.note).toBe('No data for this period. Transactions cover Oct 1 – Nov 23, 2026.');
    expect(status([checking], '2026-01-01', '2026-01-31').status).toBe('none');
  });
  it('ignores days after today, and allows the normal gap since the last sync', () => {
    expect(status([card], '2026-12-01', '2026-12-31').status).toBe('complete');
    expect(status([win('Card', '2026-10-01', '2026-12-10')], '2026-12-01', '2026-12-31').status).toBe('complete');
    expect(status([win('Card', '2026-10-01', '2026-12-09')], '2026-12-01', '2026-12-31').status).toBe('partial');
  });
  it('a future range and an app with no transactions are none', () => {
    expect(status([card], '2027-01-01', '2027-01-31')).toMatchObject({ status: 'none', note: 'This period hasn’t started yet.' });
    expect(status([], '2026-12-01', '2026-12-31').status).toBe('none');
  });
  it('a new account is not missing its past, and a closed one is not missing its future', () => {
    const opened = { ...win('New card', '2026-11-10', '2026-12-13'), nothingEarlier: true };
    const closed = { ...win('Old card', '2026-10-01', '2026-11-05'), nothingLater: true };
    const checkingToday = win('Checking', '2026-10-01', '2026-12-13');
    expect(status([checkingToday, opened], '2026-10-01', '2026-10-31').status).toBe('complete');
    expect(status([checkingToday, opened], '2026-11-01', '2026-11-30').status).toBe('complete');
    expect(status([checkingToday, closed], '2026-12-01', '2026-12-31').status).toBe('complete');
    // On its own, a closed account says nothing about December.
    expect(status([closed], '2026-12-01', '2026-12-31').status).toBe('none');
  });
  it('counts covered days inclusively', () => {
    expect(coveredDays(checking)).toBe(54);
  });
  it('a joined history starts at an opening date if either side did', () => {
    const linked = { ...win('Linked', '2026-11-24', '2026-12-13'), nothingEarlier: true };
    expect(joinWindows(linked, checking).nothingEarlier).toBe(true);
    expect(joinWindows(win('Linked', '2026-11-24', '2026-12-13'), { ...checking, nothingEarlier: true }).nothingEarlier).toBe(true);
  });
  it('joins a replaced manual copy, keeping any gap between the two visible', () => {
    const linked = win('Linked', '2026-11-24', '2026-12-13');
    expect(joinWindows(linked, checking).from).toBe('2026-10-01');
    expect(joinWindows(linked, checking).gaps).toEqual([]);
    expect(joinWindows(linked, undefined)).toBe(linked);

    const later = joinWindows(win('Linked', '2026-11-26', '2026-12-13'), checking);
    expect(later).toMatchObject({ from: '2026-10-01', through: '2026-12-13', gaps: [{ from: '2026-11-24', through: '2026-11-25' }] });
    // Once the linked account starts, the copy's rows aren't counted, so it can't fill a later gap.
    const gappy = spans('Linked', ['2026-11-01', '2026-11-05'], ['2026-11-11', '2026-12-13']);
    expect(joinWindows(gappy, checking).gaps).toEqual([{ from: '2026-11-06', through: '2026-11-10' }]);
  });

  describe('gaps', () => {
    const gappy = spans('Checking', ['2026-10-01', '2026-11-24'], ['2026-12-01', '2026-12-13']);

    it('a range with missing days inside it is partial and names them', () => {
      expect(status([gappy], '2026-10-01', '2026-12-13')).toMatchObject({ status: 'partial', from: '2026-10-01', through: '2026-12-13', note: 'No data for Nov 25 – Nov 30, 2026.' });
      expect(status([gappy], '2026-11-01', '2026-11-30').note).toBe('Covers Nov 1 – Nov 24, 2026 only.');
    });
    it('ranges on either side stay complete', () => {
      expect(status([gappy], '2026-10-01', '2026-10-31').status).toBe('complete');
      expect(status([gappy], '2026-11-01', '2026-11-24').status).toBe('complete');
      expect(status([gappy], '2026-12-01', '2026-12-31').status).toBe('complete');
    });
    it('a range wholly inside a gap has no data, and says what is covered on both sides', () => {
      expect(status([gappy], '2026-11-26', '2026-11-28')).toMatchObject({ status: 'none', note: 'No data for this period. Transactions cover Oct 1 – Nov 24, 2026 and Dec 1 – Dec 13, 2026.' });
    });
    it('names the account and its days when only one has the gap', () => {
      expect(status([gappy, card], '2026-11-01', '2026-12-13')).toMatchObject({ status: 'partial', missing: ['Checking'], note: 'Incomplete for Checking (no data Nov 25 – Nov 30, 2026).' });
    });
    it('a one-day gap reads as one date', () => {
      expect(status([spans('A', ['2026-10-01', '2026-10-09'], ['2026-10-11', '2026-10-31'])], '2026-10-01', '2026-10-31').note).toBe('No data for Oct 10, 2026.');
    });
    it('touching, overlapping and nested spans are continuous', () => {
      expect(spans('A', ['2026-10-11', '2026-10-31'], ['2026-10-01', '2026-10-10']).gaps).toEqual([]);
      expect(spans('A', ['2026-10-01', '2026-10-31'], ['2026-10-05', '2026-10-06'], ['2026-10-20', '2026-11-03'])).toMatchObject({ from: '2026-10-01', through: '2026-11-03', gaps: [] });
    });
    it('a new or closed account still owes the days in its own gap', () => {
      expect(status([{ ...gappy, nothingEarlier: true, nothingLater: true }], '2026-11-01', '2026-12-13').status).toBe('partial');
    });
    it('missing days don’t count as covered days', () => {
      expect(coveredDays(gappy)).toBe(55 + 13);
    });
  });
});
