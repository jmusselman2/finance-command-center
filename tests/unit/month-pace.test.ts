import { describe, expect, it } from 'vitest';
import { cents } from '@shared/money/cents';
import type { Overview } from '@shared/schemas/api';
import { monthPaceBar, monthPaceText } from '@web/lib/monthPace';

const complete = { status: 'complete', from: null, through: null, gaps: [], missing: [], note: null } as Overview['monthSpending']['coverage'];
const month = (over: Partial<Overview['monthSpending']>): Overview['monthSpending'] => ({
  month: '2026-12',
  coverage: complete,
  spent: cents(185000),
  pendingIncluded: cents(0),
  budget: cents(60000),
  budgetedSpent: cents(35000),
  available: cents(60000),
  paceTarget: cents(30000),
  paceStatus: 'over_pace',
  dayOfMonth: 15,
  daysInMonth: 31,
  ...over,
});

describe('monthPaceText', () => {
  it('measures "ahead of pace" with budgeted spending only, not spending with no budget', () => {
    expect(monthPaceText(month({}))).toBe('Ahead of pace by $50.00');
  });
  it('measures "over budget" with budgeted spending only', () => {
    expect(monthPaceText(month({ budgetedSpent: cents(65000), paceStatus: 'over' }))).toBe('Over budget by $50.00');
  });
});

describe('monthPaceBar', () => {
  it('draws nothing when the amount available is unknown, rather than measuring against the bare budget', () => {
    expect(monthPaceBar(month({ available: null, paceStatus: 'unknown' }))).toBeNull();
  });
  it('measures budgeted spending against what is available', () => {
    expect(monthPaceBar(month({}))).toEqual({ valueBps: 5833, markerBps: 5000 });
  });
});
