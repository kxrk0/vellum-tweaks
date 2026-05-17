/* eslint-env node */
/** Root ESLint config for Vellum Tweaks (Electron + React + TypeScript). */
/** @type {import('eslint').Linter.Config} */
module.exports = {
  root: true,
  env: { browser: true, node: true, es2022: true },
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
    ecmaFeatures: { jsx: true },
  },
  settings: { react: { version: 'detect' } },
  extends: [
    'eslint:recommended',
    '@electron-toolkit/eslint-config-ts',
    'plugin:react/recommended',
    'plugin:react/jsx-runtime',
    'plugin:react-hooks/recommended',
    // Must come last — turns off stylistic rules the formatter owns.
    'prettier',
  ],
  ignorePatterns: [
    'node_modules/',
    'out/',
    'dist/',
    'release/',
    'build/',
    'scripts/',
    // vellum-code is a separate Electron app with its own .eslintrc.cjs.
    'vellum-code/',
    '*.cjs',
    '*.config.ts',
    '*.config.mjs',
  ],
  rules: {
    // TypeScript replaces propTypes entirely.
    'react/prop-types': 'off',
    // UI copy is full of apostrophes — escaping is just noise.
    'react/no-unescaped-entities': 'off',
    // `while (true) { ... break }` is deliberate in some I/O loops.
    'no-constant-condition': ['error', { checkLoops: false }],
    // Existing codebase: surface, don't block.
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
        // Lazy require() is a valid pattern in Electron main (native modules).
        '@typescript-eslint/no-var-requires': 'off',
      },
    },
    {
      files: ['src/renderer/**/*.{ts,tsx}'],
      env: { browser: true, node: false },
    },
  ],
};
