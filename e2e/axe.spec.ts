import { mkdirSync, writeFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { PAGES, setTheme, settle } from './helpers';

mkdirSync('qa/axe', { recursive: true });

for (const theme of ['light', 'dark'] as const) {
  for (const page of PAGES) {
    test(`${page.name} (${theme}) has no serious or critical axe violations`, async ({ page: browserPage }) => {
      await setTheme(browserPage, theme);
      await browserPage.goto(page.path);
      await settle(browserPage, page.heading);
      const results = await new AxeBuilder({ page: browserPage }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      const summary = results.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 5).map((n) => `${n.target.join(' ')} :: ${n.failureSummary ?? ''}`) }));
      writeFileSync(`qa/axe/${page.name}-${theme}.json`, JSON.stringify(summary, null, 2));
      const blocking = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(blocking.map((v) => `${v.id} (${v.impact}): ${v.help}`)).toEqual([]);
    });
  }
}
