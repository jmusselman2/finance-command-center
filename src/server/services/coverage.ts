/** Works out which dates each account's transactions cover, from syncs and imports. */
import { addDays, addMonthsToKey, endOfMonth, instantToCalendarDate, maxDate, minDate, monthStart, type CalendarDate, type MonthKey } from '@shared/dates/calendar';
import { coveredSpans, joinWindows, rangeCoverage, windowFromSpans, type AccountWindow, type CoverageOptions, type DateSpan, type RangeCoverage } from '@shared/domain/coverage';
import type { AccountRole } from '@shared/schemas/primitives';
import type { Db } from '../db/client';
import { listInstitutions, type AccountRow, type TransactionRowDb } from '../db/repo';
import * as t from '../db/schema';

/** Accounts people spend from. Only these decide whether a period's spending is known. */
const SPENDING_ROLES: ReadonlySet<AccountRole> = new Set(['checking', 'savings', 'cash_other', 'credit_card', 'line_of_credit']);

export interface LedgerCoverage {
  windows: ReadonlyMap<string, AccountWindow>;
  /** First and last covered day across spending accounts. Null when there are no transactions. */
  from: CalendarDate | null;
  through: CalendarDate | null;
  /** Days between those two that no spending account covers. */
  gaps: readonly DateSpan[];
  /** Spending accounts together. */
  range: (start: CalendarDate, end: CalendarDate) => RangeCoverage;
  month: (month: MonthKey) => RangeCoverage;
  /** Only the named accounts. Accounts without any transactions are ignored. */
  accounts: (ids: readonly string[], start: CalendarDate, end: CalendarDate) => RangeCoverage;
  /** The completely covered months before `month`, newest first, looking back `count` months. */
  completeMonthsBefore: (month: MonthKey, count: number) => MonthKey[];
}

/** A new account's first transaction usually posts within its first statement cycle. */
const OPENING_GRACE_DAYS = 35;

function widen(map: Map<string, DateSpan>, key: string, from: CalendarDate, through: CalendarDate): void {
  const existing = map.get(key);
  map.set(key, existing ? { from: minDate(existing.from, from), through: maxDate(existing.through, through) } : { from, through });
}

/** Imports made before coverage was recorded: one import can span several accounts (same time, same file). */
const importGroup = (batch: { createdAt: string; fileName: string }) => `${batch.createdAt}|${batch.fileName}`;

function accountWindows(db: Db, accounts: readonly AccountRow[], rows: readonly TransactionRowDb[], labelOf: (row: AccountRow) => string): Map<string, AccountWindow> {
  const institutions = new Map(listInstitutions(db).map((i) => [i.id, i]));
  const batches = db.select().from(t.importBatches).all().filter((b) => b.status === 'committed');
  const batchById = new Map(batches.map((b) => [b.id, b]));
  const openedOn = new Map(
    db
      .select()
      .from(t.accountTerms)
      .all()
      .flatMap((term) => (term.key === 'origination_date' && term.status === 'active' && term.dateValue ? [[term.accountId, term.dateValue] as const] : [])),
  );
  const institutionOf = new Map(accounts.map((a) => [a.id, a.institutionId]));

  const byAccount = new Map<string, DateSpan>();
  const byInstitution = new Map<string, DateSpan>();
  const byImportGroup = new Map<string, DateSpan>();
  const unbatched = new Map<string, DateSpan>();
  for (const row of rows) {
    widen(byAccount, row.accountId, row.date, row.date);
    const institutionId = institutionOf.get(row.accountId);
    const batch = row.importBatchId ? batchById.get(row.importBatchId) : undefined;
    if (institutionId) widen(byInstitution, institutionId, row.date, row.date);
    if (batch) widen(byImportGroup, importGroup(batch), row.date, row.date);
    if (!institutionId && !batch) widen(unbatched, 'all', row.date, row.date);
  }

  const windows = new Map<string, AccountWindow>();
  for (const account of accounts) {
    const own = byAccount.get(account.id);
    const spans: DateSpan[] = [];
    for (const batch of batches.filter((b) => b.accountId === account.id)) {
      const group = byImportGroup.get(importGroup(batch));
      const from = batch.coversFrom ?? group?.from;
      const through = batch.coversThrough ?? group?.through;
      if (from && through) spans.push({ from, through });
    }
    const institution = account.institutionId ? institutions.get(account.institutionId) : undefined;
    if (institution && own) {
      // The bank sends every account's history from the same day, so a quiet account is still covered.
      const shared = byInstitution.get(institution.id) ?? own;
      spans.push({ from: shared.from, through: institution.lastSuccessfulSyncAt ? instantToCalendarDate(institution.lastSuccessfulSyncAt) : own.through });
    }
    const loose = unbatched.get('all');
    if (spans.length === 0 && own && loose) spans.push(loose);
    const window = windowFromSpans(spans);
    if (!window) continue;
    const opened = openedOn.get(account.id);
    windows.set(account.id, {
      accountId: account.id,
      label: labelOf(account),
      ...window,
      nothingEarlier: opened !== undefined && window.from <= addDays(opened, OPENING_GRACE_DAYS),
      nothingLater: account.retiredAt !== null,
    });
  }
  for (const account of accounts) {
    if (account.supersededByAccountId === null) continue;
    const current = windows.get(account.supersededByAccountId);
    if (!current) continue;
    const joined = joinWindows(current, windows.get(account.id));
    // A merge moves the opening date to the linked account, so judge the joined history against it.
    const opened = openedOn.get(current.accountId) ?? openedOn.get(account.id);
    windows.set(current.accountId, { ...joined, nothingEarlier: opened !== undefined && joined.from <= addDays(opened, OPENING_GRACE_DAYS) });
    windows.delete(account.id);
  }
  return windows;
}

export function buildCoverage(
  db: Db,
  args: { accounts: readonly AccountRow[]; rows: readonly TransactionRowDb[]; today: CalendarDate; graceDays: number; labelOf: (row: AccountRow) => string },
): LedgerCoverage {
  const windows = accountWindows(db, args.accounts, args.rows, args.labelOf);
  const options: CoverageOptions = { today: args.today, graceDays: args.graceDays };
  const spending = args.accounts.filter((a) => SPENDING_ROLES.has(a.role)).flatMap((a) => windows.get(a.id) ?? []);
  const together = windowFromSpans(spending.flatMap(coveredSpans));
  const month = (key: MonthKey) => rangeCoverage(spending, monthStart(key), endOfMonth(monthStart(key)), options);
  return {
    windows,
    from: together?.from ?? null,
    through: together?.through ?? null,
    gaps: together?.gaps ?? [],
    range: (start, end) => rangeCoverage(spending, start, end, options),
    month,
    accounts: (ids, start, end) => rangeCoverage(ids.flatMap((id) => windows.get(id) ?? []), start, end, options),
    completeMonthsBefore: (key, count) => Array.from({ length: count }, (_, i) => addMonthsToKey(key, -(i + 1))).filter((m) => month(m).status === 'complete'),
  };
}
