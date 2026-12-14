import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

// Date-only values must come from the viewer's LOCAL calendar day.
// `x.toISOString().split('T')[0]` is the UTC day: for every viewer behind
// UTC it turns into tomorrow from their local 8pm, so measurements were
// stored dated the next day and every date field defaulted to tomorrow
// (OF-29, OF-39 — 19 live sites fixed on 2026-09-01). The helpers in
// src/utils/format.ts are the only sanctioned way to produce one.
const utcDateOnlyRestriction = {
  selector:
    "CallExpression[callee.property.name='split'][callee.object.type='CallExpression'][callee.object.callee.property.name='toISOString']",
  message:
    "toISOString().split('T')[0] is the UTC calendar day, not the viewer's (OF-29/OF-39). Use todayDateOnly() or dateOnlyPlusDays() from src/utils/format.",
};

// Component code may not swallow an error silently (analysis F7: five QA
// flows showed nothing, or success, on a failed request). A catch must
// rethrow, tell the user (useToast / inline state), or state its reason via
// ignoreError() from src/utils/errorHelpers. Failed API requests are already
// announced by the API client, so most catches need nothing extra.
const emptyCatchRestriction = {
  selector: 'CatchClause > BlockStatement[body.length=0]',
  message:
    'Empty catch in component code: rethrow, notify the user, or call ignoreError(err, reason) from src/utils/errorHelpers (analysis F7).',
};

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'backend'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
      // Allow unused vars prefixed with underscore
      '@typescript-eslint/no-unused-vars': ['error', {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
      }],
      'no-restricted-syntax': ['error', utcDateOnlyRestriction],
    },
  },
  // Component code: the silent-catch rule on top of the date rule. Services
  // and utils are exempt for now — their ignores are mostly legitimate
  // (SSE frame parsing, storage probes) and are inventoried separately.
  {
    files: ['src/components/**/*.{ts,tsx}', 'src/contexts/**/*.{ts,tsx}', 'src/hooks/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': ['error', utcDateOnlyRestriction, emptyCatchRestriction],
    },
  },
  // Relax rules for test files
  {
    files: ['**/__tests__/**/*.{ts,tsx}', '**/*.test.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      // Tests may spell out the forbidden idiom to show it failing.
      'no-restricted-syntax': 'off',
    },
  }
);
