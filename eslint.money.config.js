// @ts-check
// Runs ONLY the float-money rule: `npm run lint:money`.
import tseslint from 'typescript-eslint';
import { moneyPlugin } from './eslint.config.js';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'src/server/db/migrations/**'] },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { money: moneyPlugin },
    rules: { 'money/no-float-money': 'error' },
  },
);
