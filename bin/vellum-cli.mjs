#!/usr/bin/env node
/**
 * vellum-cli — bin entry. Two ways in, chosen by what is on disk:
 *
 *   • A source checkout has `src/cli/index.ts`: run it directly, re-exec'ing
 *     with `--experimental-transform-types` so Node strips the types itself.
 *   • An installed package has only `dist/cli/index.mjs`: the prebuilt bundle.
 *     It HAS to be a bundle — Node refuses to strip types for anything under
 *     node_modules (`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`), and that is
 *     exactly where `npm i -g vellum-code` puts the package.
 *
 * Either way the electron-stub loader hook is installed first, so
 * main-process source can `import … from 'electron'` in a plain Node process.
 * The bundle is never used from a checkout even when it exists, so a stale
 * `dist/` can't quietly shadow the source you are editing.
 *
 * The legacy `vellum --task <prompt> --provider X --model Y` shape is
 * preserved verbatim — `main()` detects `--task` and routes straight to the
 * single-shot path, bypassing cac entirely.
 *
 * Requires Node 22+ (type stripping from source, or the bundle either way).
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FROM_SOURCE = existsSync(path.join(ROOT, 'src', 'cli', 'index.ts'));

// Where the skills that ship with the app live, told rather than guessed.
// SkillLoader falls back to `<cwd>/resources/skills`, and the CLI's cwd is
// whatever directory the user (or the eval harness) is working in — so a
// headless run from anywhere but the repo root saw no built-in skills at all,
// including every eval, which is the harness that exists to measure them.
const BUILT_IN_SKILLS = path.join(ROOT, 'resources', 'skills');
if (!process.env.VELLUM_SKILLS_DIR && existsSync(BUILT_IN_SKILLS)) {
  process.env.VELLUM_SKILLS_DIR = BUILT_IN_SKILLS;
}

// Same rule one directory up, for everything else that ships beside the app —
// the example plugin `PluginHost.seedExample` copies on a first run. It used
// `__dirname`, which does not exist when the CLI loads main as ESM, and the
// ReferenceError took `load()` down: the CLI had never loaded a plugin.
const BUNDLED_RESOURCES = path.join(ROOT, 'resources');
if (!process.env.VELLUM_RESOURCES_DIR && existsSync(BUNDLED_RESOURCES)) {
  process.env.VELLUM_RESOURCES_DIR = BUNDLED_RESOURCES;
}

if (FROM_SOURCE && !process.execArgv.includes('--experimental-transform-types')) {
  const { spawnSync } = await import('node:child_process');
  // `--no-warnings` silences ExperimentalWarning + MODULE_TYPELESS_PACKAGE_JSON
  // so the user sees a clean welcome card, not three lines of Node noise.
  // Real errors still surface — only `process.emitWarning` is muted.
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
  const dir = FROM_SOURCE ? path.join(ROOT, 'src', 'cli') : path.join(ROOT, 'dist', 'cli');
  const asUrl = (p) => pathToFileURL(p).href;

  const stubMod = await import(asUrl(path.join(dir, 'stubs', 'electron-stub.mjs')));
  await stubMod.installElectronStub();

  const entry = FROM_SOURCE ? path.join(dir, 'index.ts') : path.join(dir, 'index.mjs');
  const cliMod = await import(asUrl(entry));
  try {
    await cliMod.main();
  } catch (err) {
    const msg = err instanceof Error ? err.stack ?? err.message : String(err);
    process.stderr.write(`[vellum-cli] fatal: ${msg}\n`);
    process.exit(1);
  }
}
