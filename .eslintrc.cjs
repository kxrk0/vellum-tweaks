/* eslint-env node */
/** Root ESLint config for Vellum (Electron + React + TypeScript). */
/** @type {import('eslint').Linter.Config} */
module.exports = {
  root: true,
  env: {
    browser: true,
    node: true,
    es2022: true,
  },
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
    ecmaFeatures: { jsx: true },
  },
  settings: {
    react: { version: 'detect' },
  },
  extends: [
    'eslint:recommended',
    '@electron-toolkit/eslint-config-ts',
    'plugin:react/recommended',
    'plugin:react/jsx-runtime',
    'plugin:react-hooks/recommended',
    // Must come last — turns off stylistic rules that fight the formatter.
    'prettier',
  ],
  ignorePatterns: [
    'node_modules/',
    'out/',
    'dist/',
    'release/',
    'coverage/',
    'playwright-report/',
    'test-results/',
    'e2e/',
    // The marketing site is a separate npm project with its own React version,
    // its own tsconfig and its own lint config. Running the Electron app's
    // rules over it reports on a codebase these rules were not written for.
    'site/',
    'landing/',
    '*.cjs',
    '*.config.ts',
  ],
  rules: {
    // TypeScript types replace propTypes entirely.
    'react/prop-types': 'off',
    // UI copy is full of apostrophes / quotes; escaping them is just noise.
    'react/no-unescaped-entities': 'off',
    // Electron <webview> carries lowercase attrs React doesn't recognise.
    'react/no-unknown-property': ['error', { ignore: ['allowpopups'] }],
    // `while (true) { … break }` is a deliberate pattern in the I/O loops.
    'no-constant-condition': ['error', { checkLoops: false }],
    // Null-byte / control-char regexes are intentional (binary-file sniffing).
    'no-control-regex': 'off',
    // Mostly noise on regex-heavy code; surfaced as a warning, not a blocker.
    'no-useless-escape': 'warn',
    // Surface, don't block — this is an existing codebase, not greenfield.
    '@typescript-eslint/no-explicit-any': 'warn',
    '@typescript-eslint/ban-ts-comment': 'warn',
    '@typescript-eslint/no-empty-function': 'off',
    '@typescript-eslint/no-non-null-assertion': 'off',
    'no-empty': ['warn', { allowEmptyCatch: true }],
    '@typescript-eslint/no-unused-vars': [
      'warn',
      {
        args: 'after-used',
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        ignoreRestSiblings: true,
      },
    ],
  },
  overrides: [
    {
      files: ['src/main/**/*.ts', 'src/preload/**/*.ts'],
      env: { browser: false, node: true },
      rules: {
        // Lazy / conditional `require()` is a legitimate pattern in the
        // Electron main process (native modules, avoiding cycles).
        '@typescript-eslint/no-var-requires': 'off',
      },
    },
    {
      files: ['src/renderer/**/*.{ts,tsx}'],
      env: { browser: true, node: false },
    },
    {
      files: ['**/*.test.{ts,tsx}', '**/*.spec.{ts,tsx}', 'src/renderer/src/test-setup.ts'],
      env: { node: true, browser: true },
      rules: {
        '@typescript-eslint/no-explicit-any': 'off',
      },
    },
  ],
};
