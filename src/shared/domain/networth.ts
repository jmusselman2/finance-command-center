/**
 * Net worth. Invariants:
 *  1. One balance per account; holdings are never added on top of account equity.
 *  5. Margin (negative brokerage cash) is already inside brokerage equity. The gross view
 *     shows gross holdings as an asset and margin as a liability; both views give the same net.
 *  6. A manual account superseded by a linked account is excluded (never double-counted).
 */
import { addDays, endOfMonth, monthKey, monthRange, monthStart, type CalendarDate } from '../dates/calendar';
import { addCents, cents, subCents, type Cents } from '../money/cents';
import type { Figure, Total } from '../schemas/primitives';
import { sumFigures } from './provenance';
import type { DomainAccount } from './types';

export type NetWorthMode = 'net' | 'gross';

export interface NetWorthAccountInput {
  account: DomainAccount;
  figure: Figure;
  /** Margin owed inside this brokerage account (positive cents), 0 if none. */
  margin: Cents;
}

export interface NetWorthLine {
  accountId: string;
  label: string;
  side: 'asset' | 'liability';
  figure: Figure;
  isMarginLine: boolean;
}

export interface NetWorthResult {
  mode: NetWorthMode;
  assets: Total;
  liabilities: Total;
  net: Cents;
  unknownCount: number;
  staleCount: number;
  lines: NetWorthLine[];
  excludedAccountIds: string[];
}

export function isCounted(account: DomainAccount): boolean {
  return account.retiredAt === null && account.supersededByAccountId === null;
}

export function accountLabel(account: DomainAccount): string {
  return account.mask ? `${account.institutionName} ${account.name} ••${account.mask}` : `${account.institutionName} ${account.name}`;
}

export function computeNetWorth(inputs: readonly NetWorthAccountInput[], mode: NetWorthMode): NetWorthResult {
  const lines: NetWorthLine[] = [];
  const excludedAccountIds: string[] = [];
  for (const input of inputs) {
    const { account, figure } = input;
    if (!isCounted(account)) {
      excludedAccountIds.push(account.id);
      continue;
    }
    const label = accountLabel(account);
    if (mode === 'gross' && account.side === 'asset' && input.margin > 0 && figure.cents !== null) {
      lines.push({
        accountId: account.id,
        label: `${label} (gross holdings)`,
        side: 'asset',
        figure: { ...figure, cents: addCents(figure.cents, input.margin) },
        isMarginLine: false,
      });
      lines.push({
        accountId: account.id,
        label: `${label} margin loan`,
        side: 'liability',
        figure: { ...figure, cents: input.margin },
        isMarginLine: true,
      });
      continue;
    }
    lines.push({ accountId: account.id, label, side: account.side, figure, isMarginLine: false });
  }
  const assets = sumFigures(lines.filter((l) => l.side === 'asset').map((l) => ({ figure: l.figure, label: l.label })));
  const liabilities = sumFigures(lines.filter((l) => l.side === 'liability').map((l) => ({ figure: l.figure, label: l.label })));
  return {
    mode,
    assets,
    liabilities,
    net: subCents(assets.cents, liabilities.cents),
    unknownCount: assets.unknownCount + liabilities.unknownCount,
    staleCount: assets.staleCount + liabilities.staleCount,
    lines,
    excludedAccountIds,
  };
}

export interface SnapshotPoint {
  accountId: string;
  date: CalendarDate;
  amount: Cents | null;
}

/** Latest snapshot on or before `date`. */
export function balanceAsOf<T extends SnapshotPoint>(points: readonly T[], date: CalendarDate): T | null {
  let best: T | null = null;
  for (const p of points) {
    if (p.date <= date && (best === null || p.date > best.date)) best = p;
  }
  return best;
}

export type SeriesGroup = 'cash' | 'investments' | 'retirement' | 'crypto' | 'other_assets' | 'cards' | 'loans' | 'other_liabilities';

export function seriesGroupFor(account: DomainAccount): SeriesGroup {
  switch (account.role) {
    case 'checking':
    case 'savings':
    case 'emergency':
    case 'cash_other':
      return 'cash';
    case 'brokerage':
    case 'education':
      return 'investments';
    case 'retirement':
      return 'retirement';
    case 'crypto':
      return 'crypto';
    case 'credit_card':
    case 'line_of_credit':
      return 'cards';
    case 'installment_loan':
      return 'loans';
    case 'asset':
      return 'other_assets';
    case 'liability_other':
      return 'other_liabilities';
  }
}

export interface SeriesPoint {
  date: CalendarDate;
  groups: Record<SeriesGroup, Cents>;
  assets: Cents;
  liabilities: Cents;
  net: Cents;
  unknownCount: number;
  untrackedCount: number;
}

/**
 * Net worth over time from snapshots. A superseded manual account contributes only before the
 * linked account that replaced it has its first snapshot (no double counting, no gap).
 */
export function netWorthSeries(
  accounts: readonly DomainAccount[],
  snapshots: readonly SnapshotPoint[],
  dates: readonly CalendarDate[],
): SeriesPoint[] {
  const byAccount = new Map<string, SnapshotPoint[]>();
  for (const s of snapshots) {
    const list = byAccount.get(s.accountId) ?? [];
    list.push(s);
    byAccount.set(s.accountId, list);
  }
  const firstSnapshot = new Map<string, CalendarDate>();
  for (const [id, list] of byAccount) {
    const first = list.reduce<CalendarDate | null>((m, p) => (m === null || p.date < m ? p.date : m), null);
    if (first) firstSnapshot.set(id, first);
  }
  const funded = fundedAccountIds(snapshots);
  return dates.map((date) => {
    const groups: Record<SeriesGroup, Cents> = {
      cash: cents(0),
      investments: cents(0),
      retirement: cents(0),
      crypto: cents(0),
      other_assets: cents(0),
      cards: cents(0),
      loans: cents(0),
      other_liabilities: cents(0),
    };
    let assets = cents(0);
    let liabilities = cents(0);
    let unknownCount = 0;
    let untrackedCount = 0;
    for (const account of accounts) {
      if (account.retiredAt !== null && account.retiredAt.slice(0, 10) <= date) continue;
      if (account.supersededByAccountId !== null) {
        const replacementStart = firstSnapshot.get(account.supersededByAccountId);
        if (replacementStart && replacementStart <= date) continue;
      }
      const point = balanceAsOf(byAccount.get(account.id) ?? [], date);
      if (!point) {
        if (isCounted(account) && funded.has(account.id) && !accounts.some((a) => a.supersededByAccountId === account.id && balanceAsOf(byAccount.get(a.id) ?? [], date))) untrackedCount += 1;
        continue;
      }
      if (point.amount === null) {
        unknownCount += 1;
        continue;
      }
      const group = seriesGroupFor(account);
      groups[group] = addCents(groups[group], point.amount);
      if (account.side === 'asset') assets = addCents(assets, point.amount);
      else liabilities = addCents(liabilities, point.amount);
    }
    return { date, groups, assets, liabilities, net: subCents(assets, liabilities), unknownCount, untrackedCount };
  });
}

/** Accounts that held or owed something at some point. Always-empty ones can't move the total. */
function fundedAccountIds(snapshots: readonly SnapshotPoint[]): Set<string> {
  return new Set(snapshots.filter((s) => s.amount !== null && s.amount !== 0).map((s) => s.accountId));
}

/**
 * Dates to plot: month ends up to the last recorded balance, which closes the line. With fewer
 * than three month ends, every recorded date, so movement inside a month is visible.
 */
export function seriesDates(snapshots: readonly SnapshotPoint[], today: CalendarDate): CalendarDate[] {
  const funded = fundedAccountIds(snapshots);
  const recorded = [...new Set(snapshots.filter((s) => s.amount !== null && s.date <= today && funded.has(s.accountId)).map((s) => s.date))].sort();
  const first = recorded[0];
  const last = recorded[recorded.length - 1];
  if (!first || !last) return [];
  const earliest = endOfMonth(addDays(today, -540));
  const monthEnds = monthRange(monthKey(earliest), monthKey(last))
    .map((m) => endOfMonth(monthStart(m)))
    .filter((date) => date >= first && date < last);
  return monthEnds.length >= 3 ? [...monthEnds, last] : recorded;
}
