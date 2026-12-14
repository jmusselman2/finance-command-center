import { mkdirSync } from 'node:fs';
import { test } from '@playwright/test';
import { PORTS } from '../playwright.config';
import { PAGES, setTheme, settle, watchConsole } from './helpers';

const OUT = 'qa/screenshots';
mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { label: '1440', width: 1440, height: 900 },
  { label: '390', width: 390, height: 844 },
] as const;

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
            await browserPage.screenshot({ path: `${OUT}/${dataset}-${page.name}-${viewport.label}-${theme}.png`, fullPage: true, animations: 'disabled' });
            consoleWatch.assertClean();
          });
        }
      });
    }
  }
}
