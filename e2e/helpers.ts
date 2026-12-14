import { expect, type ConsoleMessage, type Page } from '@playwright/test';

export const PAGES = [
  { path: '/', name: 'overview', heading: 'Overview' },
  { path: '/review', name: 'review', heading: 'Weekly Review' },
  { path: '/transactions', name: 'transactions', heading: 'Transactions' },
  { path: '/cash-flow', name: 'cash-flow', heading: 'Cash Flow' },
  { path: '/budgets', name: 'budgets', heading: 'Budgets' },
  { path: '/recurring', name: 'recurring', heading: 'Recurring' },
  { path: '/debt', name: 'debt', heading: 'Debt' },
  { path: '/investments', name: 'investments', heading: 'Investments' },
  { path: '/net-worth', name: 'net-worth', heading: 'Net Worth' },
  { path: '/goals', name: 'goals', heading: 'Goals' },
  { path: '/giving', name: 'giving', heading: 'Giving' },
  { path: '/accounts', name: 'accounts', heading: 'Accounts & Sync' },
  { path: '/import', name: 'import', heading: 'Import' },
  { path: '/settings', name: 'settings', heading: 'Settings' },
] as const;

/** Collects console errors and warnings; call assertClean() at the end of a test. */
export function watchConsole(page: Page) {
  const problems: string[] = [];
  const onMessage = (message: ConsoleMessage) => {
    if (message.type() === 'error' || message.type() === 'warning') problems.push(`${message.type()}: ${message.text()}`);
  };
  page.on('console', onMessage);
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  return {
    problems,
    assertClean: () => expect(problems, problems.join('\n')).toEqual([]),
  };
}

export async function setTheme(page: Page, theme: 'light' | 'dark') {
  await page.addInitScript((value) => {
    window.localStorage.setItem('fcc-theme', value);
  }, theme);
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
}

/** Wait until the page has rendered real content (no loading skeletons). */
export async function settle(page: Page, heading: string) {
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
}
