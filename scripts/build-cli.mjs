// Build the CLI for npm.
//
// The source-run trick `bin/vellum-cli.mjs` uses (re-exec with
// `--experimental-transform-types`) cannot work from an installed package:
// Node refuses to strip types for anything under node_modules
//
//   ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING
//
// which is exactly where `npm i -g vellum-code` puts it. So the published
// package ships a bundle instead, and the source path stays for a checkout.
//
// What stays EXTERNAL, and why:
//   • the electron family — `src/main` imports `electron` at module scope, and
//     the runtime loader hook (`src/cli/stubs/electron-stub.mjs`) swaps those
//     for no-op mocks before the bundle is imported. Bundling them would bake
//     the real SDK in.
//   • native addons — they are .node binaries resolved from node_modules at
//     run time; they cannot be bundled at all.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'dist', 'cli');

rmSync(path.join(ROOT, 'dist'), { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const result = await build({
  entryPoints: [path.join(ROOT, 'src', 'cli', 'index.ts')],
  outfile: path.join(OUT, 'index.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  metafile: true,
  logLevel: 'warning',
  // Bundled CJS dependencies call `require('node:assert')` and friends at run
  // time. esbuild's ESM output has no `require` unless one is provided, and its
  // helper only falls back to it when the name exists — without this banner the
  // CLI dies on the first CJS package that does it (`signal-exit` here).
  banner: {
    js: [
      "import { createRequire as __vellumCreateRequire } from 'node:module';",
      'const require = __vellumCreateRequire(import.meta.url);',
    ].join('\n'),
  },
  // The vite alias, done by hand — esbuild does not read tsconfig `paths`.
  alias: {
    '@shared': path.join(ROOT, 'src', 'shared'),
    // `ink` imports this unconditionally from its devtools module; it is an
    // optional peer nobody installs. Marking it `external` would keep a static
    // import Node then fails to resolve, so it is aliased to a stub instead.
    'react-devtools-core': path.join(ROOT, 'scripts', 'stubs', 'react-devtools-core.mjs'),
  },
  external: [
    'electron',
    'electron-log',
    'electron-log/main',
    'electron-updater',
    '@electron-toolkit/utils',
    'better-sqlite3',
    'node-pty',
    // Ships sibling files it require()s at run time (`xhr-sync-worker.js`),
    // so a bundled copy dies on the first construction. It is a real
    // `dependencies` entry, so npm installs it beside the bundle.
    'jsdom',
    // 2,944 KB of BPE rank tables — 37% of the whole bundle, measured with
    // the metafile. `agent/tokenize.ts` reaches it through a guarded
    // `require`, so esbuild inlined it whole, and npm installs the package
    // beside the bundle anyway: it was shipping TWICE. Same reasoning as
    // `better-sqlite3` and `jsdom` above; the banner's `createRequire`
    // resolves it from the installed copy, and `tokenize.ts` already falls
    // back to char-based counting if it ever cannot.
    'gpt-tokenizer',
  ],
});

// The loader hook has to be plain .mjs loaded BEFORE the bundle, so it ships
// beside it rather than inside it — same relative layout as the source tree,
// so bin/vellum-cli.mjs resolves it identically either way.
mkdirSync(path.join(OUT, 'stubs'), { recursive: true });
cpSync(
  path.join(ROOT, 'src', 'cli', 'stubs', 'electron-stub.mjs'),
  path.join(OUT, 'stubs', 'electron-stub.mjs')
);

/**
 * The CLI bundle has a budget for the reason the renderer does.
 *
 * It is 99% of what `npm publish` puts in the box — measured 2026-09-22, 8.2
 * of the package's 8.3 MB — and every user downloads it. The size was printed
 * and enforced by nothing, so `gpt-tokenizer` sat inside it at 2,944 KB, 37%
 * of the whole, reached through a guarded `require` that esbuild inlined and
 * shipping TWICE because npm installs the package beside the bundle anyway.
 *
 * Headroom is about 10% over the current size, the same rule
 * `check-bundle-size.mjs` states: raise it here on purpose when a feature
 * needs it, never to silence a red run.
 */
const BUDGET_KB = 5500;

const bytes = Object.values(result.metafile.outputs)[0]?.bytes ?? 0;
const sizeKb = Math.round(bytes / 1024);
// stderr: `prepack` runs this, and `npm pack --json` parses stdout.
console.error(`[build-cli] dist/cli/index.mjs — ${sizeKb} KB (budget ${BUDGET_KB} KB)`);
if (sizeKb > BUDGET_KB) {
  console.error(
    `[build-cli] over budget by ${sizeKb - BUDGET_KB} KB. Something large became eager — ` +
      'check the metafile before raising the number.'
  );
  process.exit(1);
}
