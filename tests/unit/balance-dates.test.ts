import { describe, expect, it } from 'vitest';
import { calendarDate as d } from '@shared/dates/calendar';
import { cents } from '@shared/money/cents';
import { changePeriodText, comparedNoteText, recordedNoteText } from '@web/lib/balanceDates';

const today = d('2026-12-13');

describe('balance dates on Overview', () => {
  it('a change that ends before today gives its dates, even within the 31-day cutoff', () => {
    expect(changePeriodText({ amount: cents(100), from: d('2026-11-13'), to: d('2026-11-23'), compared: 1, leftOut: 0 }, today, 'in 30 days')).toBe('from Nov 13 to Nov 23');
    expect(changePeriodText({ amount: cents(100), from: d('2026-11-13'), to: today, compared: 1, leftOut: 0 }, today, 'in 30 days')).toBe('in 30 days');
  });
  it('before today is known, a change gives its dates rather than claiming a period', () => {
    expect(changePeriodText({ amount: cents(100), from: d('2026-11-13'), to: today, compared: 1, leftOut: 0 }, null, 'in 30 days')).toBe('from Nov 13 to Dec 13');
  });
  it('a change that leaves accounts out says why without guessing: they lack a balance on one of the dates', () => {
    expect(comparedNoteText({ amount: cents(100), from: d('2026-11-13'), to: today, compared: 3, leftOut: 1 })).toBe('Based on 3 of 4 accounts; the rest don’t have a balance on both dates');
    expect(comparedNoteText({ amount: cents(100), from: d('2026-11-13'), to: today, compared: 3, leftOut: 0 })).toBeNull();
  });
  it('balances not all from today say when they are from', () => {
    expect(recordedNoteText({ oldest: d('2026-11-23'), newest: d('2026-11-23') }, today)).toBe('Balances as of Nov 23');
    expect(recordedNoteText({ oldest: d('2026-11-23'), newest: today }, today)).toBe('Balances from Nov 23 to Dec 13');
    expect(recordedNoteText({ oldest: today, newest: today }, today)).toBeNull();
  });
});
