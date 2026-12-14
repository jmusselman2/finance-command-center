import type { Hono } from 'hono';
import { createApp, type AppContext } from '@server/app';
import { createClock } from '@server/lib/clock';
import type { ServerEnv } from '@server/lib/env';
import type { SyncProvider } from '@server/sync/provider';
import { demoDb, emptyDb, ROOT_DIR, TODAY } from './db';

export function testEnv(): ServerEnv {
  return {
    PLAID_CLIENT_ID: '',
    PLAID_SECRET: '',
    PLAID_ENV: 'sandbox',
    PLAID_COUNTRY_CODES: 'US',
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    API_PORT: 5174,
    FINANCE_TODAY: TODAY,
    FINANCE_SEED: 'demo',
    rootDir: ROOT_DIR,
    envFilePath: '',
  };
}

export function testApp(options: { demo?: boolean; provider?: SyncProvider } = {}): { app: Hono; ctx: AppContext } {
  const handle = options.demo === false ? emptyDb() : demoDb();
  const ctx: AppContext = { env: testEnv(), clock: createClock(TODAY), handle, provider: options.provider ?? null, rootDir: ROOT_DIR, version: 'test' };
  return { app: createApp(ctx), ctx };
}

export async function getJson(app: Hono, path: string): Promise<unknown> {
  const response = await app.request(path);
  const body: unknown = await response.json();
  if (response.status !== 200) throw new Error(`${path} → ${response.status}: ${JSON.stringify(body)}`);
  return body;
}

export async function sendJson(app: Hono, method: string, path: string, body: unknown): Promise<{ status: number; body: unknown }> {
  const response = await app.request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}
