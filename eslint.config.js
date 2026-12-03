// @ts-check
/**
 * Root ESLint flat config for the Atlas monorepo. Run `pnpm lint` from the repo root.
 * Enforces strict TypeScript, React Hooks rules, and monorepo package boundaries.
 */
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores(['**/dist', '**/node_modules', '**/coverage', '**/.vite', 'backend/src/generated', 'data']),

  {
    files: ['**/*.{js,mjs,cjs}'],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },

  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.strict, tseslint.configs.stylistic],
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
    },
  },

  // shared/: framework-agnostic contracts used by frontend and backend
  {
    files: ['shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['react', 'react-dom', 'react/*', '@/*', '@atlas/frontend', '@atlas/backend'],
              message: '@atlas/shared must stay framework-agnostic and must not depend on apps.',
            },
          ],
        },
      ],
    },
  },

  // backend/: Fastify API + scheduler + SQLite (Node-only; never imports React or frontend/)
  {
    files: ['backend/**/*.ts'],
    languageOptions: { globals: globals.node },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'react',
                'react-dom',
                'react/*',
                '@/*',
                '@atlas/frontend',
                '../frontend/*',
                '../../frontend/*',
                '../../../frontend/*',
              ],
              message:
                '@atlas/backend must never import React or frontend code. Share contracts through @atlas/shared.',
            },
          ],
        },
      ],
    },
  },

  // frontend/: React 19 + Vite SPA (browser-only; never imports backend/)
  {
    files: ['frontend/src/**/*.{ts,tsx}', 'frontend/vite.config.ts'],
    extends: [reactHooks.configs.flat.recommended],
    languageOptions: { globals: globals.browser },
    rules: {
      'react-hooks/exhaustive-deps': 'error',
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@atlas/backend', '../backend/*', '../../backend/*', '../../../backend/*'],
              message:
                '@atlas/frontend must never import backend code. Share contracts through @atlas/shared.',
            },
          ],
        },
      ],
    },
  },
]);
