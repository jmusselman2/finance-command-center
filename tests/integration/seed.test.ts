import { describe, expect, it } from 'vitest';
import { sumCents } from '@shared/money/cents';
import { loadLedger } from '@server/services/ledger';
import * as t from '@server/db/schema';
import { demoDb, TODAY } from '../helpers/db';

describe('demo seed', () => {
  it('is deterministic: two seeds on the same day produce identical transactions', () => {
    const a = demoDb().db.select().from(t.transactions).all();
    const b = demoDb().db.select().from(t.transactions).all();
    const strip = (rows: typeof a) => rows.map((r) => [r.id, r.date, r.amountCents, r.merchantName, r.categoryId, r.pending, r.irregular]);
    expect(strip(a)).toEqual(strip(b));
    expect(a.length).toBeGreaterThan(800);
  });

  it('contains the required edge cases', () => {
    const { db } = demoDb();
    const ledger = loadLedger(db, TODAY);
    const txns = ledger.transactions;
    // refund (positive amount in an expense category)
    expect(txns.some((x) => x.amount > 0 && x.categoryId === 'shopping')).toBe(true);
    // split: children sum to parent
    const parent = txns.find((x) => x.isSplitParent)!;
    const children = txns.filter((x) => x.parentId === parent.id);
    expect(children.length).toBe(2);
    expect(sumCents(children.map((c) => c.amount))).toBe(parent.amount);
    // pending rows
    expect(txns.filter((x) => x.pending).length).toBe(2);
    // one-to-many match: a match with 3 legs
    const legsByMatch = new Map<string, number>();
    for (const x of txns) if (x.transferMatchId) legsByMatch.set(x.transferMatchId, (legsByMatch.get(x.transferMatchId) ?? 0) + 1);
    expect([...legsByMatch.values()].some((n) => n === 3)).toBe(true);
    // stale manual, unknown balance
    expect([...ledger.figures.values()].some((f) => f.status === 'stale' && f.provenance?.source === 'manual')).toBe(true);
    expect([...ledger.figures.values()].some((f) => f.status === 'unknown')).toBe(true);
    // rate conflict: two active interest_rate terms with different values on one account
    const rateTerms = ledger.terms.filter((x) => x.key === 'interest_rate' && x.status === 'active');
    expect(new Set(rateTerms.map((x) => x.rateBps)).size).toBe(2);
    // unusual large purchase
    expect(txns.some((x) => x.merchantName === 'Brightline Electronics' && x.amount === -124900)).toBe(true);
    // split paycheck recognised; annual deposit irregular
    expect(ledger.paychecks.paychecks.length).toBeGreaterThan(30);
    expect(ledger.paychecks.paychecks.every((p) => p.legIds.length === 2)).toBe(true);
    const irregular = txns.filter((x) => x.irregular);
    expect(irregular.length).toBeGreaterThanOrEqual(1);
    expect(irregular.every((x) => x.amount === 361520)).toBe(true);
    expect(ledger.payday?.nextPayday).toBe('2026-12-18');
  });
});
