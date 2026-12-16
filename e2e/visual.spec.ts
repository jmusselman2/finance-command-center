import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { PORTS } from '../playwright.config';
import { PAGES, setTheme, settle, watchConsole } from './helpers';

const OUT = 'qa/screenshots';
mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { label: '1440', width: 1440, height: 900 },
  { label: '390', width: 390, height: 844 },
] as const;

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'the page scrolls sideways').toBeLessThanOrEqual(0);
}

test.describe('long names', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('a long bank and account name fit on a phone', async ({ page }) => {
    await setTheme(page, 'light');
    await page.route('**/api/accounts', async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { institutions: Array<{ name: string; accounts: Array<{ name: string }> }> };
      const [institution] = body.institutions;
      const account = institution?.accounts[0];
      if (!institution || !account) throw new Error('The demo data has no accounts');
      institution.name = 'First Community Federal Credit Union of Northern Illinois';
      account.name = 'Joint Everyday Household Checking and Bill Payment';
      await route.fulfill({ response, json: body });
    });
    await page.goto('/accounts');
    await settle(page, 'Accounts & Sync');
    await expect(page.getByText('First Community Federal Credit Union of Northern Illinois')).toBeVisible();
    await expect(page.getByText('Joint Everyday Household Checking and Bill Payment')).toBeVisible();
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: `${OUT}/long-names-accounts-390-light.png`, fullPage: true, animations: 'disabled' });
  });
});

interface SafeToSpendBody {
  figure: { status: string; cents: number | null; explanation: string | null; staleDays: number | null };
  lines: Array<{ kind: string; label: string; amount: number; detail: string | null }>;
}

/** Holds back whatever it takes for `result` cents to be left. */
function leave(safe: SafeToSpendBody, result: number) {
  const cash = safe.lines.filter((l) => l.kind === 'cash').reduce((sum, l) => sum + l.amount, 0);
  const others = safe.lines.filter((l) => l.kind === 'reserve').reduce((sum, l) => sum + l.amount, 0);
  safe.lines = safe.lines.filter((line) => line.kind !== 'obligation');
  safe.lines.push({ kind: 'obligation', label: 'Rent', amount: result - cash - others, detail: 'Due Dec 16' });
  for (const line of safe.lines) {
    if (line.kind === 'result') line.amount = result;
  }
  safe.figure.cents = result;
}

/** Overview states the demo data doesn't reach. */
const STATES: ReadonlyArray<{ name: string; expects: RegExp; change: (safe: SafeToSpendBody) => void }> = [
  { name: 'short', expects: /Bills and reserves are \$310\.00 more than your cash/u, change: (safe) => leave(safe, -31000) },
  {
    name: 'unknown',
    expects: /Balance unknown for Everyday Checking/u,
    change: (safe) => {
      safe.lines = safe.lines.filter((l) => !l.label.includes('Everyday Checking') && l.kind !== 'result');
      Object.assign(safe.figure, { status: 'unknown', cents: null, explanation: 'Balance unknown for Everyday Checking.' });
    },
  },
  { name: 'stale', expects: /Uses a stale balance/u, change: (safe) => Object.assign(safe.figure, { status: 'stale', staleDays: 40 }) },
  { name: 'small-share', expects: /\$4,100\.00/u, change: (safe) => leave(safe, 410000) },
];

for (const viewport of VIEWPORTS) {
  for (const theme of ['light', 'dark'] as const) {
    test.describe(`overview states ${viewport.label} ${theme}`, () => {
      test.use({ viewport: { width: viewport.width, height: viewport.height } });
      for (const scenario of ['old-cash', 'partial', 'irregular'] as const) {
        test(scenario, async ({ page }) => {
          const consoleWatch = watchConsole(page);
          await setTheme(page, theme);
          await page.route('**/api/overview', async (route) => {
            const response = await route.fetch();
            const body = (await response.json()) as { safeToSpend: SafeToSpendBody; monthSpending: object; attention: object[] };
            if (scenario === 'old-cash') {
              Object.assign(body.safeToSpend, { cashAsOf: '2026-11-23', caveat: 'Cash as of Nov 23. Spending since then isn’t included.' });
              for (const line of body.safeToSpend.lines) if (line.kind === 'cash') line.detail = 'As of Nov 23';
            } else if (scenario === 'partial') {
              Object.assign(body.monthSpending, {
                coverage: { status: 'partial', from: '2026-12-01', through: '2026-12-10', missing: [], note: 'Spending through Dec 10 only.' },
                paceTarget: null, paceStatus: 'unknown', budgetedSpent: 280000,
              });
            } else {
              body.attention.push({
                id: 'review-flags', kind: 'irregular_review', severity: 'low', title: '2 irregular-income flags to check',
                reason: 'Irregular deposits are left out of typical income and payday detection.',
                action: { label: 'Review', href: '/transactions?irregular-review=1' }, rank: 31,
              });
            }
            await route.fulfill({ response, json: body });
          });
          await page.goto('/');
          await settle(page, 'Overview');
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          if (scenario === 'irregular') {
            await page.getByRole('button', { name: /Show .* more/u }).click();
            await page.evaluate(() => window.scrollTo(0, 0));
          }
          await expect(page.locator('main')).toContainText({ 'old-cash': 'Cash as of Nov 23', partial: 'Spending through Dec 10 only', irregular: '2 irregular-income flags to check' }[scenario]);
          await expectNoSidewaysScroll(page);
          await page.screenshot({ path: `${OUT}/state-${scenario}-${viewport.label}-${theme}.png`, fullPage: true, animations: 'disabled' });
          consoleWatch.assertClean();
        });
      }
      for (const state of STATES) {
        test(state.name, async ({ page }) => {
          const consoleWatch = watchConsole(page);
          await setTheme(page, theme);
          await page.route('**/api/overview', async (route) => {
            const response = await route.fetch();
            const body = (await response.json()) as { safeToSpend: SafeToSpendBody };
            state.change(body.safeToSpend);
            if (state.name === 'stale') {
              Object.assign(body.safeToSpend, { cashAsOf: '2026-11-03', caveat: 'Cash as of Nov 3, older than the staleness setting. Spending since then isn’t included.' });
              for (const line of body.safeToSpend.lines) if (line.kind === 'cash') line.detail = 'As of Nov 3';
            }
            await route.fulfill({ response, json: body });
          });
          await page.goto('/');
          await settle(page, 'Overview');
          await expect(page.locator('main')).toContainText(state.expects);
          await expect(page.locator('main')).not.toContainText('$0.00');
          await expectNoSidewaysScroll(page);
          await page.screenshot({ path: `${OUT}/state-${state.name}-${viewport.label}-${theme}.png`, fullPage: true, animations: 'disabled' });
          consoleWatch.assertClean();
        });
      }
    });
  }
}

for (const dataset of ['demo', 'empty'] as const) {
  for (const viewport of VIEWPORTS) {
    for (const theme of ['light', 'dark'] as const) {
      test.describe(`${dataset} ${viewport.label} ${theme}`, () => {
        test.use({ viewport: { width: viewport.width, height: viewport.height }, baseURL: `http://127.0.0.1:${PORTS[dataset]}` });
        for (const page of PAGES) {
          test(page.name, async ({ page: browserPage }) => {
            const consoleWatch = watchConsole(browserPage);
            await setTheme(browserPage, theme);
            await browserPage.goto(page.path);
            await settle(browserPage, page.heading);
            await expectNoSidewaysScroll(browserPage);
            // With nothing tracked, amounts are unknown. $0.00 would claim otherwise.
            if (dataset === 'empty') await expect(browserPage.locator('main')).not.toContainText('$0.00');
            await browserPage.screenshot({ path: `${OUT}/${dataset}-${page.name}-${viewport.label}-${theme}.png`, fullPage: true, animations: 'disabled' });
            consoleWatch.assertClean();
          });
        }
      });
    }
  }
}

// The JSON preview lives inside Import. The route-only matrix never opens it.
test('synthetic JSON preview on a narrow screen', async ({ page }) => {
  const consoleWatch = watchConsole(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await setTheme(page, 'light');
  const base = `http://127.0.0.1:${PORTS.jsonImport}`;
  const added = await page.request.post(`${base}/api/accounts`, {
    data: { institutionName: 'Test Bank', name: 'Everyday', mask: '4321', type: 'depository', role: 'checking', notes: '', includeInSafeToSpend: false, includeInEmergencyReserve: false },
  });
  expect(added.ok()).toBe(true);
  const file = {
    schemaVersion: 1,
    snapshotDate: '2026-12-10',
    accounts: [
      { stableId: 'a', institution: 'Test Bank', accountName: 'Everyday', maskedIdentifier: '4321', category: 'checking', balance: 812.5, basis: 'Connected' },
      { stableId: 'b', institution: 'Other Bank', accountName: 'Mystery', maskedIdentifier: '0009', category: 'checking', balance: 1, basis: 'Connected' },
    ],
    transactions: [{ id: 't1', accountId: 'a', date: '2026-12-09', description: 'FARMERS MARKET', amount: 23.5, pending: false, category: 'groceries', classification: 'spending' }],
  };
  await page.goto(`${base}/import`);
  await settle(page, 'Import');
  const choose = () => page.getByLabel('File').setInputFiles({ name: 'dashboard.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await choose();
  await expect(page.getByText(/Not in the app/u)).toBeVisible();
  await expect(page.getByText('FARMERS MARKET')).toBeVisible();
  await expectNoSidewaysScroll(page);
  await page.screenshot({ path: `${OUT}/snapshot-preview-390-light.png`, fullPage: true, animations: 'disabled' });
  consoleWatch.assertClean();
});
