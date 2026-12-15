/**
 * Entry point. Binds to 127.0.0.1 only. Syncs linked institutions on start.
 */
import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { attachStatic, createApp, type AppContext } from './app';
import { openDatabase } from './db/client';
import { listInstitutions } from './db/repo';
import { createClock } from './lib/clock';
import { loadEnv, plaidConfigured } from './lib/env';
import { log } from './lib/log';
import { ensureCategories, ensureInitialized } from './services/bootstrap';
import { reclassifyOnRulesChange } from './services/ledger';
import { PlaidProvider } from './sync/plaid';
import { syncInstitution } from './sync/syncService';

const rootDir = process.cwd();
const env = loadEnv(rootDir);
const clock = createClock(env.FINANCE_TODAY);
const dbPath = env.FINANCE_DB_PATH ?? resolve(rootDir, 'data', 'finance.sqlite');
const handle = openDatabase(dbPath);
if (env.FINANCE_SEED === 'empty') ensureCategories(handle.db);
else ensureInitialized(handle.db, { today: clock.today(), nowIso: clock.nowIso(), rootDir, seedDemoOnFirstRun: true });

// Once per rules version: applies changed matching rules to rows stored before the change.
// Sync and import reclassify on their own.
reclassifyOnRulesChange(handle.db, clock.today());

const provider = plaidConfigured(env)
  ? new PlaidProvider({
      clientId: env.PLAID_CLIENT_ID,
      secret: env.PLAID_SECRET,
      environment: env.PLAID_ENV,
      countryCodes: env.PLAID_COUNTRY_CODES.split(',').map((c) => c.trim().toUpperCase()),
    })
  : null;

const context: AppContext = { env, clock, handle, provider, rootDir, version: '1.0.0' };
const app = createApp(context);
const serveStaticFiles = process.argv.includes('--serve-static');
if (serveStaticFiles) attachStatic(app, rootDir);

serve({ fetch: app.fetch, hostname: '127.0.0.1', port: env.API_PORT }, (info) => {
  const url = `http://127.0.0.1:${info.port}`;
  log.info(serveStaticFiles ? `Finance Command Center running at ${url}` : `API listening on ${url} (open the Vite URL in dev)`);
  if (provider) void syncOnStart();
});

async function syncOnStart(): Promise<void> {
  if (!provider) return;
  for (const institution of listInstitutions(context.handle.db).filter((i) => i.provider === 'plaid' && i.accessTokenEncrypted)) {
    const result = await syncInstitution(
      { db: context.handle.db, provider, encryptionKey: env.TOKEN_ENCRYPTION_KEY, today: () => clock.today(), nowIso: () => clock.nowIso() },
      institution.id,
    );
    log.info(`Startup sync ${institution.name}: ${result.ok ? `+${result.added} ~${result.modified} -${result.removed}` : `failed (${result.message ?? 'unknown'})`}`);
  }
}
