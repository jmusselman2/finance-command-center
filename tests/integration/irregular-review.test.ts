import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as t from '@server/db/schema';
import { loadLedger, reclassify } from '@server/services/ledger';
import { overview } from '@server/services/overview';
import { listTransactionRows, patchTransaction } from '@server/services/transactions';
import { zTransactionFilters } from '@shared/schemas/api';
import { demoDb, NOW_ISO, TODAY } from '../helpers/db';

/** A flag that migration 0002 carried over: kept as the user's, but listed so it can be checked. */
function carriedOverFlag() {
  const { db } = demoDb();
  const id = loadLedger(db, TODAY).paychecks.paychecks[0]!.legIds[0]!;
  db.update(t.transactions).set({ irregular: true, irregularSource: 'user', irregularReviewPending: true }).where(eq(t.transactions.id, id)).run();
  return { db, id };
}
const row = (db: ReturnType<typeof demoDb>['db'], id: string) => db.select().from(t.transactions).where(eq(t.transactions.id, id)).get()!;
const reviewList = (db: ReturnType<typeof demoDb>['db']) =>
  listTransactionRows(db, loadLedger(db, TODAY), zTransactionFilters.parse({ irregularReviewOnly: true })).rows;
const reviewItem = (db: ReturnType<typeof demoDb>['db']) => overview(db, loadLedger(db, TODAY)).attention.find((item) => item.kind === 'irregular_review');

describe('irregular flags carried over by the upgrade', () => {
  it('are listed for review, and only they are', () => {
    const { db, id } = carriedOverFlag();
    expect(reviewList(db).map((r) => [r.id, r.irregular, r.irregularReviewPending])).toEqual([[id, true, true]]);
  });
  it('stay flagged and listed through a reclassify', () => {
    const { db, id } = carriedOverFlag();
    reclassify(db, TODAY);
    expect(row(db, id)).toMatchObject({ irregular: true, irregularSource: 'user', irregularReviewPending: true });
  });
  it('keeping the flag leaves it set and takes it off the list', () => {
    const { db, id } = carriedOverFlag();
    patchTransaction(db, id, { irregular: true }, NOW_ISO);
    expect(row(db, id)).toMatchObject({ irregular: true, irregularSource: 'user', irregularReviewPending: false });
    expect(reviewList(db)).toEqual([]);
  });
  it('marking it regular clears the flag and takes it off the list', () => {
    const { db, id } = carriedOverFlag();
    patchTransaction(db, id, { irregular: false }, NOW_ISO);
    expect(row(db, id)).toMatchObject({ irregular: false, irregularSource: 'user', irregularReviewPending: false });
    expect(reviewList(db)).toEqual([]);
  });
  it('a flag hidden by an account merge isn’t counted until the merge is undone', () => {
    const { db, id } = carriedOverFlag();
    const flagged = row(db, id);
    // A linked account whose own data starts before the flagged row takes over from the row's account.
    const linked = db.select().from(t.transactions).all().find((r) => r.accountId !== flagged.accountId && r.date < flagged.date)!.accountId;
    db.update(t.accounts).set({ supersededByAccountId: linked }).where(eq(t.accounts.id, flagged.accountId)).run();
    expect(reviewList(db)).toEqual([]);
    expect(reviewItem(db)).toBeUndefined();
    db.update(t.accounts).set({ supersededByAccountId: null }).where(eq(t.accounts.id, flagged.accountId)).run();
    expect(reviewList(db).map((r) => r.id)).toEqual([id]);
    expect(reviewItem(db)).toMatchObject({ title: '1 irregular-income flag to check' });
  });
  it('the overview asks for a check until every carried-over flag is reviewed', () => {
    const { db, id } = carriedOverFlag();
    expect(reviewItem(db)).toMatchObject({
      title: '1 irregular-income flag to check',
      action: { label: 'Review', href: '/transactions?irregular-review=1' },
    });
    patchTransaction(db, id, { irregular: true }, NOW_ISO);
    expect(reviewItem(db)).toBeUndefined();
  });
});
