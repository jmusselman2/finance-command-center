import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

type Theme = 'light' | 'dark';

const css = readFileSync('src/web/styles/index.css', 'utf8');

function variables(selector: string): Map<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  const block = css.slice(start, css.indexOf('\n}', start));
  return new Map([...block.matchAll(/--([\w-]+):\s*([^;]+);/gu)].map((m) => [m[1] ?? '', m[2] ?? '']));
}

const THEMES: Record<Theme, Map<string, string>> = { light: variables(':root'), dark: variables("[data-theme='dark']") };

/** The hex color behind a variable, following one variable into another. */
function value(theme: Theme, name: string): string {
  const raw = THEMES[theme].get(name);
  if (raw === undefined) throw new Error(`--${name} is not defined in ${theme}`);
  const reference = /^var\(--([\w-]+)\)$/u.exec(raw);
  return reference ? value(theme, reference[1] ?? '') : raw;
}

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const channel = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(theme: Theme, a: string, b: string): number {
  const first = luminance(value(theme, a));
  const second = luminance(value(theme, b));
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

const TEXT_PAIRS = [
  ['fg', 'bg'],
  ['fg-2', 'bg'],
  ['fg', 'hover'],
  ['fg-2', 'hover'],
  ['fg', 'water'],
  ['fg', 'raised'],
  ['fg-2', 'raised'],
  ['accent', 'bg'],
  ['accent', 'hover'],
  ['accent', 'raised'],
  ['accent-fg', 'accent-bg'],
  ['accent-fg', 'accent-bg-hover'],
  ['accent-fg', 'flag'],
  ['held-fg', 'held'],
  ['flag', 'bg'],
  ['flag', 'hover'],
  ['flag', 'flag-soft'],
  ['flag', 'raised'],
] as const;

const SHAPE_PAIRS = [
  ['border-strong', 'bg'],
  ['border-strong', 'raised'],
  ['series-spending', 'bg'],
] as const;

describe.each(['light', 'dark'] as const)('%s palette', (theme) => {
  it.each(TEXT_PAIRS)('%s on %s is readable text (4.5:1)', (a, b) => {
    expect(contrast(theme, a, b)).toBeGreaterThanOrEqual(4.5);
  });
  it.each(SHAPE_PAIRS)('%s on %s is a visible shape (3:1)', (a, b) => {
    expect(contrast(theme, a, b)).toBeGreaterThanOrEqual(3);
  });
  it('every category color is visible on the page (3:1)', () => {
    for (let i = 0; i < 14; i += 1) expect(contrast(theme, `cat-${i}`, 'bg'), `cat-${i}`).toBeGreaterThanOrEqual(3);
  });
  it('quiet buttons stay visible inside dialogs', () => {
    expect(value(theme, 'raised')).not.toBe(value(theme, 'hover'));
  });
});

describe('type', () => {
  const base = css.slice(css.indexOf('@layer base'));
  const rule = (selector: string) => base.slice(base.indexOf(`  ${selector} {`), base.indexOf('\n  }', base.indexOf(`  ${selector} {`)));
  it('keeps the 14px root that spacing is measured from', () => {
    expect(rule('html')).toContain('font-size: 14px');
  });
  it('sets text at 15px with tabular figures', () => {
    expect(rule('body')).toContain('font-size: 15px');
    expect(rule('body')).toContain('font-variant-numeric: tabular-nums');
  });
});
