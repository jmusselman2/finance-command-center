import { defineConfig, devices } from '@playwright/test';

const DEMO_PORT = 5181;
const EMPTY_PORT = 5182;
const E2E_PORT = 5183;
const JSON_IMPORT_PORT = 5184;
const serverEnv = (port: number, seed: 'demo' | 'empty') => ({
  API_PORT: String(port),
  FINANCE_DB_PATH: ':memory:',
  FINANCE_TODAY: '2026-12-13',
  FINANCE_SEED: seed,
  PLAID_CLIENT_ID: '',
  PLAID_SECRET: '',
});

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: [['list']],
  use: { ...devices['Desktop Chrome'], baseURL: `http://127.0.0.1:${DEMO_PORT}`, viewport: { width: 1440, height: 900 } },
  projects: [
    { name: 'e2e', testMatch: /flows\.spec\.ts/u, use: { baseURL: `http://127.0.0.1:${E2E_PORT}` } },
    { name: 'visual', testMatch: /visual\.spec\.ts/u },
    { name: 'axe', testMatch: /axe\.spec\.ts/u },
  ],
  webServer: [
    {
      command: 'npm run build && npx tsx src/server/main.ts --serve-static',
      url: `http://127.0.0.1:${DEMO_PORT}/api/meta`,
      env: serverEnv(DEMO_PORT, 'demo'),
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      command: 'npx tsx src/server/main.ts --serve-static',
      url: `http://127.0.0.1:${EMPTY_PORT}/api/meta`,
      env: serverEnv(EMPTY_PORT, 'empty'),
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      // Separate server so the flows' edits never leak into screenshots or the axe pass.
      command: 'npx tsx src/server/main.ts --serve-static',
      url: `http://127.0.0.1:${E2E_PORT}/api/meta`,
      env: serverEnv(E2E_PORT, 'demo'),
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      // JSON files can't be imported over demo data, so that flow gets its own empty server.
      command: 'npx tsx src/server/main.ts --serve-static',
      url: `http://127.0.0.1:${JSON_IMPORT_PORT}/api/meta`,
      env: serverEnv(JSON_IMPORT_PORT, 'empty'),
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});

export const PORTS = { demo: DEMO_PORT, empty: EMPTY_PORT, jsonImport: JSON_IMPORT_PORT };
