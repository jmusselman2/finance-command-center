import { centsToDecimalString, cents } from '@shared/money/cents';
import type { Db } from '../db/client';
import * as t from '../db/schema';
import { accountLabel } from './ledger';

function csvCell(value: string | number | boolean | null | undefined): string {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(headers: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null | undefined>>): string {
  return [headers.join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n') + '\r\n';
}

/** Full export. Access tokens are NEVER exported. */
export function exportJson(db: Db): Record<string, unknown> {
  return {
    exportedAt: new Date().toISOString(),
    format: 'finance-command-center/v1',
    moneyUnit: 'integer cents',
    rateUnit: 'basis points',
    institutions: db
      .select()
      .from(t.institutions)
      .all()
      .map(({ accessTokenEncrypted: _token, cursor: _cursor, ...rest }) => rest),
    accounts: db.select().from(t.accounts).all(),
    accountBalances: db.select().from(t.accountBalances).all(),
    balanceSnapshots: db.select().from(t.balanceSnapshots).all(),
    accountTerms: db.select().from(t.accountTerms).all(),
    promos: db.select().from(t.promos).all(),
    categories: db.select().from(t.categories).all(),
    merchantRules: db.select().from(t.merchantRules).all(),
    transactions: db.select().from(t.transactions).all(),
    transferMatches: db.select().from(t.transferMatches).all(),
    rejectedTransferPairs: db.select().from(t.rejectedTransferPairs).all(),
    budgets: db.select().from(t.budgets).all(),
    sinkingFunds: db.select().from(t.sinkingFunds).all(),
    goals: db.select().from(t.goals).all(),
    goalContributions: db.select().from(t.goalContributions).all(),
    holdings: db.select().from(t.holdings).all(),
    recurringDecisions: db.select().from(t.recurringDecisions).all(),
    reviews: db.select().from(t.reviews).all(),
    importBatches: db.select().from(t.importBatches).all(),
    snapshotImports: db.select().from(t.snapshotImports).all(),
    settings: db.select().from(t.settings).all(),
  };
}

export function exportTransactionsCsv(db: Db): string {
  const accounts = new Map(db.select().from(t.accounts).all().map((a) => [a.id, a]));
  const categories = new Map(db.select().from(t.categories).all().map((c) => [c.id, c.name]));
  const rows = db
    .select()
    .from(t.transactions)
    .all()
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((r) => {
      const account = accounts.get(r.accountId);
      return [
        r.id,
        r.date,
        account ? accountLabel(account) : r.accountId,
        r.merchantName,
        r.description,
        centsToDecimalString(cents(r.amountCents)),
        r.categoryId ? (categories.get(r.categoryId) ?? r.categoryId) : '',
        r.pending ? 'yes' : 'no',
        r.transferMatchId ? 'yes' : 'no',
        r.parentId ?? '',
        r.isSplitParent ? 'yes' : 'no',
        r.irregular ? 'yes' : 'no',
        (JSON.parse(r.tagsJson) as string[]).join(' '),
        r.notes ?? '',
      ];
    });
  return toCsv(['id', 'date', 'account', 'merchant', 'description', 'amount', 'category', 'pending', 'transfer', 'split_parent_id', 'is_split_parent', 'irregular', 'tags', 'notes'], rows);
}

export function exportAccountsCsv(db: Db): string {
  const balances = new Map(db.select().from(t.accountBalances).all().map((b) => [b.accountId, b]));
  const rows = db
    .select()
    .from(t.accounts)
    .all()
    .map((a) => {
      const b = balances.get(a.id);
      return [
        a.id,
        a.institutionName,
        a.name,
        a.mask ?? '',
        a.role,
        a.side,
        a.isManual ? 'manual' : 'linked',
        b?.amountCents === null || b?.amountCents === undefined ? 'unknown' : centsToDecimalString(cents(b.amountCents)),
        b?.source ?? '',
        b?.asOf ?? '',
        b?.confidence ?? '',
        b?.evidenceNote ?? '',
        a.retiredAt ? 'retired' : a.supersededByAccountId ? 'merged' : 'active',
      ];
    });
  return toCsv(['id', 'institution', 'name', 'last4', 'role', 'side', 'source', 'balance', 'balance_source', 'as_of', 'confidence', 'evidence', 'status'], rows);
}
