import { describe, expect, it } from 'vitest';
import { calendarDate as d } from '@shared/dates/calendar';
import { accountChange, totalChange } from '@shared/domain/balanceChange';
import { netWorthSeries, seriesDates } from '@shared/domain/networth';
import type { DomainAccount } from '@shared/domain/types';
import { cents } from '@shared/money/cents';

const account = (id: string, side: 'asset' | 'liability' = 'asset', extra: Partial<DomainAccount> = {}): DomainAccount => ({
  id, institutionName: 'Bank', name: id, mask: null, type: 'depository', role: side === 'asset' ? 'checking' : 'credit_card', side, isManual: true,
  includeInSafeToSpend: false, includeInEmergencyReserve: false, supersededByAccountId: null, retiredAt: null, linkPrompt: false, ...extra,
});
const point = (accountId: string, date: string, amount: number | null) => ({ accountId, date: d(date), amount: amount === null ? null : cents(amount) });

describe('change between two dates', () => {
  const start = d('2026-11-30');

  it('an old balance carried forward is unknown, not zero', () => {
    expect(accountChange([point('a', '2026-11-23', 1000)], start)).toBeNull();
    expect(totalChange([account('a')], [point('a', '2026-11-23', 1000)], start, 'net_worth')).toEqual({ amount: null, from: start, to: null, compared: 0, leftOut: 1 });
  });
  it('a balance recorded again at the same amount is a real zero', () => {
    expect(accountChange([point('a', '2026-11-23', 1000), point('a', '2026-12-05', 1000)], start)).toEqual({ amount: 0, to: '2026-12-05' });
  });
  it('adding an account is not a gain', () => {
    const snapshots = [point('a', '2026-11-01', 1000), point('a', '2026-12-10', 1200), point('b', '2026-12-10', 5000)];
    expect(totalChange([account('a'), account('b')], snapshots, start, 'net_worth')).toEqual({ amount: 200, from: start, to: '2026-12-10', compared: 1, leftOut: 1 });
    expect(netWorthSeries([account('a'), account('b')], snapshots, [d('2026-11-15'), d('2026-12-10')]).map((p) => p.untrackedCount)).toEqual([1, 0]);
  });
  it('updating only empty accounts says nothing about the ones that hold the money', () => {
    const accounts = [account('loan', 'liability'), account('empty', 'liability')];
    const snapshots = [point('loan', '2026-11-24', 900), point('empty', '2026-11-24', 0), point('empty', '2026-12-13', 0)];
    expect(totalChange(accounts, snapshots, start, 'owed')).toMatchObject({ amount: null, to: null, leftOut: 1 });
    // With every account updated, a real zero is still a zero.
    expect(totalChange(accounts, [...snapshots, point('loan', '2026-12-13', 900)], start, 'owed')).toMatchObject({ amount: 0, compared: 2, leftOut: 0 });
  });
  it('liabilities reduce net worth, and count as owed for debt', () => {
    const accounts = [account('a'), account('card', 'liability')];
    const snapshots = [point('a', '2026-11-01', 1000), point('a', '2026-12-10', 1000), point('card', '2026-11-01', 300), point('card', '2026-12-10', 500)];
    expect(totalChange(accounts, snapshots, start, 'net_worth').amount).toBe(-200);
    expect(totalChange(accounts, snapshots, start, 'owed').amount).toBe(200);
  });
  it('a linked account continues the manual copy it replaced', () => {
    const accounts = [account('linked'), account('manual', 'asset', { supersededByAccountId: 'linked' })];
    expect(totalChange(accounts, [point('manual', '2026-11-01', 1000), point('linked', '2026-12-10', 1100)], start, 'net_worth')).toMatchObject({ amount: 100, leftOut: 0 });
  });
});

describe('chart dates', () => {
  it('shows every recorded date while there are few months, and ends at the last recorded balance', () => {
    const snapshots = [point('a', '2026-11-19', 1), point('a', '2026-11-24', 2)];
    expect(seriesDates(snapshots, d('2026-12-14'))).toEqual(['2026-11-19', '2026-11-24']);
  });
  it('isn’t stretched to today by accounts that never held anything', () => {
    const snapshots = [point('a', '2026-11-19', 1), point('a', '2026-11-24', 2), point('empty', '2026-11-24', 0), point('empty', '2026-12-13', 0)];
    expect(seriesDates(snapshots, d('2026-12-14'))).toEqual(['2026-11-19', '2026-11-24']);
    expect(netWorthSeries([account('a'), account('empty')], snapshots, [d('2026-11-19')])[0]?.untrackedCount).toBe(0);
    // Paying an account down to zero is real news.
    expect(seriesDates([...snapshots, point('a', '2026-12-01', 0)], d('2026-12-14')).at(-1)).toBe('2026-12-01');
  });
  it('uses month ends once there are enough of them', () => {
    const snapshots = ['2026-08-15', '2026-09-15', '2026-10-15', '2026-11-15', '2026-12-13'].map((date) => point('a', date, 1));
    expect(seriesDates(snapshots, d('2026-12-13'))).toEqual(['2026-08-31', '2026-09-30', '2026-10-31', '2026-11-30', '2026-12-13']);
  });
  it('is empty without balances', () => {
    expect(seriesDates([point('a', '2026-11-19', null)], d('2026-12-14'))).toEqual([]);
  });
});
