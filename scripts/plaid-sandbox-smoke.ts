/**
 * End-to-end check against the real Plaid Sandbox (needs PLAID_CLIENT_ID / PLAID_SECRET in
 * .env.local with PLAID_ENV=sandbox). Creates a Sandbox item for First Platypus Bank, exchanges
 * it, syncs into a throwaway in-memory database twice, and verifies the second sync adds nothing.
 *
 *   npm run plaid:sandbox-smoke
 */
import { randomBytes } from 'node:crypto';
import { calendarDate, todayInTimeZone } from '../src/shared/dates/calendar';
import { openDatabase } from '../src/server/db/client';
import * as t from '../src/server/db/schema';
import { encryptSecret } from '../src/server/lib/crypto';
import { loadEnv, plaidConfigured } from '../src/server/lib/env';
import { ensureCategories } from '../src/server/services/bootstrap';
import { PlaidProvider } from '../src/server/sync/plaid';
import { syncInstitution } from '../src/server/sync/syncService';

async function main(): Promise<void> {
  const env = loadEnv(process.cwd());
  if (!plaidConfigured(env)) throw new Error('Set PLAID_CLIENT_ID and PLAID_SECRET in .env.local first.');
  if (env.PLAID_ENV !== 'sandbox') throw new Error('This smoke test only runs against PLAID_ENV=sandbox.');
  const provider = new PlaidProvider({ clientId: env.PLAID_CLIENT_ID, secret: env.PLAID_SECRET, environment: 'sandbox', countryCodes: ['US'] });
  const { db } = openDatabase(':memory:');
  ensureCategories(db);
  const key = randomBytes(32).toString('base64');
  const publicToken = await provider.createSandboxPublicToken('ins_109508');
  const exchanged = await provider.exchangePublicToken(publicToken);
  db.insert(t.institutions)
    .values({ id: 'sandbox', name: exchanged.institutionName ?? 'First Platypus Bank', provider: 'plaid', providerItemId: exchanged.itemId, accessTokenEncrypted: encryptSecret(exchanged.accessToken, key), createdAt: new Date().toISOString() })
    .run();
  const today = calendarDate(todayInTimeZone());
  const ctx = { db, provider, encryptionKey: key, today: () => today, nowIso: () => new Date().toISOString() };
  // Sandbox items can take a few seconds before transactions are ready.
  let first = await syncInstitution(ctx, 'sandbox');
  for (let attempt = 0; attempt < 6 && first.ok && first.added === 0; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    first = await syncInstitution(ctx, 'sandbox');
  }
  const accounts = db.select().from(t.accounts).all().length;
  const rowsAfterFirst = db.select().from(t.transactions).all().length;
  const second = await syncInstitution(ctx, 'sandbox');
  const rowsAfterSecond = db.select().from(t.transactions).all().length;
  console.log(JSON.stringify({ first, second, accounts, rowsAfterFirst, rowsAfterSecond, holdings: db.select().from(t.holdings).all().length, terms: db.select().from(t.accountTerms).all().length }, null, 2));
  if (!first.ok || !second.ok) throw new Error('Sync failed.');
  if (rowsAfterSecond !== rowsAfterFirst) throw new Error('Re-sync changed the row count: duplicates!');
  console.log('Plaid Sandbox smoke test passed.');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
