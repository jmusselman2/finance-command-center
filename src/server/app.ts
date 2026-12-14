/**
 * HTTP API. Handlers are thin: validate with Zod, call a service, return a DTO.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z, ZodError } from 'zod';
import { isMonthKey, monthKey } from '@shared/dates/calendar';
import {
  DEFAULT_SETTINGS,
  zAppSettings,
  zBalanceUpdateInput,
  zBudgetUpsert,
  zBulkCategoryInput,
  zCategoryInput,
  zContributionInput,
  zCsvMapping,
  zGoalInput,
  zImportPreviewRequest,
  zSnapshotRequest,
  zManualAccountInput,
  zMerchantRuleInput,
  zPayoffRequest,
  zRecurringDecisionInput,
  zReviewCompleteInput,
  zSplitInput,
  zTermInput,
  zTransactionFilters,
  zTransactionPatch,
  zTransferMatchInput,
  type Meta,
} from '@shared/schemas/api';
import { zHouseholdConfig } from '@shared/schemas/household';
import { openDatabase, type DatabaseHandle } from './db/client';
import { getSetting, listInstitutions, setSetting } from './db/repo';
import * as t from './db/schema';
import { commitImport, listBatches, listMappings, previewImport, saveMapping, undoImport } from './import/importService';
import { commitSnapshot, previewSnapshot, undoSnapshot } from './import/snapshotImport';
import type { Clock } from './lib/clock';
import { encryptSecret } from './lib/crypto';
import { plaidConfigured, type ServerEnv } from './lib/env';
import { newId } from './lib/ids';
import { log } from './lib/log';
import * as accounts from './services/accounts';
import { clearDemoData, hasRealData, loadDemoData } from './services/bootstrap';
import { budgetsResponse, copyLastMonth, upsertBudget } from './services/budgets';
import { debtResponse, runPayoff } from './services/debt';
import * as goals from './services/goals';
import { readHouseholdFile, storeHousehold } from './services/household';
import { applyMerchantRules, loadLedger, reclassify, type Ledger } from './services/ledger';
import { overview } from './services/overview';
import { decideRecurring, recurringResponse } from './services/recurring';
import { cashFlowResponse, givingResponse, investmentsResponse, netWorthResponse } from './services/reports';
import { reviewMarkdown, saveReview, weeklyReview } from './services/review';
import { exportAccountsCsv, exportJson, exportTransactionsCsv } from './services/settings';
import * as transactions from './services/transactions';
import type { SyncProvider } from './sync/provider';
import { refreshBalances, syncInstitution, type SyncContext } from './sync/syncService';

export interface AppContext {
  env: ServerEnv;
  clock: Clock;
  handle: DatabaseHandle;
  provider: SyncProvider | null;
  rootDir: string;
  version: string;
}

class HttpError extends Error {
  constructor(
    readonly status: 400 | 404 | 409 | 503,
    message: string,
  ) {
    super(message);
  }
}

async function readJson<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new HttpError(400, 'Request body must be JSON.');
  }
  return schema.parse(body);
}

export function createApp(ctx: AppContext): Hono {
  const app = new Hono();
  const db = () => ctx.handle.db;
  const ledger = (): Ledger => loadLedger(db(), ctx.clock.today());
  const syncContext = (): SyncContext => {
    if (!ctx.provider) throw new HttpError(503, 'Plaid is not configured. Add PLAID_CLIENT_ID and PLAID_SECRET to .env.local.');
    return { db: db(), provider: ctx.provider, encryptionKey: ctx.env.TOKEN_ENCRYPTION_KEY, today: () => ctx.clock.today(), nowIso: () => ctx.clock.nowIso() };
  };

  app.onError((error, c) => {
    if (error instanceof ZodError) {
      return c.json({ error: error.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; '), details: error.issues }, 400);
    }
    if (error instanceof HttpError) return c.json({ error: error.message }, error.status);
    if (error instanceof RangeError || (error instanceof Error && error.name === 'MoneyError')) return c.json({ error: error.message }, 400);
    if (error instanceof Error && /not found|cannot|must|already|need|only|Change the|A split|These do not|Linked|Some transactions/iu.test(error.message)) {
      return c.json({ error: error.message }, 400);
    }
    log.error('Unhandled API error', error);
    return c.json({ error: 'Something went wrong on the server. Check the server log.' }, 500);
  });

  const api = new Hono();

  /* Meta */
  api.get('/meta', (c) => {
    const institutions = listInstitutions(db());
    const last = institutions.map((i) => i.lastSuccessfulSyncAt).filter((v): v is string => v !== null).sort().pop() ?? null;
    const demo = getSetting<boolean>(db(), 'demoData') === true;
    const accountCount = db().select({ id: t.accounts.id }).from(t.accounts).all().length;
    const meta: Meta = {
      today: ctx.clock.today(),
      timeZone: 'America/Chicago',
      mode: demo ? 'demo' : accountCount === 0 ? 'empty' : 'live',
      demoData: demo,
      plaid: { configured: plaidConfigured(ctx.env), environment: ctx.env.PLAID_ENV },
      householdSource: getSetting<'local' | 'example'>(db(), 'householdSource') ?? 'none',
      lastSyncAt: last,
      version: ctx.version,
    };
    return c.json(meta);
  });

  /* Overview & review */
  api.get('/overview', (c) => c.json(overview(db(), ledger())));
  api.get('/review', (c) => c.json(weeklyReview(db(), ledger())));
  api.get('/review/markdown', (c) => {
    const variant = c.req.query('variant') === 'detailed' ? 'detailed' : 'standard';
    return c.json({ markdown: reviewMarkdown(db(), ledger(), variant) });
  });
  api.put('/review', async (c) => {
    const input = await readJson(c, zReviewCompleteInput);
    saveReview(db(), ledger(), input.actions, ctx.clock.nowIso());
    return c.json({ ok: true });
  });

  /* Accounts */
  api.get('/accounts', (c) => c.json(accounts.accountsResponse(db(), ledger())));
  api.get('/accounts/:id', (c) => {
    const detail = accounts.accountDetail(db(), ledger(), c.req.param('id'));
    if (!detail) throw new HttpError(404, 'Account not found.');
    return c.json(detail);
  });
  api.post('/accounts', async (c) => {
    const input = await readJson(c, zManualAccountInput);
    const id = accounts.createManualAccount(db(), input, ctx.clock.nowIso());
    return c.json({ id });
  });
  api.put('/accounts/:id', async (c) => {
    const input = await readJson(c, zManualAccountInput);
    accounts.updateAccount(db(), c.req.param('id'), input, ctx.clock.nowIso());
    return c.json({ ok: true });
  });
  api.post('/accounts/:id/balance', async (c) => {
    const input = await readJson(c, zBalanceUpdateInput);
    accounts.updateManualBalance(db(), c.req.param('id'), input, ctx.clock.nowIso());
    return c.json({ ok: true });
  });
  api.post('/accounts/:id/retire', (c) => {
    accounts.retireAccount(db(), c.req.param('id'), ctx.clock.nowIso());
    return c.json({ ok: true });
  });
  api.post('/accounts/:id/restore', (c) => {
    accounts.restoreAccount(db(), c.req.param('id'), ctx.clock.nowIso());
    return c.json({ ok: true });
  });
  api.post('/accounts/:id/unsupersede', (c) => {
    accounts.unsupersede(db(), c.req.param('id'), ctx.clock.nowIso());
    return c.json({ ok: true });
  });
  api.delete('/accounts/:id', (c) => {
    const result = accounts.deleteManualAccount(db(), c.req.param('id'));
    if (!result.ok) throw new HttpError(409, result.reason ?? 'Cannot delete.');
    return c.json({ ok: true });
  });
  api.post('/accounts/:id/terms', async (c) => {
    const input = await readJson(c, zTermInput);
    accounts.addTerm(db(), c.req.param('id'), input, ctx.clock.nowIso());
    return c.json({ ok: true });
  });
  api.delete('/terms/:id', (c) => {
    accounts.deleteTerm(db(), c.req.param('id'));
    return c.json({ ok: true });
  });
  api.post('/terms/:id/prefer', (c) => {
    accounts.preferTerm(db(), c.req.param('id'));
    return c.json({ ok: true });
  });
  api.post('/terms/:id/reactivate', (c) => {
    accounts.reactivateTerm(db(), c.req.param('id'));
    return c.json({ ok: true });
  });

  /* Transactions */
  api.post('/transactions/query', async (c) => {
    const filters = await readJson(c, zTransactionFilters);
    return c.json(transactions.listTransactionRows(db(), ledger(), filters));
  });
  api.patch('/transactions/:id', async (c) => {
    const patch = await readJson(c, zTransactionPatch);
    transactions.patchTransaction(db(), c.req.param('id'), patch, ctx.clock.nowIso());
    return c.json({ ok: true });
  });
  api.post('/transactions/bulk-category', async (c) => {
    const input = await readJson(c, zBulkCategoryInput);
    const updated = transactions.bulkCategorize(db(), input.ids, input.categoryId, ctx.clock.nowIso());
    return c.json({ updated });
  });
  api.post('/transactions/:id/split', async (c) => {
    const input = await readJson(c, zSplitInput);
    transactions.splitTransaction(db(), c.req.param('id'), input, ctx.clock.nowIso());
    return c.json({ ok: true });
  });
  api.delete('/transactions/:id/split', (c) => {
    transactions.unsplitTransaction(db(), c.req.param('id'), ctx.clock.nowIso());
    return c.json({ ok: true });
  });
  api.post('/transfers', async (c) => {
    const input = await readJson(c, zTransferMatchInput);
    const id = transactions.matchTransfer(db(), input.transactionIds, ctx.clock.nowIso());
    return c.json({ id });
  });
  api.delete('/transfers/:id', (c) => {
    transactions.unmatchTransfer(db(), c.req.param('id'), ctx.clock.nowIso());
    return c.json({ ok: true });
  });
  api.get('/views', (c) =>
    c.json(
      db()
        .select()
        .from(t.savedViews)
        .all()
        .map((v) => ({ id: v.id, name: v.name, filters: zTransactionFilters.parse(JSON.parse(v.filtersJson)) })),
    ),
  );
  api.post('/views', async (c) => {
    const input = await readJson(c, z.object({ name: z.string().trim().min(1).max(40), filters: zTransactionFilters }));
    const id = newId();
    db().insert(t.savedViews).values({ id, name: input.name, filtersJson: JSON.stringify(input.filters), createdAt: ctx.clock.nowIso() }).run();
    return c.json({ id });
  });
  api.delete('/views/:id', (c) => {
    db().delete(t.savedViews).where(eq(t.savedViews.id, c.req.param('id'))).run();
    return c.json({ ok: true });
  });

  /* Categories & rules */
  api.get('/categories', (c) => c.json(db().select().from(t.categories).all().sort((a, b) => a.sortOrder - b.sortOrder)));
  api.post('/categories', async (c) => {
    const input = await readJson(c, zCategoryInput);
    const id = input.name.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '') || newId();
    if (db().select().from(t.categories).where(eq(t.categories.id, id)).get()) throw new HttpError(409, 'A category with that name already exists.');
    db().insert(t.categories).values({ id, ...input, isGiving: false, isSystem: false, sortOrder: 500 }).run();
    return c.json({ id });
  });
  api.put('/categories/:id', async (c) => {
    const input = await readJson(c, zCategoryInput);
    db().update(t.categories).set(input).where(eq(t.categories.id, c.req.param('id'))).run();
    return c.json({ ok: true });
  });
  api.post('/categories/:id/archive', async (c) => {
    const input = await readJson(c, z.object({ archived: z.boolean() }));
    db().update(t.categories).set({ archived: input.archived }).where(eq(t.categories.id, c.req.param('id'))).run();
    return c.json({ ok: true });
  });
  api.get('/rules', (c) => c.json(db().select().from(t.merchantRules).all()));
  api.post('/rules', async (c) => {
    const input = await readJson(c, zMerchantRuleInput);
    const id = newId();
    db().insert(t.merchantRules).values({ id, matchType: input.matchType, pattern: input.pattern, categoryId: input.categoryId, createdAt: ctx.clock.nowIso() }).run();
    const applied = input.applyToExisting ? applyMerchantRules(db(), id) : 0;
    return c.json({ id, applied });
  });
  api.delete('/rules/:id', (c) => {
    db().delete(t.merchantRules).where(eq(t.merchantRules.id, c.req.param('id'))).run();
    return c.json({ ok: true });
  });

  /* Cash flow, budgets, recurring */
  api.get('/cashflow', (c) => {
    const month = c.req.query('month');
    return c.json(cashFlowResponse(ledger(), month && isMonthKey(month) ? month : null));
  });
  api.get('/budgets', (c) => {
    const month = c.req.query('month');
    return c.json(budgetsResponse(db(), ledger(), month && isMonthKey(month) ? month : monthKey(ctx.clock.today())));
  });
  api.put('/budgets', async (c) => {
    const input = await readJson(c, zBudgetUpsert);
    upsertBudget(db(), input);
    return c.json({ ok: true });
  });
  api.post('/budgets/copy-last-month', async (c) => {
    const input = await readJson(c, z.object({ month: z.string().refine(isMonthKey) }));
    return c.json({ copied: copyLastMonth(db(), input.month) });
  });
  api.get('/recurring', (c) => c.json(recurringResponse(db(), ledger())));
  api.post('/recurring/:key/decision', async (c) => {
    const input = await readJson(c, zRecurringDecisionInput);
    decideRecurring(db(), decodeURIComponent(c.req.param('key')), input.status, ledger(), ctx.clock.nowIso());
    return c.json({ ok: true });
  });

  /* Debt, investments, net worth, goals, giving */
  api.get('/debt', (c) => c.json(debtResponse(ledger())));
  api.post('/debt/payoff', async (c) => {
    const input = await readJson(c, zPayoffRequest);
    return c.json(runPayoff(ledger(), input));
  });
  api.get('/investments', (c) => c.json(investmentsResponse(ledger())));
  api.get('/networth', (c) => c.json(netWorthResponse(db(), ledger(), c.req.query('mode') === 'gross' ? 'gross' : 'net')));
  api.get('/goals', (c) => c.json(goals.goalsResponse(db(), ledger())));
  api.post('/goals', async (c) => {
    const input = await readJson(c, zGoalInput);
    return c.json({ id: goals.createGoal(db(), input, ctx.clock.today()) });
  });
  api.put('/goals/:id', async (c) => {
    const input = await readJson(c, zGoalInput);
    goals.updateGoal(db(), c.req.param('id'), input);
    return c.json({ ok: true });
  });
  api.delete('/goals/:id', (c) => {
    goals.deleteGoal(db(), c.req.param('id'));
    return c.json({ ok: true });
  });
  api.post('/goals/:id/contributions', async (c) => {
    const input = await readJson(c, zContributionInput);
    goals.addContribution(db(), c.req.param('id'), input);
    return c.json({ ok: true });
  });
  api.delete('/contributions/:id', (c) => {
    goals.deleteContribution(db(), c.req.param('id'));
    return c.json({ ok: true });
  });
  api.get('/giving', (c) => c.json(givingResponse(ledger())));

  /* Import */
  api.post('/import/preview', async (c) => {
    const input = await readJson(c, zImportPreviewRequest);
    const { parsed: _parsed, hashes: _hashes, ...preview } = previewImport(db(), input);
    return c.json(preview);
  });
  api.post('/import/commit', async (c) => {
    const input = await readJson(c, zImportPreviewRequest);
    return c.json(commitImport(db(), input, ctx.clock.today(), ctx.clock.nowIso()));
  });
  api.get('/import/batches', (c) => c.json(listBatches(db())));
  api.post('/import/batches/:id/undo', (c) => {
    const id = c.req.param('id');
    const isSnapshot = db().select({ id: t.snapshotImports.id }).from(t.snapshotImports).where(eq(t.snapshotImports.id, id)).get() !== undefined;
    return c.json({ removed: isSnapshot ? undoSnapshot(db(), id, ctx.clock.today(), ctx.clock.nowIso()) : undoImport(db(), id, ctx.clock.nowIso()) });
  });
  api.post('/import/snapshot/preview', async (c) => c.json(previewSnapshot(db(), await readJson(c, zSnapshotRequest), ctx.clock.today())));
  api.post('/import/snapshot/commit', async (c) => c.json(commitSnapshot(db(), await readJson(c, zSnapshotRequest), ctx.clock.today(), ctx.clock.nowIso())));
  api.get('/import/mappings', (c) => c.json(listMappings(db())));
  api.post('/import/mappings', async (c) => {
    const input = await readJson(c, z.object({ name: z.string().trim().min(1).max(40), mapping: zCsvMapping }));
    return c.json({ id: saveMapping(db(), input.name, input.mapping, ctx.clock.nowIso()) });
  });

  /* Plaid & sync */
  api.post('/plaid/link-token', async (c) => {
    const input = await readJson(c, z.object({ institutionId: z.string().nullable().default(null) }));
    const sync = syncContext();
    let accessToken: string | undefined;
    if (input.institutionId) {
      const inst = db().select().from(t.institutions).where(eq(t.institutions.id, input.institutionId)).get();
      if (!inst?.accessTokenEncrypted) throw new HttpError(404, 'Institution not found.');
      const { decryptSecret } = await import('./lib/crypto');
      accessToken = decryptSecret(inst.accessTokenEncrypted, ctx.env.TOKEN_ENCRYPTION_KEY);
    }
    const linkToken = await sync.provider.createLinkToken({ clientUserId: 'local-user', ...(accessToken ? { accessTokenForUpdate: accessToken } : {}) });
    return c.json({ linkToken });
  });
  const linkItem = async (publicToken: string, fallbackName: string) => {
    const sync = syncContext();
    const exchanged = await sync.provider.exchangePublicToken(publicToken);
    const existing = db().select().from(t.institutions).where(eq(t.institutions.providerItemId, exchanged.itemId)).get();
    const id = existing?.id ?? newId();
    if (getSetting<boolean>(db(), 'demoData') === true) clearDemoData(db(), { today: ctx.clock.today(), nowIso: ctx.clock.nowIso(), rootDir: ctx.rootDir });
    const values = {
      name: exchanged.institutionName ?? fallbackName,
      provider: 'plaid' as const,
      providerItemId: exchanged.itemId,
      providerInstitutionId: exchanged.institutionId,
      accessTokenEncrypted: encryptSecret(exchanged.accessToken, ctx.env.TOKEN_ENCRYPTION_KEY),
      status: 'never_synced' as const,
    };
    if (existing) db().update(t.institutions).set(values).where(eq(t.institutions.id, id)).run();
    else db().insert(t.institutions).values({ id, ...values, createdAt: ctx.clock.nowIso() }).run();
    return syncInstitution(sync, id);
  };
  api.post('/plaid/exchange', async (c) => {
    const input = await readJson(c, z.object({ publicToken: z.string().min(1), institutionName: z.string().default('Linked institution') }));
    return c.json(await linkItem(input.publicToken, input.institutionName));
  });
  api.post('/plaid/sandbox-item', async (c) => {
    if (ctx.env.PLAID_ENV !== 'sandbox') throw new HttpError(400, 'Sandbox items are only available in the Sandbox environment.');
    const sync = syncContext();
    if (!sync.provider.createSandboxPublicToken) throw new HttpError(400, 'Provider does not support sandbox items.');
    const publicToken = await sync.provider.createSandboxPublicToken('ins_109508');
    return c.json(await linkItem(publicToken, 'First Platypus Bank (Sandbox)'));
  });
  api.post('/plaid/relinked/:id', async (c) => {
    const sync = syncContext();
    return c.json(await syncInstitution(sync, c.req.param('id')));
  });
  api.post('/sync', async (c) => {
    if (!ctx.provider) return c.json({ institutions: [] });
    const sync = syncContext();
    const results = [];
    for (const inst of listInstitutions(db()).filter((i) => i.provider === 'plaid')) results.push(await syncInstitution(sync, inst.id));
    return c.json({ institutions: results });
  });
  api.post('/sync/:id', async (c) => c.json({ institutions: [await syncInstitution(syncContext(), c.req.param('id'))] }));
  api.post('/sync/:id/balances', async (c) => c.json(await refreshBalances(syncContext(), c.req.param('id'))));
  api.delete('/institutions/:id', (c) => {
    const id = c.req.param('id');
    db().update(t.institutions).set({ accessTokenEncrypted: null, status: 'error', statusMessage: 'Disconnected. Re-link to resume syncing.' }).where(eq(t.institutions.id, id)).run();
    return c.json({ ok: true });
  });

  /* Settings */
  api.get('/settings', (c) => {
    const parsed = zAppSettings.safeParse(getSetting(db(), 'app'));
    return c.json(parsed.success ? parsed.data : DEFAULT_SETTINGS);
  });
  api.put('/settings', async (c) => {
    const input = await readJson(c, zAppSettings);
    setSetting(db(), 'app', input);
    return c.json(input);
  });
  api.get('/household', (c) => c.json({ config: getSetting(db(), 'household'), source: getSetting(db(), 'householdSource') ?? 'none' }));
  api.put('/household', async (c) => {
    const input = await readJson(c, zHouseholdConfig);
    storeHousehold(db(), input, (getSetting<'local' | 'example'>(db(), 'householdSource') ?? 'local'));
    reclassify(db(), ctx.clock.today());
    return c.json({ ok: true });
  });
  api.post('/household/reload', (c) => {
    if (getSetting<boolean>(db(), 'demoData') === true) throw new HttpError(409, 'Clear demo data before loading your household file.');
    const { config, source } = readHouseholdFile(ctx.rootDir, 'local');
    storeHousehold(db(), config, source);
    return c.json({ ok: true, source });
  });
  api.post('/demo/clear', (c) => {
    clearDemoData(db(), { today: ctx.clock.today(), nowIso: ctx.clock.nowIso(), rootDir: ctx.rootDir });
    reclassify(db(), ctx.clock.today());
    return c.json({ ok: true });
  });
  api.post('/demo/load', (c) => {
    const result = loadDemoData(db(), { today: ctx.clock.today(), nowIso: ctx.clock.nowIso(), rootDir: ctx.rootDir });
    if (!result.ok) throw new HttpError(409, result.reason ?? 'Cannot load demo data.');
    return c.json({ ok: true });
  });
  api.get('/demo/available', (c) => c.json({ available: !hasRealData(db()) }));

  /* Export, backup, restore */
  api.get('/export/json', (c) => {
    c.header('Content-Disposition', `attachment; filename="finance-export-${ctx.clock.today()}.json"`);
    return c.json(exportJson(db()));
  });
  api.get('/export/transactions.csv', (c) => {
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="transactions-${ctx.clock.today()}.csv"`);
    return c.body(exportTransactionsCsv(db()));
  });
  api.get('/export/accounts.csv', (c) => {
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="accounts-${ctx.clock.today()}.csv"`);
    return c.body(exportAccountsCsv(db()));
  });
  api.get('/backup', (c) => {
    const buffer = ctx.handle.sqlite.serialize();
    c.header('Content-Type', 'application/vnd.sqlite3');
    c.header('Content-Disposition', `attachment; filename="finance-backup-${ctx.clock.today()}.sqlite"`);
    return c.body(new Uint8Array(buffer));
  });
  api.post('/restore', async (c) => {
    const bytes = Buffer.from(await c.req.arrayBuffer());
    if (bytes.length < 100 || bytes.subarray(0, 16).toString('latin1') !== 'SQLite format 3\u0000') throw new HttpError(400, 'That file is not a SQLite backup.');
    const probe = new Database(bytes);
    try {
      const tables = new Set((probe.prepare("select name from sqlite_master where type = 'table'").all() as Array<{ name: string }>).map((r) => r.name));
      for (const required of ['accounts', 'transactions', 'account_balances', 'settings']) {
        if (!tables.has(required)) throw new HttpError(400, `The backup is missing the "${required}" table.`);
      }
    } finally {
      probe.close();
    }
    if (ctx.handle.path === ':memory:') throw new HttpError(400, 'Restore is not available for in-memory databases.');
    const path = ctx.handle.path;
    const safety = `${path}.before-restore-${Date.now()}`;
    writeFileSync(safety, ctx.handle.sqlite.serialize());
    ctx.handle.sqlite.close();
    for (const suffix of ['-wal', '-shm']) {
      const extra = `${path}${suffix}`;
      if (existsSync(extra)) writeFileSync(extra, '');
    }
    writeFileSync(path, bytes);
    ctx.handle = openDatabase(path);
    return c.json({ ok: true, safetyCopy: safety });
  });

  app.route('/api', api);
  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));
  return app;
}

/** Serve the built web app (npm start). */
export function attachStatic(app: Hono, rootDir: string): void {
  const webRoot = resolve(rootDir, 'dist', 'web');
  if (!existsSync(resolve(webRoot, 'index.html'))) {
    log.warn('dist/web is missing. Run "npm run build" first.');
    return;
  }
  const indexHtml = readFileSync(resolve(webRoot, 'index.html'), 'utf8');
  app.use('/assets/*', serveStatic({ root: 'dist/web' }));
  app.use('/fonts/*', serveStatic({ root: 'dist/web' }));
  app.get('/favicon.svg', serveStatic({ path: 'dist/web/favicon.svg' }));
  app.get('*', (c) => c.html(indexHtml));
}
