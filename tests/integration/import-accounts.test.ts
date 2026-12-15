import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as t from '@server/db/schema';
import { commitImport, previewImport, undoImport } from '@server/import/importService';
import { parseCsv, parseOfx } from '@server/import/parsers';
import { encryptSecret } from '@server/lib/crypto';
import { createManualAccount } from '@server/services/accounts';
import { loadLedger } from '@server/services/ledger';
import { exportJson } from '@server/services/settings';
import { syncInstitution } from '@server/sync/syncService';
import { computeNetWorth } from '@shared/domain/networth';
import { emptyDb, NOW_ISO, TODAY } from '../helpers/db';
import { getJson, sendJson, testApp } from '../helpers/app';
import { FakePlaidProvider } from '../helpers/fakeProvider';
import { ACCOUNTS, PAGE_1, PAGE_2 } from '../fixtures/plaid/sandbox';

const CSV = `Date,Description,Amount
12/01/2026,"HARVEST MARKET #12",-45.10
12/01/2026,"HARVEST MARKET #12",-45.10
12/02/2026,PAYROLL ACME,1065.50
12/03/2026,"Coffee, ""to go""",-4.75
`;

const OFX = `OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261201120000<TRNAMT>-12.34<FITID>F1<NAME>STARBUCKS
</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261202<TRNAMT>100.00<FITID>F2<NAME>REFUND &amp; CO
</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

const mapping = { dateColumn: 'Date', descriptionColumn: 'Description', amountColumn: 'Amount', debitColumn: null, creditColumn: null, dateFormat: 'MM/DD/YYYY' as const, signConvention: 'inflow_positive' as const, hasHeader: true };

function manualChecking(db: ReturnType<typeof emptyDb>['db']) {
  return createManualAccount(db, { institutionName: 'Test Bank', name: 'Checking', mask: '9999', type: 'depository', role: 'checking', notes: null, includeInSafeToSpend: false, includeInEmergencyReserve: false }, NOW_ISO);
}

describe('parsers', () => {
  it('parses quoted CSV and keeps identical rows distinct', () => {
    const result = parseCsv(CSV, mapping);
    expect(result.errors).toEqual([]);
    expect(result.rows.map((r) => r.amountCents)).toEqual([-4510, -4510, 106550, -475]);
    expect(result.rows[3]?.description).toBe('Coffee, "to go"');
  });
  it('parses OFX/QFX with signed amounts and FITIDs', () => {
    const result = parseOfx(OFX);
    expect(result.rows).toEqual([
      expect.objectContaining({ date: '2026-12-01', amountCents: -1234, externalId: 'F1', description: 'STARBUCKS' }),
      expect.objectContaining({ date: '2026-12-02', amountCents: 10000, externalId: 'F2', description: 'REFUND & CO' }),
    ]);
  });
  it('reports bad rows instead of guessing', () => {
    const result = parseCsv('Date,Description,Amount\n2026-13-01,X,1\n12/01/2026,Y,abc\n', mapping);
    expect(result.rows).toHaveLength(0);
    expect(result.errors).toHaveLength(2);
  });
});

describe('import idempotency', () => {
  it('importing the same CSV twice adds 0 rows the second time; undo removes the batch', () => {
    const { db } = emptyDb();
    const accountId = manualChecking(db);
    const request = { fileName: 'dec.csv', content: CSV, accountId, mapping };
    const first = commitImport(db, request, TODAY, NOW_ISO);
    expect(first.added).toBe(4);
    const second = commitImport(db, request, TODAY, NOW_ISO);
    expect(second.added).toBe(0);
    expect(second.duplicates).toBe(4);
    expect(previewImport(db, request, TODAY).newCount).toBe(0);
    expect(db.select().from(t.transactions).where(eq(t.transactions.accountId, accountId)).all()).toHaveLength(4);
    expect(undoImport(db, first.batchId ?? '', NOW_ISO)).toBe(4);
    expect(db.select().from(t.transactions).where(eq(t.transactions.accountId, accountId)).all()).toHaveLength(0);
    expect(commitImport(db, request, TODAY, NOW_ISO).added).toBe(4);
  });
  it('OFX re-import dedupes on FITID', () => {
    const { db } = emptyDb();
    const accountId = manualChecking(db);
    const request = { fileName: 'dec.ofx', content: OFX, accountId, mapping: null };
    expect(commitImport(db, request, TODAY, NOW_ISO).added).toBe(2);
    expect(commitImport(db, request, TODAY, NOW_ISO).added).toBe(0);
  });
});

describe('manual account later linked (invariant 6)', () => {
  it('the manual twin is superseded on link, excluded from totals, and its terms move to the linked account', async () => {
    const { db } = emptyDb();
    const manualId = createManualAccount(db, { institutionName: 'Plaid', name: 'Checking (manual)', mask: '0000', type: 'depository', role: 'checking', notes: null, includeInSafeToSpend: true, includeInEmergencyReserve: false }, NOW_ISO);
    db.insert(t.accountBalances).values({ accountId: manualId, amountCents: 11000, source: 'manual', asOf: TODAY, retrievedAt: NOW_ISO, confidence: 'user_confirmed' }).run();
    const key = randomBytes(32).toString('base64');
    db.insert(t.institutions).values({ id: 'inst', name: 'First Platypus Bank', provider: 'plaid', providerItemId: 'item', accessTokenEncrypted: encryptSecret('access-sandbox-x', key), createdAt: NOW_ISO }).run();
    const provider = new FakePlaidProvider();
    provider.accounts = ACCOUNTS;
    provider.pages.set('', PAGE_1);
    provider.pages.set('cursor-page-1', PAGE_2);
    await syncInstitution({ db, provider, encryptionKey: key, today: () => TODAY, nowIso: () => NOW_ISO }, 'inst');
    const manual = db.select().from(t.accounts).where(eq(t.accounts.id, manualId)).get();
    expect(manual?.supersededByAccountId).not.toBeNull();
    const ledger = loadLedger(db, TODAY);
    const relevant = ledger.accounts.filter((account) => account.id === manualId || ledger.accountRows.find((row) => row.id === account.id)?.institutionId === 'inst');
    const result = computeNetWorth(relevant.map((account) => ({ account, figure: ledger.figures.get(account.id)!, margin: 0 as never })), 'net');
    expect(result.excludedAccountIds).toContain(manualId);
    // Linked checking (110.00) + savings (210.00) − card (410.00); the manual 110.00 is NOT added again.
    expect(result.net).toBe(11000 + 21000 - 41000);
  });
});

describe('export, backup and the HTTP API', () => {
  it('export never includes access tokens', () => {
    const { db } = emptyDb();
    db.insert(t.institutions).values({ id: 'i', name: 'Bank', provider: 'plaid', accessTokenEncrypted: 'v1.secret', createdAt: NOW_ISO }).run();
    expect(JSON.stringify(exportJson(db))).not.toContain('v1.secret');
  });
  it('backup returns a SQLite file; CSV export has a header', async () => {
    const { app } = testApp();
    const backup = await app.request('/api/backup');
    const bytes = Buffer.from(await backup.arrayBuffer());
    expect(bytes.subarray(0, 15).toString('latin1')).toBe('SQLite format 3');
    const csv = await (await app.request('/api/export/transactions.csv')).text();
    expect(csv.split('\r\n')[0]).toBe('id,date,account,merchant,description,amount,category,pending,transfer,split_parent_id,is_split_parent,irregular,tags,notes');
  });
  it('rejects invalid input with a clear 400', async () => {
    const { app } = testApp();
    const response = await sendJson(app, 'POST', '/api/accounts', { institutionName: '', name: 'x', mask: '12', type: 'depository', role: 'checking', notes: '', includeInSafeToSpend: false, includeInEmergencyReserve: false });
    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).toMatch(/Institution is required|Last 4/u);
  });
  it('resolving the rate conflict clears the attention item', async () => {
    const { app } = testApp();
    const debt = (await getJson(app, '/api/debt')) as { cards: Array<{ apr: { status: string; candidates: Array<{ termId: string; bps: number }> } }> };
    const conflict = debt.cards.find((c) => c.apr.status === 'conflict');
    expect(conflict).toBeDefined();
    const pick = conflict!.apr.candidates.find((c) => c.bps === 949)!;
    expect((await sendJson(app, 'POST', `/api/terms/${pick.termId}/prefer`, {})).status).toBe(200);
    const overview = (await getJson(app, '/api/overview')) as { attention: Array<{ kind: string }> };
    expect(overview.attention.some((a) => a.kind === 'conflict')).toBe(false);
  });
});
