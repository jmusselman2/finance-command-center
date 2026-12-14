/**
 * Server environment from .env.local (git-ignored). Creates .env.local with a fresh
 * token-encryption key on first run so the app works with zero setup.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'dotenv';
import { z } from 'zod';

const zEnv = z.object({
  PLAID_CLIENT_ID: z.string().default(''),
  PLAID_SECRET: z.string().default(''),
  PLAID_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
  PLAID_COUNTRY_CODES: z.string().default('US'),
  TOKEN_ENCRYPTION_KEY: z.string().default(''),
  API_PORT: z.coerce.number().int().min(1024).max(65535).default(5174),
  FINANCE_TODAY: z.string().optional(),
  FINANCE_DB_PATH: z.string().optional(),
  /** demo (default): seed demo data on first run. empty: categories only (used by the empty-database QA pass). */
  FINANCE_SEED: z.enum(['demo', 'empty']).default('demo'),
});

export type ServerEnv = z.infer<typeof zEnv> & { rootDir: string; envFilePath: string };

export function loadEnv(rootDir: string = process.cwd()): ServerEnv {
  const envFilePath = resolve(rootDir, '.env.local');
  let fileValues: Record<string, string> = {};
  if (existsSync(envFilePath)) {
    fileValues = parse(readFileSync(envFilePath, 'utf8'));
  }
  const merged: Record<string, string | undefined> = { ...fileValues };
  for (const key of Object.keys(zEnv.shape)) {
    const fromProcess = process.env[key];
    if (fromProcess !== undefined && fromProcess !== '') merged[key] = fromProcess;
  }
  const env = zEnv.parse(merged);
  if (env.TOKEN_ENCRYPTION_KEY === '') {
    env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    const existing = existsSync(envFilePath) ? readFileSync(envFilePath, 'utf8') : readExample(rootDir);
    const updated = /^TOKEN_ENCRYPTION_KEY=.*$/mu.test(existing)
      ? existing.replace(/^TOKEN_ENCRYPTION_KEY=.*$/mu, `TOKEN_ENCRYPTION_KEY=${env.TOKEN_ENCRYPTION_KEY}`)
      : `${existing.trimEnd()}\nTOKEN_ENCRYPTION_KEY=${env.TOKEN_ENCRYPTION_KEY}\n`;
    writeFileSync(envFilePath, updated, 'utf8');
  }
  return { ...env, rootDir, envFilePath };
}

function readExample(rootDir: string): string {
  const example = resolve(rootDir, '.env.example');
  return existsSync(example) ? readFileSync(example, 'utf8') : '';
}

export function plaidConfigured(env: ServerEnv): boolean {
  return env.PLAID_CLIENT_ID !== '' && env.PLAID_SECRET !== '';
}
