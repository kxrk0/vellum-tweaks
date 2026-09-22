/**
 * `__dirname` where it exists, and honestly nothing where it does not.
 *
 * `src/main` is built two ways. electron-vite emits CJS for the desktop, where
 * `__dirname` and `__filename` are module globals; the CLI loads the same files
 * as ESM — from source under type-stripping, and from the esbuild bundle in a
 * published install — where they do not exist and a bare reference is a
 * `ReferenceError`.
 *
 * Measured across the 163 main modules the CLI can reach, three assumed CJS.
 * `skills/loader.ts` had already met this and guarded it; the other two had
 * not. `plugins/plugin-host.ts` computed a resources path outside its own
 * try, so `seedExample` — documented as non-fatal — took `PluginHost.load()`
 * down with it and the CLI loaded NO plugins at all, ever. `vellum doctor`
 * reported that as `plugin 0/0 enabled`, which is what a clean machine looks
 * like; the first honest line it printed said
 * `plugin unavailable — __dirname is not defined`.
 *
 * `typeof` on an undeclared identifier is legal JavaScript and answers
 * `"undefined"`, so this needs no `eval` — the form `skills/loader.ts` used,
 * and which esbuild warns about because it cannot see through a direct eval
 * while bundling.
 */

import path from 'node:path';
import { createRequire } from 'node:module';

/** The module's own directory under CJS, or null under ESM. */
export function cjsDirname(): string | null {
  return typeof __dirname === 'string' ? __dirname : null;
}

/** The module's own file under CJS, or null under ESM. */
export function cjsFilename(): string | null {
  return typeof __filename === 'string' ? __filename : null;
}
/**
 * The app's own `package.json`, as a path to resolve packages FROM.
 *
 * TOLD, not guessed: `VELLUM_RESOURCES_DIR` is `<app>/resources`, the bin shim
 * declares it beside the skills one, its parent is the package root, and
 * `node_modules` sits beside that. `createRequire` needs only a path to derive
 * a directory from — the file itself need not exist.
 *
 * It lived in `lsp/tsserver.ts` until a second caller wanted it. Two copies of
 * one rule is how only one of them ever gets fixed, which is the argument
 * `lsp/rebind.ts` already carries.
 */
export function appPackageAnchor(): string | null {
  const resources = process.env['VELLUM_RESOURCES_DIR'];
  return resources ? path.join(path.dirname(resources), 'package.json') : null;
}

/**
 * A working `require`, whichever way this file was loaded.
 *
 * Under CJS it is the module's own. Under ESM there is none, and a bare
 * reference is a `ReferenceError` — the same fault as `__dirname` above, and
 * the one that made `agent/tokenize.ts` count every CLI token at char÷4 from a
 * checkout, silently, because its guard caught the error and fell back.
 *
 * `null` when no anchor can be found, so a caller keeps the choice its guard
 * already makes rather than being handed a `require` that throws on first use.
 */
export function cjsRequire(): NodeRequire | null {
  if (typeof require === 'function') return require;
  const anchor = cjsFilename() ?? appPackageAnchor();
  if (!anchor) return null;
  try {
    return createRequire(anchor);
  } catch {
    return null;
  }
}
