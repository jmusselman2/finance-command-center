// @ts-check
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import noFloatMoney from './eslint-rules/no-float-money.js';

export const moneyPlugin = { rules: { 'no-float-money': noFloatMoney } };

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'src/server/db/migrations/**',
      'tests/fixtures/lint/**',
      'qa/**',
      'test-results/**',
      'playwright-report/**',
      'eslint-rules/**',
      'eslint.config.js',
      'eslint.money.config.js',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
      globals: { ...globals.node, ...globals.browser },
    },
    plugins: { money: moneyPlugin, 'react-hooks': reactHooks },
    rules: {
      'money/no-float-money': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/no-floating-promises': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    // decimal.js is allowed only in src/shared/finance.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/shared/finance/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [{ name: 'decimal.js', message: 'decimal.js is only allowed in src/shared/finance.' }] },
      ],
    },
  },
  {
    // The web app formats money; it must not create money from floats.
    files: ['src/web/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=1][arguments.0.type='Literal']",
          message: 'Calendar dates are YYYY-MM-DD strings; do not construct Date from a date literal.',
        },
      ],
    },
  },
  {
    files: ['tests/**/*.{ts,tsx}', 'e2e/**/*.ts', 'scripts/**/*.ts'],
    rules: {
      // Tests compare against closed-form float formulas on purpose.
      'money/no-float-money': 'off',
      'no-console': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
    },
  },
);
