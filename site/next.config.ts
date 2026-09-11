import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const here = path.dirname(fileURLToPath(import.meta.url));

const config: NextConfig = {
  // The repo root has its own package-lock.json (the Electron app), and
  // Turbopack picks a workspace root by walking up until it finds one. Left
  // alone it treats the whole repository as the root and resolves every path
  // through `./site/…`, which surfaces as unrelated-looking errors.
  turbopack: { root: here },

  // Next binds dev to localhost and treats 127.0.0.1 as a DIFFERENT origin, so
  // opening the dev server by IP gets its HMR socket refused — the client then
  // throws and the page never hydrates. Nothing on screen says so: the markup
  // is there, the styles are there, and not one button works. The server log
  // is the only place it is explained.
  allowedDevOrigins: ['127.0.0.1'],

  // The site serves its own API routes, so it is a running Node process rather
  // than an export. `standalone` is what makes that process deployable to the
  // box without shipping node_modules with it.
  //
  // Note for anyone previewing a production build: `next start` does NOT serve
  // static assets under this setting — the page renders with no CSS at all.
  // Copy `.next/static` into `.next/standalone/.next/` and run
  // `node .next/standalone/server.js`.
  output: 'standalone',
  reactStrictMode: true,
  poweredByHeader: false,

  // Caddy compresses in front of this process, and it has zstd. Leaving Next's
  // gzip on means every response is deflated twice for one wire format.
  compress: false,

  sassOptions: {
    // `@use '../tokens'` from a stylesheet under styles/components resolves
    // fine, but keeping styles/ on the load path lets a file reach the scales
    // without counting directories.
    includePaths: [path.join(here, 'styles')],
  },
};

export default config;
