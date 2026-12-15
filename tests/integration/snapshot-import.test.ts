import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as t from '@server/db/schema';
import type { Db } from '@server/db/client';
import { commitImport, listBatches } from '@server/import/importService';
import { commitSnapshot, previewSnapshot, undoSnapshot } from '@server/import/snapshotImport';
import { addTerm, preferTerm, updateManualBalance } from '@server/services/accounts';
import { loadLedger } from '@server/services/ledger';
import { matchTransfer, patchTransaction } from '@server/services/transactions';
import { calendarDate as d } from '@shared/dates/calendar';
import { demoDb, emptyDb, TODAY } from '../helpers/db';
import { getJson, sendJson, testApp } from '../helpers/app';
import { account, addAccounts, BROKERAGE, CARD, CHECKING, holding, snapshotText, txn, type FileParts } from '../helpers/snapshotFile';

let tick = 0;
/** Each write gets its own instant, as it would in real life. */
const now = () => new Date(Date.UTC(2026, 11, 13, 18, 0, tick++)).toISOString();

function setup() {
  const { db } = emptyDb();
  const ids = addAccounts(db);
  const request = (date: string, parts: FileParts = {}) => ({ fileName: `${date}.json`, content: snapshotText(date, parts) });
  return {
    db,
    ids,
    preview: (date: string, parts?: FileParts) => previewSnapshot(db, request(date, parts), TODAY),
    load: (date: string, parts?: FileParts) => commitSnapshot(db, request(date, parts), TODAY, now()),
  };
}
const balance = (db: Db, id: string) => db.select().from(t.accountBalances).where(eq(t.accountBalances.accountId, id)).get();
const rowsOf = (db: Db, id: string) => db.select().from(t.transactions).where(eq(t.transactions.accountId, id)).all();
const rowNamed = (db: Db, description: string) => db.select().from(t.transactions).where(eq(t.transactions.description, description)).get()!;
const activeTerm = (db: Db, id: string, key: 'purchase_apr') => db.select().from(t.accountTerms).where(and(eq(t.accountTerms.accountId, id), eq(t.accountTerms.key, key), eq(t.accountTerms.status, 'active'))).all();
const typeBalance = (db: Db, id: string, amount: string, asOf: string) =>
  updateManualBalance(db, id, { known: true, amount, unknownReason: '', asOf: d(asOf), confidence: 'user_confirmed', evidenceNote: '' }, now());
const typeApr = (db: Db, id: string, value: string, asOf: string) => addTerm(db, id, { key: 'purchase_apr', value, label: '', asOf: d(asOf), confidence: 'user_confirmed', evidenceNote: '' }, now());
/** Everything undo has to put back. Timestamps that only record "last touched" are left out. */
const state = (db: Db) => ({
  balances: db.select().from(t.accountBalances).all(),
  history: db.select().from(t.balanceSnapshots).all().map(({ id: _id, ...row }) => row).sort((a, b) => `${a.accountId}${a.date}`.localeCompare(`${b.accountId}${b.date}`)),
  terms: db.select().from(t.accountTerms).all(),
  holdings: db.select().from(t.holdings).all().map(({ id: _id, ...row }) => row),
  transactions: db.select().from(t.transactions).all().map(({ updatedAt: _u, transferMatchId, ...row }) => ({ ...row, matched: transferMatchId !== null })),
});

describe('importing a dashboard file', () => {
  it('updates balances, details, holdings and transactions, with this app’s signs', () => {
    const { db, ids, load } = setup();
    load('2026-11-24', {
      accounts: [CHECKING(1015.64), CARD(200.1, { creditLimit: 5000, apr: 19.99, dueDate: '2026-12-05' }), BROKERAGE(500)],
      transactions: [txn('a', 'card', '2026-11-20', 50.25), txn('b', 'chk', '2026-11-20', -900, { classification: 'income' })],
      investmentHoldings: [holding('inv', 'VTI', 500)],
    });
    expect(balance(db, ids.chk)).toMatchObject({ amountCents: 101564, asOf: '2026-11-24', source: 'manual', confidence: 'conditional' });
    expect(balance(db, ids.card)?.amountCents).toBe(20010);
    expect(activeTerm(db, ids.card, 'purchase_apr')[0]?.rateBps).toBe(1999);
    expect(rowNamed(db, 'Shop a')).toMatchObject({ amountCents: -5025, categoryId: 'groceries', categorySource: 'import' });
    expect(rowNamed(db, 'Shop b')).toMatchObject({ amountCents: 90000, categoryId: 'paycheck' });
    expect(loadLedger(db, TODAY).holdings.map((h) => h.value)).toEqual([50000]);
  });

  it('the same file again has nothing to import', () => {
    const { db, preview, load } = setup();
    const parts = { transactions: [txn('a', 'card', '2026-11-20', 5)], investmentHoldings: [holding('inv', 'VTI', 500)] };
    load('2026-11-24', parts);
    const before = state(db);
    expect(preview('2026-11-24', parts)).toMatchObject({ hasChanges: false, newCount: 0, duplicateCount: 1, categoryChanges: [], warnings: [] });
    expect(() => load('2026-11-24', parts)).toThrow(/nothing new/iu);
    expect(state(db)).toEqual(before);
  });

  it('previewing writes nothing', () => {
    const { db, preview } = setup();
    const before = state(db);
    expect(preview('2026-11-24', { transactions: [txn('a', 'card', '2026-11-20', 5)] }).hasChanges).toBe(true);
    expect(state(db)).toEqual(before);
  });

  it('refuses demo data and files dated after today', () => {
    const request = { fileName: 'x.json', content: snapshotText('2026-11-24') };
    expect(() => previewSnapshot(demoDb().db, request, TODAY)).toThrow(/demo data/u);
    expect(() => setup().preview('2026-12-14')).toThrow(/after today/u);
  });
});

describe('accounts', () => {
  it('skips accounts it can’t safely update, with a reason, and skips their transactions', () => {
    const { db, ids, preview } = setup();
    db.update(t.accounts).set({ isManual: false }).where(eq(t.accounts.id, ids.chk)).run();
    db.update(t.accounts).set({ retiredAt: now() }).where(eq(t.accounts.id, ids.inv)).run();
    const result = preview('2026-11-24', {
      accounts: [CHECKING(), BROKERAGE(), CARD(1, { active: false }), account('new', '9876', 'checking', 5)],
      transactions: [txn('a', 'chk', '2026-11-20', 5), txn('b', 'new', '2026-11-20', 5)],
    });
    expect(result.accounts.map((a) => a.skipReason)).toEqual([expect.stringMatching(/linked/iu), expect.stringMatching(/retired/iu), expect.stringMatching(/inactive/iu), expect.stringMatching(/not in the app/iu)]);
    expect(result).toMatchObject({ newCount: 0, skippedAccountTransactions: 2, hasChanges: false });
  });

  it('never matches a debt to an asset that shares its last 4', () => {
    const { preview } = setup();
    expect(preview('2026-11-24', { accounts: [account('x', '1111', 'credit_card', 50)] }).accounts[0]?.skipReason).toMatch(/not in the app/iu);
  });

  it('skips both when two accounts in the file match the same one', () => {
    const { preview } = setup();
    const result = preview('2026-11-24', { accounts: [CHECKING(1), account('chk2', '1111', 'checking', 2)] });
    expect(result.accounts.every((a) => /same account/iu.test(a.skipReason ?? ''))).toBe(true);
  });
});

describe('balances', () => {
  it('the newer date wins, and the file’s point still joins the history', () => {
    const { db, ids, load, preview } = setup();
    typeBalance(db, ids.chk, '700', '2026-12-01');
    expect(preview('2026-11-24').accounts[0]?.balance).toMatchObject({ status: 'kept', beforeCents: 70000 });
    load('2026-11-24');
    expect(balance(db, ids.chk)).toMatchObject({ amountCents: 70000, asOf: '2026-12-01' });
    expect(db.select().from(t.balanceSnapshots).where(and(eq(t.balanceSnapshots.accountId, ids.chk), eq(t.balanceSnapshots.date, d('2026-11-24')))).get()?.amountCents).toBe(100000);
    load('2026-12-05', { accounts: [CHECKING(800)] });
    expect(balance(db, ids.chk)).toMatchObject({ amountCents: 80000, asOf: '2026-12-05' });
  });

  it('on the same day, a balance typed here wins but a corrected file replaces an earlier file', () => {
    const { db, ids, load } = setup();
    typeBalance(db, ids.chk, '700', '2026-11-24');
    load('2026-11-24');
    expect(balance(db, ids.chk)?.amountCents).toBe(70000);
    load('2026-11-24', { accounts: [CARD(222)] });
    expect(balance(db, ids.card)?.amountCents).toBe(22200);
  });

  it('a null balance changes nothing, and never becomes $0.00', () => {
    const { db, ids, load, preview } = setup();
    load('2026-11-24');
    expect(preview('2026-12-01', { accounts: [CHECKING(null)] })).toMatchObject({ hasChanges: false });
    expect(balance(db, ids.chk)?.amountCents).toBe(100000);
  });

  it('a hand-kept balance repeated in a newer file keeps its old date, and doesn’t undo an edit made here', () => {
    const { db, ids, load, preview } = setup();
    const kept = (amount: number) => ({ accounts: [CARD(amount, { basis: 'Manually maintained' })] });
    load('2026-11-24', kept(200));
    expect(preview('2026-12-05', kept(200)).accounts[0]?.balance?.status).toBe('same');
    typeBalance(db, ids.card, '150', '2026-12-01');
    expect(preview('2026-12-05', kept(200))).toMatchObject({ hasChanges: false });
    load('2026-12-05', kept(90));
    expect(balance(db, ids.card)).toMatchObject({ amountCents: 9000, asOf: '2026-12-05', confidence: 'user_confirmed' });
  });

  it('a retrieved balance that hasn’t moved gets the newer date', () => {
    const { db, ids, load, preview } = setup();
    load('2026-11-24');
    expect(preview('2026-12-05').accounts[0]?.balance?.status).toBe('refreshed');
    load('2026-12-05');
    expect(balance(db, ids.chk)?.asOf).toBe('2026-12-05');
  });
});

describe('details', () => {
  const card = (apr: number) => ({ accounts: [CARD(200, { apr })] });
  it('a changed detail replaces the old one', () => {
    const { db, ids, load, preview } = setup();
    load('2026-11-24', card(19.99));
    expect(preview('2026-12-05', card(21.5)).accounts[0]?.details).toEqual([{ label: 'Purchase APR', before: '19.99%', after: '21.50%' }]);
    load('2026-12-05', card(21.5));
    expect(activeTerm(db, ids.card, 'purchase_apr').map((x) => x.rateBps)).toEqual([2150]);
  });

  it('a repeated detail never replaces one changed here since', () => {
    const { db, ids, load } = setup();
    load('2026-11-24', card(19.99));
    typeApr(db, ids.card, '18', '2026-12-01');
    preferTerm(db, activeTerm(db, ids.card, 'purchase_apr').find((x) => x.rateBps === 1800)!.id);
    load('2026-12-05', card(19.99));
    expect(activeTerm(db, ids.card, 'purchase_apr').map((x) => x.rateBps)).toEqual([1800]);
    load('2026-12-06', card(19.99));
    expect(activeTerm(db, ids.card, 'purchase_apr').map((x) => x.rateBps)).toEqual([1800]);
  });

  it('leaves a conflict you haven’t settled alone', () => {
    const { db, ids, load } = setup();
    typeApr(db, ids.card, '18', '2026-11-01');
    typeApr(db, ids.card, '19', '2026-11-01');
    load('2026-12-05', card(21.5));
    expect(activeTerm(db, ids.card, 'purchase_apr').map((x) => x.rateBps)).toEqual([1800, 1900]);
  });
});

describe('transactions', () => {
  it('adds nothing twice when every ID changes, but does add a second identical purchase', () => {
    const { db, ids, load, preview } = setup();
    load('2026-11-24', { transactions: [txn('a', 'card', '2026-11-20', 5), txn('b', 'card', '2026-11-21', 7)] });
    const renamed = [txn('x', 'card', '2026-11-20', 5), txn('y', 'card', '2026-11-21', 7)];
    expect(preview('2026-12-05', { transactions: renamed })).toMatchObject({ newCount: 0, duplicateCount: 2 });
    load('2026-12-05', { transactions: [...renamed, txn('z', 'card', '2026-11-20', 5)] });
    expect(rowsOf(db, ids.card).map((r) => r.amountCents).sort()).toEqual([-500, -500, -700]);
  });

  it('recognizes rows that came from a CSV', () => {
    const { db, ids, preview } = setup();
    const mapping = { dateColumn: 'Date', descriptionColumn: 'Description', amountColumn: 'Amount', debitColumn: null, creditColumn: null, dateFormat: 'YYYY-MM-DD' as const, signConvention: 'inflow_positive' as const, hasHeader: true };
    commitImport(db, { fileName: 'a.csv', content: 'Date,Description,Amount\n2026-11-20,Corner shop,-5.00\n', accountId: ids.card, mapping }, TODAY, now());
    expect(preview('2026-11-24', { transactions: [txn('a', 'card', '2026-11-20', 5)] })).toMatchObject({ newCount: 0, duplicateCount: 1 });
  });

  it('skips pending rows, then adds them once they post', () => {
    const { db, ids, load, preview } = setup();
    expect(preview('2026-11-24', { transactions: [txn('a', 'card', '2026-11-24', 5, { pending: true })] })).toMatchObject({ newCount: 0, pendingSkipped: 1 });
    load('2026-12-05', { transactions: [txn('a', 'card', '2026-11-25', 6)] });
    expect(rowsOf(db, ids.card)).toHaveLength(1);
  });

  it('warns instead of changing a known transaction whose amount differs, and ignores a repeated ID', () => {
    const { db, load, preview } = setup();
    load('2026-11-24', { transactions: [txn('a', 'card', '2026-11-20', 5)] });
    const result = preview('2026-12-05', { transactions: [txn('a', 'card', '2026-11-20', 6), txn('b', 'card', '2026-11-22', 1), txn('b', 'card', '2026-11-22', 1)] });
    expect(result.newCount).toBe(1);
    expect(result.warnings).toEqual([expect.stringMatching(/repeats 1 transaction/iu), expect.stringMatching(/different date or amount/iu)]);
    expect(rowNamed(db, 'Shop a').amountCents).toBe(-500);
  });
});

describe('categories', () => {
  const groceries = [txn('a', 'card', '2026-11-20', 5)];
  const dining = [txn('a', 'card', '2026-11-20', 5, { category: 'dining_drinks' })];

  it('a correction made in ChatGPT updates the app', () => {
    const { db, load, preview } = setup();
    load('2026-11-24', { transactions: groceries });
    expect(preview('2026-12-05', { transactions: dining }).categoryChanges).toEqual([expect.objectContaining({ beforeCategoryId: 'groceries', afterCategoryId: 'dining' })]);
    load('2026-12-05', { transactions: dining });
    expect(rowNamed(db, 'Shop a').categoryId).toBe('dining');
  });

  it('a category picked here is never overwritten, even one that agreed with the file', () => {
    const { db, load, preview } = setup();
    load('2026-11-24', { transactions: groceries });
    patchTransaction(db, rowNamed(db, 'Shop a').id, { categoryId: 'groceries' }, now());
    expect(preview('2026-12-05', { transactions: dining }).categoryChanges).toEqual([]);
    patchTransaction(db, rowNamed(db, 'Shop a').id, { categoryId: 'shopping' }, now());
    load('2026-12-05', { transactions: dining });
    expect(rowNamed(db, 'Shop a').categoryId).toBe('shopping');
  });

  it('a category confirmed in ChatGPT can still be corrected there', () => {
    const { db, load } = setup();
    const confirmed = { classificationBasis: 'User-confirmed' };
    load('2026-11-24', { transactions: [{ ...groceries[0]!, ...confirmed }] });
    load('2026-12-05', { transactions: [{ ...dining[0]!, ...confirmed }] });
    expect(rowNamed(db, 'Shop a')).toMatchObject({ categoryId: 'dining', categorySource: 'user' });
  });

  it('a merchant rule wins over the file', () => {
    const { db, load, preview } = setup();
    db.insert(t.merchantRules).values({ id: 'r', matchType: 'contains', pattern: 'shop a', categoryId: 'travel', createdAt: now() }).run();
    load('2026-11-24', { transactions: groceries });
    expect(rowNamed(db, 'Shop a').categoryId).toBe('travel');
    expect(preview('2026-12-05', { transactions: dining }).categoryChanges).toEqual([]);
  });

  it('never clears a category, and leaves transfers you matched by hand alone', () => {
    const { db, load, preview } = setup();
    load('2026-11-24', { transactions: [...groceries, txn('c', 'chk', '2026-11-20', -5, { classification: 'uncertain' })] });
    expect(preview('2026-12-05', { transactions: [txn('a', 'card', '2026-11-20', 5, { classification: 'uncertain' })] }).categoryChanges).toEqual([]);
    matchTransfer(db, [rowNamed(db, 'Shop a').id, rowNamed(db, 'Shop c').id], now());
    expect(preview('2026-12-05', { transactions: dining }).categoryChanges).toEqual([]);
  });

  it('unpicks an automatic transfer match when the file says it was spending after all', () => {
    const { db, load } = setup();
    const pair = (classification: string) => [txn('out', 'chk', '2026-11-20', 75, { classification, description: 'Out' }), txn('in', 'card', '2026-11-20', -75, { classification: 'debt_credit', description: 'In' })];
    load('2026-11-24', { transactions: pair('card_payment') });
    expect(rowNamed(db, 'Out').transferMatchId).not.toBeNull();
    load('2026-12-05', { transactions: pair('spending') });
    expect(rowNamed(db, 'Out')).toMatchObject({ categoryId: 'groceries', transferMatchId: null });
    expect(rowNamed(db, 'In').transferMatchId).toBeNull();
  });
});

describe('holdings and coverage', () => {
  it('replaces holdings per account, and keeps them when the file lists none', () => {
    const { db, load, preview } = setup();
    load('2026-11-24', { investmentHoldings: [holding('inv', 'VTI', 500), holding('inv', 'BND', 100)] });
    load('2026-12-05', { investmentHoldings: [holding('inv', 'VTI', 650)] });
    expect(loadLedger(db, TODAY).holdings.map((h) => [h.symbol, h.value])).toEqual([['VTI', 65000]]);
    const empty = preview('2026-12-06');
    expect(empty.holdingsReplaced).toBe(0);
    expect(empty.warnings).toEqual([expect.stringMatching(/no holdings/iu)]);
  });

  it('records the dates the file covers, so a quiet stretch isn’t missing data', () => {
    const { db, ids, load } = setup();
    const dataCoverage = { startDate: '2026-11-01', endDate: '2026-11-30', transactionAccountIds: ['chk', 'card'] };
    load('2026-11-30', { transactions: [txn('a', 'card', '2026-11-20', 5)], dataCoverage });
    const { coverage } = loadLedger(db, TODAY);
    expect(coverage.windows.get(ids.chk)).toMatchObject({ from: '2026-11-01', through: '2026-11-30' });
    expect(coverage.month('2026-11').status).toBe('complete');
  });

  it('a gap shared by several accounts is one warning', () => {
    const { load, preview } = setup();
    const covers = (startDate: string, endDate: string) => ({ dataCoverage: { startDate, endDate, transactionAccountIds: ['chk', 'card'] } });
    load('2026-11-10', covers('2026-11-01', '2026-11-10'));
    expect(preview('2026-11-30', covers('2026-11-12', '2026-11-30')).warnings).toEqual(['Neither the app nor this file has transactions for Nov 11 (2 accounts). Those days will show as missing.']);
  });

  it('warns about a gap since the last covered day', () => {
    const { db, load, preview } = setup();
    const covers = (startDate: string, endDate: string) => ({ dataCoverage: { startDate, endDate, transactionAccountIds: ['card'] }, transactions: [txn(startDate, 'card', startDate, 5)] });
    load('2026-11-10', covers('2026-11-01', '2026-11-10'));
    expect(preview('2026-11-30', covers('2026-11-11', '2026-11-30')).warnings).toEqual([]);
    expect(preview('2026-11-30', covers('2026-11-20', '2026-11-30')).warnings).toEqual([expect.stringMatching(/Nov 11.*Nov 19/u)]);

    // Once imported, the gap shows as missing and isn't announced again. A later file can fill it.
    load('2026-11-30', covers('2026-11-20', '2026-11-30'));
    expect(loadLedger(db, TODAY).coverage.month('2026-11')).toMatchObject({ status: 'partial', note: 'No data for Nov 11 – Nov 19, 2026.' });
    expect(preview('2026-12-01', covers('2026-11-20', '2026-12-01')).warnings).toEqual([]);
    const filler = { dataCoverage: { startDate: '2026-11-11', endDate: '2026-11-19', transactionAccountIds: ['card'] } };
    expect(preview('2026-11-30', filler)).toMatchObject({ newCount: 0, hasChanges: true, warnings: [] });
    load('2026-11-30', filler);
    expect(loadLedger(db, TODAY).coverage.month('2026-11').status).toBe('complete');
  });
});

describe('an older file', () => {
  it('adds missing transactions but rolls nothing back', () => {
    const { db, ids, load } = setup();
    const at = (apr: number, value: number, category: string) => ({
      accounts: [CHECKING(value), CARD(value, { apr }), BROKERAGE(value)],
      transactions: [txn('a', 'card', '2026-11-20', 5, { category })],
      investmentHoldings: [holding('inv', 'VTI', value)],
    });
    load('2026-12-05', at(21.5, 900, 'dining_drinks'));
    const older = at(19.99, 800, 'groceries');
    const result = load('2026-11-24', { ...older, transactions: [...older.transactions, txn('old', 'card', '2026-11-02', 3)] });
    expect(result.added).toBe(1);
    expect(balance(db, ids.chk)).toMatchObject({ amountCents: 90000, asOf: '2026-12-05' });
    expect(activeTerm(db, ids.card, 'purchase_apr').map((x) => x.rateBps)).toEqual([2150]);
    expect(rowNamed(db, 'Shop a').categoryId).toBe('dining');
    expect(loadLedger(db, TODAY).holdings.map((h) => h.value)).toEqual([90000]);
  });
});

describe('undo', () => {
  const first = { accounts: [CHECKING(1000), CARD(200, { apr: 19.99 }), BROKERAGE(500)], transactions: [txn('a', 'card', '2026-11-20', 5), txn('p', 'chk', '2026-11-23', 75, { classification: 'uncertain', description: 'Card payment' })], investmentHoldings: [holding('inv', 'VTI', 500)] };
  const second = {
    accounts: [CHECKING(1100), CARD(250, { apr: 21.5 }), BROKERAGE(600)],
    transactions: [txn('a', 'card', '2026-11-20', 5, { category: 'dining_drinks' }), txn('p', 'chk', '2026-11-23', 75, { classification: 'uncertain', description: 'Card payment' }), txn('q', 'card', '2026-11-25', -75, { classification: 'debt_credit' })],
    investmentHoldings: [holding('inv', 'VTI', 600)],
  };

  it('puts everything back, and the file can be imported again', () => {
    const { db, load, preview } = setup();
    const empty = state(db);
    const one = load('2026-11-24', first);
    const before = state(db);
    const two = load('2026-12-05', second);
    expect(rowNamed(db, 'Card payment').transferMatchId).not.toBeNull();
    expect(() => undoSnapshot(db, one.importId, TODAY, now())).toThrow(/newer/u);
    undoSnapshot(db, two.importId, TODAY, now());
    expect(state(db)).toEqual(before);
    expect(preview('2026-12-05', second)).toMatchObject({ hasChanges: true, newCount: 1 });
    undoSnapshot(db, one.importId, TODAY, now());
    expect(state(db)).toEqual(empty);
    expect(() => undoSnapshot(db, one.importId, TODAY, now())).toThrow(/already/u);
  });

  it('keeps what you changed here after the import', () => {
    const { db, ids, load } = setup();
    load('2026-11-24', first);
    const two = load('2026-12-05', second);
    typeBalance(db, ids.chk, '42', '2026-12-10');
    patchTransaction(db, rowNamed(db, 'Shop a').id, { categoryId: 'travel' }, now());
    undoSnapshot(db, two.importId, TODAY, now());
    expect(balance(db, ids.chk)?.amountCents).toBe(4200);
    expect(rowNamed(db, 'Shop a').categoryId).toBe('travel');
    expect(balance(db, ids.card)?.amountCents).toBe(20000);
  });

  it('shows one history entry per file, undoable only while it is the newest', () => {
    const { db, load } = setup();
    load('2026-11-24', first);
    load('2026-12-05', second);
    expect(listBatches(db)).toEqual([
      expect.objectContaining({ format: 'json', fileName: '2026-12-05.json', rowCount: 1, canUndo: true }),
      expect.objectContaining({ format: 'json', fileName: '2026-11-24.json', rowCount: 2, canUndo: false }),
    ]);
  });
});

describe('over HTTP', () => {
  it('previews, imports, lists and undoes a file', async () => {
    const { app, ctx } = testApp({ demo: false });
    addAccounts(ctx.handle.db);
    const body = { fileName: 'nov.json', content: snapshotText('2026-11-24', { transactions: [txn('a', 'card', '2026-11-20', 5)] }) };
    expect(await sendJson(app, 'POST', '/api/import/snapshot/preview', body)).toMatchObject({ status: 200, body: { hasChanges: true, newCount: 1 } });
    expect(await sendJson(app, 'POST', '/api/import/snapshot/commit', body)).toMatchObject({ status: 200, body: { added: 1, balances: 3 } });
    const [entry] = (await getJson(app, '/api/import/batches')) as Array<{ id: string }>;
    expect(await sendJson(app, 'POST', `/api/import/batches/${entry?.id}/undo`, {})).toMatchObject({ status: 200, body: { removed: 1 } });
    expect(await sendJson(app, 'POST', `/api/import/batches/${entry?.id}/undo`, {})).toMatchObject({ status: 400 });
    expect(await sendJson(app, 'POST', '/api/import/snapshot/preview', { ...body, content: '{}' })).toMatchObject({ status: 400, body: { error: expect.stringMatching(/ChatGPT dashboard export/u) } });
  });
});
