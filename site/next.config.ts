import path from 'node:path';
import { fileURLToPath } from 'node:url';
import stylexPlugin from '@stylexswc/nextjs-plugin';
import type { NextConfig } from 'next';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * StyleX needs a COMPILE-TIME transform, and which one is not a free choice.
 *
 * The official `@stylexjs/postcss-plugin` emits the stylesheet but leaves the
 * `stylex.create` / `defineVars` calls in the JavaScript, so the first render
 * throws "Unexpected 'stylex.defineVars' call at runtime. Styles must be
 * compiled by '@stylexjs/babel-plugin'." Babel is the missing half — and Next
 * 16 builds with Turbopack, which does not run Babel. Adding a .babelrc to get
 * it back trades the whole toolchain for the styling library.
 *
 * `@stylexswc/nextjs-plugin` does both halves in Rust and ships adapters for
 * webpack, rspack AND turbopack, so nothing has to be given up. It is a
 * community package rather than Meta's own, which is the cost; it is pinned to
 * 0.18.6 and the runtime to the matching 0.18 line rather than the newer 0.19,
 * because 0.19 of the compiler exists only as a release candidate.
 */
const config: NextConfig = {
  // The repo root has its own package-lock.json (the Electron app), and
  // Turbopack picks a workspace root by walking up until it finds one. Left
  // alone it treats the whole repository as the root and resolves every path
  // through `./site/…`, which surfaces as unrelated-looking syntax errors.
  turbopack: { root: here },

  // The site serves its own API routes, so it is a running Node process rather
  // than an export. `standalone` is what makes that process deployable to the
  // box without shipping node_modules with it.
  output: 'standalone',
  reactStrictMode: true,
  poweredByHeader: false,
};

export default stylexPlugin({
  rsOptions: {
    dev: process.env.NODE_ENV !== 'production',
    // Class names carry the source location in dev and a hash in production.
    runtimeInjection: false,
    treeshakeCompensation: true,
    unstable_moduleResolution: { type: 'commonJS', rootDir: here },
  },
})(config);
