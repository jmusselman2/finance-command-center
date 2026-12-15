/**
 * Works out everything a ChatGPT dashboard file would change, without writing. Preview shows the
 * plan and commit applies it. The rules are in docs/ASSUMPTIONS.md, under "Dashboard JSON import".
 */
import { formatShortDate, maxDate, minDate, type CalendarDate } from '@shared/dates/calendar';
import { coveredSpans, gapDays, windowFromSpans } from '@shared/domain/coverage';
import { dollarsToCents, normalizeDecimalString } from '@shared/finance/rounding';
import { cents, negCents, type Cents } from '@shared/money/cents';
import type { Db } from '../db/client';
import type { AccountRow, TransactionRowDb } from '../db/repo';
import * as t from '../db/schema';
import { accountLabel, loadLedger, ruleMatches } from '../services/ledger';
import { dedupeHashes } from './importService';
import { fileCategory, fileTerms, isDebt, isLoan, securityType, SnapshotFileError, type FileAccount, type FileHolding, type FileTerm, type FileTransaction, type SnapshotFile } from './snapshotFile';

type BalanceRow = typeof t.accountBalances.$inferSelect;
type TermRow = typeof t.accountTerms.$inferSelect;
type HoldingRow = typeof t.holdings.$inferSelect;

/** Marks figures that came from a dashboard file. The one-time load wrote the same words. */
const EVIDENCE = 'From the ChatGPT dashboard';
const fromDashboard = (row: { evidenceNote: string | null }) => row.evidenceNote?.startsWith(EVIDENCE) === true;
export const evidenceNote = (file: SnapshotFile) => `${EVIDENCE}, retrieved ${file.snapshotDate}.`;

/** What the last file said. A value that only repeats it is not news. */
export interface Seen {
  balances: Record<string, number>;
  terms: Record<string, string>;
}

export interface BalanceWrite {
  amount: Cents;
  availableCents: Cents | null;
  asOf: CalendarDate;
  confidence: 'user_confirmed' | 'conditional';
}

export interface BalancePlan {
  status: 'changed' | 'refreshed' | 'same' | 'kept' | 'unknown';
  current: BalanceRow | null;
  fileAmount: Cents | null;
  fileAsOf: CalendarDate | null;
  write: BalanceWrite | null;
}

export interface HistoryPoint {
  date: CalendarDate;
  amount: Cents;
  confidence: 'user_confirmed' | 'conditional';
}

export interface TermWrite {
  term: FileTerm;
  confidence: 'verified' | 'user_confirmed';
  replaces: TermRow[];
}

export interface NewTransaction {
  source: FileTransaction;
  amount: Cents;
  categoryId: string | null;
  /** Confirmed in ChatGPT, so merchant rules leave it alone. */
  confirmed: boolean;
  dedupeHash: string;
}

export interface CategoryUpdate {
  row: TransactionRowDb;
  categoryId: string;
  confirmed: boolean;
}

export interface HoldingWrite {
  current: HoldingRow[];
  next: Array<Pick<HoldingRow, 'symbol' | 'name' | 'securityType' | 'quantity' | 'priceDollars' | 'priceAsOf' | 'valueCents'>>;
}

export interface AccountPlan {
  source: FileAccount;
  row: AccountRow;
  balance: BalancePlan;
  history: HistoryPoint[];
  terms: TermWrite[];
  newTransactions: NewTransaction[];
  duplicates: number;
  categoryUpdates: CategoryUpdate[];
  holdings: HoldingWrite | null;
  /** Set when the file accounts for days the app didn't have covered, or adds transactions. */
  covers: { from: CalendarDate; through: CalendarDate } | null;
}

export interface SnapshotPlan {
  file: SnapshotFile;
  older: boolean;
  /** In the file's order. */
  entries: Array<{ source: FileAccount; plan: AccountPlan | null; skipReason: string | null }>;
  accounts: AccountPlan[];
  pendingSkipped: number;
  skippedAccountTransactions: number;
  warnings: string[];
  seen: Seen;
  hasChanges: boolean;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const startsAlike = (a: string, b: string) => a.toLowerCase().startsWith(b.toLowerCase()) || b.toLowerCase().startsWith(a.toLowerCase());
const isRetrieved = (account: FileAccount) => account.basis === 'Connected';
const confidenceOf = (account: FileAccount) => (isRetrieved(account) ? ('conditional' as const) : ('user_confirmed' as const));

/* ───────────────────────────── Accounts ───────────────────────────── */

function matchAccount(source: FileAccount, rows: readonly AccountRow[]): { row: AccountRow } | { skipReason: string } {
  if (!source.active || !source.includeInNetWorth) return { skipReason: 'Marked inactive or not counted in the file.' };
  const side = isDebt(source) ? 'liability' : 'asset';
  const sameNumber = rows.filter((r) => r.side === side && r.mask === source.maskedIdentifier && (r.mask !== null || startsAlike(r.institutionName, source.institution)));
  if (sameNumber.length === 0) return { skipReason: 'Not in the app. Add it on the Accounts page, then import this file again.' };
  // A manual copy that was merged into a linked account leaves the linked one to match.
  const current = sameNumber.filter((r) => r.supersededByAccountId === null && r.retiredAt === null);
  if (current.length === 0) return { skipReason: sameNumber.some((r) => r.supersededByAccountId !== null) ? 'Merged into an account linked to your bank.' : 'Retired in the app.' };
  const sameBank = current.filter((r) => startsAlike(r.institutionName, source.institution));
  const row = current.length === 1 ? current[0] : sameBank.length === 1 ? sameBank[0] : undefined;
  if (!row) return { skipReason: 'More than one account in the app matches.' };
  if (!row.isManual) return { skipReason: 'Linked to your bank, which is more current.' };
  return { row };
}

/* ────────────────────────── Balances & terms ───────────────────────── */

function planBalance(args: { source: FileAccount; file: SnapshotFile; current: BalanceRow | null; lastSaid: number | undefined }): BalancePlan {
  const { source, file, current } = args;
  if (source.balance === null) return { status: 'unknown', current, fileAmount: null, fileAsOf: null, write: null };
  const fileAmount = dollarsToCents(source.balance);
  const fileAsOf = source.balanceAsOf === null ? file.snapshotDate : minDate(source.balanceAsOf, file.snapshotDate);
  const same = current?.amountCents === fileAmount;
  const unchanged = { status: same ? ('same' as const) : ('kept' as const), current, fileAmount, fileAsOf, write: null };
  if (current && current.amountCents !== null) {
    if (current.asOf > fileAsOf) return unchanged;
    if (current.asOf === fileAsOf && (same || !fromDashboard(current))) return unchanged;
    // A hand-kept figure is copied from file to file, so seeing it again doesn't make it any fresher.
    if (!isRetrieved(source) && source.balanceAsOf === null && (same || args.lastSaid === fileAmount)) return unchanged;
  }
  return {
    status: same ? 'refreshed' : 'changed',
    current,
    fileAmount,
    fileAsOf,
    write: { amount: fileAmount, availableCents: source.available === null ? null : dollarsToCents(source.available), asOf: fileAsOf, confidence: confidenceOf(source) },
  };
}

const termValue = (term: Pick<TermRow, 'rateBps' | 'amountCents' | 'dateValue' | 'intValue'>) => JSON.stringify([term.rateBps, term.amountCents, term.dateValue, term.intValue]);

function planTerm(args: { source: FileAccount; term: FileTerm; file: SnapshotFile; rows: readonly TermRow[]; lastSaid: string | undefined }): TermWrite | null {
  const value = termValue(args.term);
  const active = args.rows.filter((r) => r.status === 'active');
  if (active.some((r) => termValue(r) === value) || args.lastSaid === value) return null;
  // The app is already asking which of these is right. A third answer wouldn't help.
  if (new Set(active.map(termValue)).size > 1) return null;
  const newerHere = active.some((r) => r.confidence !== 'inferred' && (r.asOf > args.file.snapshotDate || (r.asOf === args.file.snapshotDate && !fromDashboard(r))));
  if (newerHere) return null;
  return { term: args.term, confidence: isRetrieved(args.source) ? 'verified' : 'user_confirmed', replaces: active };
}

/* ─────────────────────────── Transactions ──────────────────────────── */

const normalize = (text: string) => text.toLowerCase().replace(/\s+/gu, ' ').trim();

/** By ID first. What's left pairs up one-for-one on date and amount, in case the file's IDs changed. */
function matchTransactions(accountId: string, incoming: readonly FileTransaction[], existing: readonly TransactionRowDb[]) {
  const parsed = incoming.map((x, index) => ({ line: index + 1, date: x.date, description: x.description, amountCents: negCents(dollarsToCents(x.amount)), externalId: x.id }));
  const hashes = dedupeHashes(accountId, parsed);
  const left = new Set(existing.filter((r) => r.parentId === null));
  const byHash = new Map([...left].flatMap((r) => (r.dedupeHash ? [[r.dedupeHash, r] as const] : [])));
  const items = incoming.map((source, index) => {
    const dedupeHash = hashes[index] ?? '';
    const amount = parsed[index]?.amountCents ?? cents(0);
    const known = byHash.get(dedupeHash);
    if (known) left.delete(known);
    return { source, amount, dedupeHash, match: known ?? null, differs: known !== undefined && (known.date !== source.date || known.amountCents !== amount) };
  });
  for (const item of items) {
    if (item.match) continue;
    const candidates = [...left].filter((r) => r.date === item.source.date && r.amountCents === item.amount);
    const best = candidates.find((r) => normalize(r.description) === normalize(item.source.description)) ?? candidates[0];
    if (!best) continue;
    item.match = best;
    left.delete(best);
  }
  return items;
}

/* ───────────────────────────── Holdings ────────────────────────────── */

const holdingKey = (h: HoldingWrite['next'][number]) => JSON.stringify([h.symbol, h.name, h.securityType, h.quantity, h.priceDollars, h.priceAsOf, h.valueCents]);

function planHoldings(incoming: readonly FileHolding[], current: HoldingRow[]): HoldingWrite | null {
  if (incoming.length === 0) return null;
  const next = incoming.map((h) => ({
    symbol: h.ticker,
    name: h.name,
    securityType: securityType(h.type),
    quantity: normalizeDecimalString(h.quantity),
    priceDollars: h.price === null ? null : normalizeDecimalString(h.price),
    priceAsOf: h.asOf,
    valueCents: dollarsToCents(h.value),
  }));
  const unchanged = JSON.stringify(current.map(holdingKey).sort()) === JSON.stringify(next.map(holdingKey).sort());
  return unchanged ? null : { current, next };
}

/* ─────────────────────────────── Plan ──────────────────────────────── */

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

export function planSnapshot(db: Db, file: SnapshotFile, today: CalendarDate): SnapshotPlan {
  if (file.snapshotDate > today) throw new SnapshotFileError(`This file is dated ${file.snapshotDate}, after today.`);
  const ledger = loadLedger(db, today);
  const balances = new Map(db.select().from(t.accountBalances).all().map((b) => [b.accountId, b]));
  const history = groupBy(db.select().from(t.balanceSnapshots).all(), (s) => s.accountId);
  const terms = groupBy(db.select().from(t.accountTerms).all(), (r) => `${r.accountId}|${r.key}`);
  const holdings = groupBy(db.select().from(t.holdings).all(), (h) => h.accountId);
  const existing = groupBy(db.select().from(t.transactions).all(), (r) => r.accountId);
  const manualMatches = new Set(db.select().from(t.transferMatches).all().filter((m) => m.method === 'manual').map((m) => m.id));
  const rules = db.select().from(t.merchantRules).all();

  const imports = db.select().from(t.snapshotImports).all().filter((s) => s.status === 'committed');
  const last = imports.sort((a, b) => (`${a.snapshotDate}${a.createdAt}` < `${b.snapshotDate}${b.createdAt}` ? 1 : -1))[0];
  const seenBefore: Seen = last ? (JSON.parse(last.seenJson) as Seen) : { balances: {}, terms: {} };
  // The one-time load left no import record, but its figures say where they came from.
  const dashboardDates = [...balances.values(), ...[...terms.values()].flat()].filter(fromDashboard).map((r) => r.asOf);
  const lastDate = [...(last ? [last.snapshotDate] : []), ...dashboardDates].reduce<CalendarDate | null>((a, b) => (a === null ? b : maxDate(a, b)), null);
  const older = lastDate !== null && file.snapshotDate < lastDate;

  const warnings: string[] = [];
  const ids = new Set<string>();
  const unique = file.transactions.filter((x) => !ids.has(x.id) && ids.add(x.id));
  const repeated = file.transactions.length - unique.length;
  if (repeated > 0) warnings.push(`The file repeats ${plural(repeated, 'transaction')}. Each is counted once.`);
  const posted = groupBy(unique.filter((x) => !x.pending), (x) => x.accountId);
  const fileHoldings = groupBy(file.investmentHoldings, (h) => h.accountId);

  const matches = file.accounts.map((source) => ({ source, match: matchAccount(source, ledger.accountRows) }));
  const timesMatched = groupBy(matches.flatMap(({ match }) => ('row' in match ? [match.row.id] : [])), (id) => id);
  const seen: Seen = { balances: {}, terms: {} };
  let differing = 0;
  /** Days → the accounts nothing covers on them. */
  const newGaps = new Map<string, string[]>();

  const entries = matches.map(({ source, match }): SnapshotPlan['entries'][number] => {
    if ('skipReason' in match) return { source, plan: null, skipReason: match.skipReason };
    const { row } = match;
    if ((timesMatched.get(row.id)?.length ?? 0) > 1) return { source, plan: null, skipReason: 'Two accounts in the file match the same account in the app.' };
    const label = accountLabel(row);

    /* Balance and history */
    const points = history.get(row.id) ?? [];
    const lastSaid = seenBefore.balances[row.id] ?? points.find((p) => p.date === lastDate)?.amountCents ?? undefined;
    const balance = planBalance({ source, file, current: balances.get(row.id) ?? null, lastSaid });
    if (balance.fileAmount !== null) seen.balances[row.id] = balance.fileAmount;
    const known = new Set<string>(points.map((p) => p.date));
    if (balance.write) known.add(balance.write.asOf);
    const newPoints: HistoryPoint[] = [];
    for (const snapshot of [...file.historicalSnapshots, file]) {
      const then = snapshot.accounts.find((a) => a.stableId === source.stableId);
      if (!then || then.balance === null) continue;
      // A hand-kept figure without its own date proves nothing about that day.
      if (!isRetrieved(then) && then.balanceAsOf === null) continue;
      const date = then.balanceAsOf === null ? snapshot.snapshotDate : minDate(then.balanceAsOf, snapshot.snapshotDate);
      if (known.has(date) || date > today) continue;
      known.add(date);
      newPoints.push({ date, amount: dollarsToCents(then.balance), confidence: confidenceOf(then) });
    }

    /* Details */
    const termWrites: TermWrite[] = [];
    for (const term of fileTerms(source)) {
      const key = `${row.id}|${term.key}`;
      const rows = terms.get(key) ?? [];
      const lastLoaded = rows.filter(fromDashboard).sort((a, b) => (`${a.asOf}${a.retrievedAt}` < `${b.asOf}${b.retrievedAt}` ? 1 : -1))[0];
      const write = older ? null : planTerm({ source, term, file, rows, lastSaid: seenBefore.terms[key] ?? (lastLoaded ? termValue(lastLoaded) : undefined) });
      if (write) termWrites.push(write);
      seen.terms[key] = termValue(term);
    }

    /* Transactions and categories */
    const items = matchTransactions(row.id, posted.get(source.stableId) ?? [], existing.get(row.id) ?? []);
    const newTransactions: NewTransaction[] = [];
    const categoryUpdates: CategoryUpdate[] = [];
    for (const item of items) {
      const categoryId = fileCategory(item.source, isLoan(source));
      const confirmed = item.source.classificationBasis === 'User-confirmed';
      if (item.differs) differing += 1;
      if (!item.match) {
        newTransactions.push({ source: item.source, amount: item.amount, categoryId, confirmed, dedupeHash: item.dedupeHash });
        continue;
      }
      const current = item.match;
      const changedInFile = categoryId !== null && categoryId !== current.fileCategoryId && categoryId !== current.categoryId;
      const changedHere =
        current.isSplitParent ||
        current.categorySource === 'rule' ||
        (current.categorySource === 'user' && current.fileCategoryId !== current.categoryId) ||
        (current.categoryId === null && current.fileCategoryId !== null) ||
        (current.transferMatchId !== null && manualMatches.has(current.transferMatchId)) ||
        (!confirmed && rules.some((r) => ruleMatches(r, current.merchantName, current.description)));
      if (!older && changedInFile && !changedHere) categoryUpdates.push({ row: current, categoryId, confirmed });
    }

    /* Holdings */
    const currentHoldings = holdings.get(row.id) ?? [];
    const incomingHoldings = fileHoldings.get(source.stableId) ?? [];
    const holdingWrite = older ? null : planHoldings(incomingHoldings, currentHoldings);
    if (!older && incomingHoldings.length === 0 && currentHoldings.length > 0) warnings.push(`The file lists no holdings for ${label}, so the app keeps the ones it has.`);

    /* Coverage */
    const dates = items.map((i) => i.source.date).sort();
    const stated = file.dataCoverage?.transactionAccountIds.includes(source.stableId) ? file.dataCoverage : null;
    const from = [stated?.startDate, dates[0]].flatMap((x) => (x ? [x] : [])).reduce<CalendarDate | null>((a, b) => (a === null ? b : minDate(a, b)), null);
    const through = [stated?.endDate, dates[dates.length - 1]].flatMap((x) => (x ? [x] : [])).reduce<CalendarDate | null>((a, b) => (a === null ? b : maxDate(a, b)), null);
    const window = ledger.coverage.windows.get(row.id);
    let covers: AccountPlan['covers'] = null;
    if (from && through && from <= minDate(through, today)) {
      const span = { from, through: minDate(through, today) };
      if (newTransactions.length > 0 || !window || span.from < window.from || span.through > window.through || gapDays(window, span) > 0) covers = span;
      const gaps = window ? (windowFromSpans([...coveredSpans(window), span])?.gaps ?? []) : [];
      for (const gap of gaps) {
        // What's left of a gap the app already shows isn't news.
        if (window?.gaps?.some((g) => g.from <= gap.from && g.through >= gap.through)) continue;
        const days = gap.from === gap.through ? formatShortDate(gap.from) : `${formatShortDate(gap.from)} to ${formatShortDate(gap.through)}`;
        newGaps.set(days, [...(newGaps.get(days) ?? []), label]);
      }
    }

    const plan: AccountPlan = { source, row, balance, history: newPoints, terms: termWrites, newTransactions, duplicates: items.length - newTransactions.length, categoryUpdates, holdings: holdingWrite, covers };
    return { source, plan, skipReason: null };
  });
  for (const [days, labels] of newGaps) {
    const who = labels.length === 1 ? labels[0] : `${labels.length} accounts`;
    warnings.push(`Neither the app nor this file has transactions for ${days} (${who}). Those days will show as missing.`);
  }
  if (differing > 0) warnings.push(`${plural(differing, 'transaction')} already in the app ${differing === 1 ? 'has' : 'have'} a different date or amount in the file. The app keeps what it has.`);

  const accounts = entries.flatMap((e) => (e.plan ? [e.plan] : []));
  const skipped = new Set(entries.filter((e) => !e.plan).map((e) => e.source.stableId));
  return {
    file,
    older,
    entries,
    accounts,
    pendingSkipped: unique.filter((x) => x.pending).length,
    skippedAccountTransactions: unique.filter((x) => !x.pending && skipped.has(x.accountId)).length,
    warnings,
    seen,
    hasChanges: accounts.some((a) => a.balance.write !== null || a.history.length > 0 || a.terms.length > 0 || a.newTransactions.length > 0 || a.categoryUpdates.length > 0 || a.holdings !== null || a.covers !== null),
  };
}
