import { expect, test, type Page } from '@playwright/test';
import { PORTS } from '../playwright.config';
import { setTheme, settle, watchConsole } from './helpers';

test.beforeEach(async ({ page }) => {
  await setTheme(page, 'light');
});

test('overview opens with safe to spend, then the timeline, attention and net worth', async ({ page }) => {
  const consoleWatch = watchConsole(page);
  await page.goto('/');
  await settle(page, 'Overview');
  await expect(page.getByRole('heading', { name: /^Safe to spend until/u })).toBeVisible();
  await expect(page.getByText(/Emergency reserve:.*short of target/u)).toBeVisible();
  await expect(page.locator('section.grid .bg-held').last()).toHaveCSS('background-color', 'rgb(239, 221, 170)');
  await expect(page.locator('main .hero-lines .line-worked-out')).toHaveCSS('border-bottom-style', 'double');
  await expect(page.getByText('Tracked so far')).toBeVisible();
  await expect(page.getByText('excludes 3 unknowns')).toBeVisible();
  await expect(page.getByText(/rate conflict/iu)).toBeVisible();
  await expect(page.getByText('$0.00 Unknown')).toHaveCount(0);
  // Net worth includes a stale 401(k), so it must not look linked.
  await expect(page.locator('main .line-stale').filter({ hasText: '$63,354.70' })).toBeVisible();
  // A safe share over 80% stacks the regions. Both alerts must remain reachable.
  const items = page.getByRole('region', { name: 'Needs attention' }).getByRole('listitem');
  await expect(items).toHaveCount(6);
  await items.nth(1).scrollIntoViewIfNeeded();
  await expect(items.nth(1)).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('Show 5 more', { exact: false })).toBeVisible();
  await expect(page.locator('main .hero-lines')).toContainText('$18,738.99');
  await page.getByText('Cash by account').click();
  await expect(page.getByText(/Everyday Checking.*8,612/u)).toBeVisible();
  consoleWatch.assertClean();
});

test('the timeline switches to a list, and "See timeline" scrolls to it', async ({ page }) => {
  await page.goto('/');
  await settle(page, 'Overview');
  const list = page.locator('#timeline ol').first();
  await page.getByRole('button', { name: 'Show as list' }).click();
  await expect(page.locator('#timeline svg[viewBox]').first()).toBeHidden();
  await expect(list.getByText('Auto loan')).toBeVisible();
  await page.getByRole('button', { name: 'Show as chart' }).click();
  await expect(page.locator('#timeline svg[viewBox]').first()).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('link', { name: /^See timeline/u }).click();
  await expect(page.getByRole('heading', { name: 'Next 30 days' })).toBeInViewport();
  // A second click must work too, although the address no longer changes.
  await page.getByRole('link', { name: /^See timeline/u }).click();
  await expect(page.getByRole('heading', { name: 'Next 30 days' })).toBeInViewport();
});

test('the certainty key is in the sidebar and the phone drawer', async ({ page }) => {
  await page.goto('/');
  await settle(page, 'Overview');
  await expect(page.getByRole('heading', { name: 'How well it’s known' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'How well it’s known' })).toBeVisible();
});

/** Serves an edited copy of a real response. */
async function editResponse<T>(page: Page, path: string, edit: (body: T) => void) {
  await page.route(`**${path}`, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as T;
    edit(body);
    await route.fulfill({ response, json: body });
  });
}

test('weekly review does not claim $0.00 before any transaction exists', async ({ page }) => {
  await editResponse<{ budget: object }>(page, '/api/review', (body) => {
    const coverage = { status: 'none', from: null, through: null, missing: [], note: 'No transactions yet.' };
    Object.assign(body, { coverage, moneyIn: null, moneyOut: null, irregularIn: 0, typicalIn: null, typicalOut: null, topSpends: [] });
    Object.assign(body.budget, { coverage, spent: null, budgetedSpent: null, overCategories: [] });
  });
  await page.goto('/review');
  await settle(page, 'Weekly Review');
  for (const label of ['Money in', 'Spending']) await expect(page.getByText(label, { exact: true }).locator('..')).toContainText('Unknown');
  await expect(page.getByText(/^Spent/u)).toContainText('Unknown');
});

test('holdings totals are no more certain than the account balance', async ({ page }) => {
  await editResponse<{ accounts: Array<{ balance: { status: string; staleDays: number | null } }> }>(page, '/api/investments', (body) => {
    for (const account of body.accounts) Object.assign(account.balance, { status: 'stale', staleDays: 10 });
  });
  await page.goto('/investments');
  await settle(page, 'Investments');
  const totals = page.getByRole('row').filter({ hasText: 'Holdings total' });
  await expect(totals.first().locator('.line-stale')).toBeVisible();
  await expect(totals.locator('.line-worked-out')).toHaveCount(0);
  await expect(page.locator('dl').filter({ hasText: 'Net equity' }).locator('.line-stale')).toHaveCount(2);
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test('tapping a figure or an info button opens its explanation, and a second tap closes it', async ({ page }) => {
    await page.goto('/debt');
    await settle(page, 'Debt');
    const tooltip = page.getByRole('tooltip');
    // The tooltip used to flash open for a few milliseconds, so wait before looking.
    const settled = () => page.waitForTimeout(400);
    const inferred = page.locator('main .line-inferred').first();
    await inferred.tap();
    await settled();
    await expect(tooltip).toContainText('Inferred.');
    await inferred.tap();
    await settled();
    await expect(tooltip).toHaveCount(0);

    await page.goto('/');
    await settle(page, 'Overview');
    await page.getByRole('button', { name: 'Why each amount is held back' }).tap();
    await settled();
    await expect(tooltip).toContainText('Auto loan');
    await page.getByRole('heading', { name: 'Next 30 days' }).tap();
    await expect(tooltip).toHaveCount(0);
  });
});

test('Ctrl+K reaches every page', async ({ page }) => {
  await page.goto('/');
  await settle(page, 'Overview');
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder('Search pages and actions…').fill('giving');
  await page.keyboard.press('Enter');
  await settle(page, 'Giving');
});

test('transactions: / focuses search, j/k move, c sets the category', async ({ page }) => {
  await page.goto('/transactions');
  await settle(page, 'Transactions');
  await page.keyboard.press('/');
  await expect(page.getByLabel('Search transactions')).toBeFocused();
  await page.keyboard.type('Farmstand');
  await expect(page.getByRole('row').filter({ hasText: 'SQ *Farmstand' })).toHaveCount(1);

  await page.goto('/transactions?q=Farmstand');
  await settle(page, 'Transactions');
  await page.keyboard.press('c');
  await expect(page.getByRole('option', { name: 'Uncategorized' })).toBeFocused();
  await page.getByRole('option', { name: 'Groceries' }).click();
  await expect(page.getByRole('combobox', { name: /Category for SQ \*Farmstand/u })).toContainText('Groceries');
  // Focus returns to the page, so the shortcuts keep working.
  await expect(page.locator('body')).toBeFocused();
});

test('a selected transaction is marked by more than its tint', async ({ page }) => {
  await page.goto('/transactions');
  await settle(page, 'Transactions');
  await page.getByRole('checkbox', { name: /^Select / }).first().click();
  const row = page.locator('[role="row"][aria-selected="true"]').first();
  await expect(row).toHaveCSS('box-shadow', /inset/u);
});

test('chart axis labels use the secondary text color, not the library default', async ({ page }) => {
  await page.goto('/net-worth');
  await settle(page, 'Net Worth');
  const label = page.locator('.recharts-wrapper text').filter({ hasText: '$35k' }).first();
  await expect(label).toHaveCSS('fill', 'rgb(74, 98, 112)');
});

test('add a manual account and record its balance with evidence', async ({ page }) => {
  await page.goto('/accounts');
  await settle(page, 'Accounts & Sync');
  await page.getByRole('button', { name: 'Manual account' }).click();
  await page.getByLabel('Institution').fill('Credit Union');
  await page.getByLabel('Name').fill('Holiday Savings');
  await page.getByLabel('Last 4').fill('4242');
  await page.getByRole('button', { name: 'Add account' }).click();
  await expect(page.getByText('Holiday Savings')).toBeVisible();
  await page.getByRole('listitem').filter({ hasText: 'Holiday Savings' }).getByRole('button', { name: 'Update' }).click();
  await page.getByRole('textbox', { name: 'Balance', exact: true }).fill('1,250.00');
  await page.getByRole('textbox', { name: 'Evidence', exact: true }).fill('Dec statement');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listitem').filter({ hasText: 'Holiday Savings' })).toContainText('$1,250.00');
  await expect(page.getByRole('listitem').filter({ hasText: 'Holiday Savings' })).toContainText('Entered by you, Dec 13');
});

test('promo tracker and conflict resolution on the debt page', async ({ page }) => {
  await page.goto('/debt');
  await settle(page, 'Debt');
  await expect(page.getByText('Required payment')).toBeVisible();
  await expect(page.getByText(/This card also carries new purchases/u)).toBeVisible();
  await expect(page.getByText('Conflict').first()).toBeVisible();
});

test('weekly review identifies budgeted spending as a computed amount', async ({ page }) => {
  await page.goto('/review');
  await settle(page, 'Weekly Review');
  await expect(page.getByText(/^Spent /u).locator('.line-worked-out')).toBeVisible();
});

test('weekly review copies Markdown', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/review');
  await settle(page, 'Weekly Review');
  await page.getByRole('button', { name: 'Copy as Markdown' }).click();
  await expect(page.getByText('Copied the review as Markdown.')).toBeVisible();
  const markdown = await page.evaluate(() => navigator.clipboard.readText());
  expect(markdown).toContain('# Weekly review');
  expect(markdown).toContain('## Unresolved questions');
});

test('import a CSV, then re-import adds nothing', async ({ page }) => {
  await page.goto('/import');
  await settle(page, 'Import');
  const csv = 'Date,Description,Amount\n12/10/2026,FARMERS MARKET,-23.50\n12/11/2026,BOOKSHOP,-18.00\n';
  const choose = async () => {
    await page.getByLabel('File').setInputFiles({ name: 'test.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await page.getByLabel('Into account').click();
    await page.getByRole('option').first().click();
    await page.getByRole('button', { name: 'Preview' }).click();
  };
  await choose();
  await expect(page.getByText('2 new · 0 duplicates (skipped)')).toBeVisible();
  await page.getByRole('button', { name: 'Import 2' }).click();
  await expect(page.getByText(/Imported 2 new transactions/u)).toBeVisible();
  await choose();
  await expect(page.getByText('0 new · 2 duplicates (skipped)')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import 0' })).toBeDisabled();
  // Nothing new, but wider statement dates are worth saving: the button says what it does.
  await page.getByLabel('Covers through').fill('2026-12-12');
  await expect(page.getByRole('button', { name: 'Save covered dates' })).toBeEnabled();
  // A blank date would save nothing, so it can't be submitted.
  await page.getByLabel('Covers through').fill('');
  await expect(page.getByText('Enter a date')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save covered dates' })).toBeDisabled();
  await page.getByLabel('Covers through').fill('2026-12-12');
  // Days after today can't be covered yet, so the page refuses them before the server would.
  await page.getByLabel('Covers through').fill('2026-12-31');
  await expect(page.getByText('On or before Dec 13')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save covered dates' })).toBeDisabled();
  await page.getByLabel('Covers through').fill('2026-12-12');
  // Dates can widen what the file covers, never narrow it: its own rows are data either way.
  await page.getByLabel('Covers from').fill('2026-12-11');
  await expect(page.getByText('On or before Dec 10')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save covered dates' })).toBeDisabled();
  await page.getByLabel('Covers from').fill('2026-12-10');
  await page.getByRole('button', { name: 'Save covered dates' }).click();
  await expect(page.getByText('Covered dates saved.')).toBeVisible();
  // The same dates again add nothing, and the app says so instead of recording an empty import.
  await choose();
  await page.getByLabel('Covers through').fill('2026-12-12');
  await page.getByRole('button', { name: 'Save covered dates' }).click();
  await expect(page.getByText('Those dates were already covered.')).toBeVisible();
});

test('import a dashboard JSON file, see nothing new the second time, then undo it', async ({ page }) => {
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
  await page.getByRole('button', { name: 'Import file' }).click();
  await expect(page.getByText(/1 new transaction, 1 balance updated/u)).toBeVisible();
  await choose();
  await expect(page.getByText(/already has everything in this file/u)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import file' })).toBeDisabled();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Undo import' }).click();
  await expect(page.getByRole('button', { name: 'Import file' })).toBeEnabled();
});
