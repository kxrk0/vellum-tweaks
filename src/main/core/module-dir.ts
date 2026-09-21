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

/** The module's own directory under CJS, or null under ESM. */
export function cjsDirname(): string | null {
  return typeof __dirname === 'string' ? __dirname : null;
}

/** The module's own file under CJS, or null under ESM. */
export function cjsFilename(): string | null {
  return typeof __filename === 'string' ? __filename : null;
}
