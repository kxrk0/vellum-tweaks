#!/usr/bin/env node
/**
 * vellum-cli — bin entry. Thin shim that:
 *   1. Re-execs with `--experimental-transform-types` if absent (Node ≥22 TS).
 *   2. Installs the electron-stub module loader hook so `electron`,
 *      `electron-log`, `@electron-toolkit/utils`, etc., resolve to no-op
 *      mocks before the main-process source is imported.
 *   3. Hands control to `src/cli/index.ts`'s `main()` router.
 *
 * The legacy `vellum --task <prompt> --provider X --model Y` shape is
 * preserved verbatim — `main()` detects the `--task` flag and routes
 * straight to the single-shot path, bypassing cac entirely.
 *
 * Requires Node 22+ for --experimental-transform-types support.
 */

if (!process.execArgv.includes('--experimental-transform-types')) {
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync(
    process.execPath,
    ['--experimental-transform-types', ...process.execArgv, ...process.argv.slice(1)],
    { stdio: 'inherit', env: { ...process.env, VELLUM_CLI_INNER: '1' } }
  );
  process.exit(result.status ?? 1);
} else {
  await bootstrap();
}

async function bootstrap() {
  // Install loader hook BEFORE importing any TS source — the hook stubs
  // Electron-only modules and adds `.ts` extensions to relative imports.
  const stubMod = await import('../src/cli/stubs/electron-stub.mjs');
  await stubMod.installElectronStub();

  // Dynamic-import the router (now resolvable via the loader hook's
  // `.ts` extension rewriting).
  const cliMod = await import('../src/cli/index.ts');
  try {
    await cliMod.main();
  } catch (err) {
    const msg = err instanceof Error ? err.stack ?? err.message : String(err);
    process.stderr.write(`[vellum-cli] fatal: ${msg}\n`);
    process.exit(1);
  }
}
