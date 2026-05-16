#!/usr/bin/env node
/**
 * vellum-cli — bin entry. Thin shim that:
 *   1. Re-execs with `--experimental-transform-types` if absent (Node ≥22 TS).
 *   2. Installs the electron-stub module loader hook so `electron`,
 *      `electron-log`, `@electron-toolkit/utils`, etc., resolve to no-op
 *      mocks before any main-process source is imported.
 *   3. Hands control to `src/cli/index.ts`'s `main()` router.
 *
 * The legacy `vellum --task <prompt> --provider X --model Y` shape is
 * preserved verbatim — `main()` detects the `--task` flag and routes
 * straight to the single-shot path, bypassing cac entirely.
 *
 * UI components in `src/cli/repl/` are plain `.ts` modules that call
 * `React.createElement` directly — sidestepping JSX so Node's
 * `--experimental-transform-types` (which does NOT handle JSX) keeps
 * working without an extra esbuild/tsx loader in the chain.
 *
 * Requires Node 22+ for `--experimental-transform-types` support.
 */

if (!process.execArgv.includes('--experimental-transform-types')) {
  const { spawnSync } = await import('node:child_process');
  // `--no-warnings` silences ExperimentalWarning + MODULE_TYPELESS_PACKAGE_JSON
  // so the user sees a clean welcome card, not three lines of Node noise.
  // Real errors still surface — only `process.emitWarning` channel is muted.
  const result = spawnSync(
    process.execPath,
    [
      '--experimental-transform-types',
      '--no-warnings',
      ...process.execArgv,
      ...process.argv.slice(1),
    ],
    { stdio: 'inherit', env: { ...process.env, VELLUM_CLI_INNER: '1' } }
  );
  process.exit(result.status ?? 1);
} else {
  await bootstrap();
}

async function bootstrap() {
  const stubMod = await import('../src/cli/stubs/electron-stub.mjs');
  await stubMod.installElectronStub();

  const cliMod = await import('../src/cli/index.ts');
  try {
    await cliMod.main();
  } catch (err) {
    const msg = err instanceof Error ? err.stack ?? err.message : String(err);
    process.stderr.write(`[vellum-cli] fatal: ${msg}\n`);
    process.exit(1);
  }
}
