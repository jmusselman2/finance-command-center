import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import noFloatMoney from '../../eslint-rules/no-float-money.js';

const root = fileURLToPath(new URL('../..', import.meta.url));

function makeLinter(): ESLint {
  return new ESLint({
    cwd: root,
    overrideConfigFile: true,
    ignore: false,
    errorOnUnmatchedPattern: false,
    overrideConfig: [
      {
        files: ['**/*.ts', '**/*.tsx'],
        languageOptions: {
          parser: tseslint.parser,
          parserOptions: { projectService: true, tsconfigRootDir: root },
        },
        plugins: { money: { rules: { 'no-float-money': noFloatMoney } } },
        rules: { 'money/no-float-money': 'error' },
      },
    ],
  });
}

describe('money/no-float-money lint rule', () => {
  it('reports every kind of float money math in the bad fixture', async () => {
    const [result] = await makeLinter().lintFiles(['tests/fixtures/lint/float-money.bad.ts']);
    const messages = result?.messages ?? [];
    const ids = messages.map((m) => m.messageId);
    expect(messages.every((m) => m.ruleId === 'money/no-float-money')).toBe(true);
    expect(ids.filter((id) => id === 'arithmetic').length).toBeGreaterThanOrEqual(3);
    expect(ids).toContain('dollarLiteral');
    expect(ids).toContain('parseFloat');
    expect(ids).toContain('toFixed');
    const lines = new Set(messages.map((m) => m.line));
    for (const line of [5, 7, 8, 9, 10, 11]) expect(lines.has(line)).toBe(true);
  }, 60000);

  it('accepts helper-based money math', async () => {
    const [result] = await makeLinter().lintFiles(['tests/fixtures/lint/float-money.good.ts']);
    expect(result?.messages ?? []).toEqual([]);
  }, 60000);

  it('the whole src tree passes the money check', async () => {
    const results = await makeLinter().lintFiles(['src/**/*.ts', 'src/**/*.tsx']);
    const problems = results.flatMap((r) => r.messages.map((m) => `${r.filePath}:${m.line} ${m.message}`));
    expect(problems).toEqual([]);
  }, 180000);
});
