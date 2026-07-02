// Bundle-size guard — fails when the renderer's eager entry chunk regresses.
//
// The boot bundle was deliberately cut from 3.1 MB to ~2.1 MB (lazy xterm,
// lazy Settings/overlays). A single accidental eager import silently undoes
// that; this check turns the regression into a red CI run instead.
//
// Budget has ~10% headroom over the current size — raise it consciously in
// this file when a legitimate feature needs it, never to silence CI.
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const BUDGET_KB = 2350;

const root = path.dirname(path.dirname(url.fileURLToPath(import.meta.url)));
const assetsDir = path.join(root, 'out', 'renderer', 'assets');

const entries = fs
  .readdirSync(assetsDir)
  .filter((f) => /^index-.*\.js$/.test(f))
  .map((f) => ({ f, kb: fs.statSync(path.join(assetsDir, f)).size / 1024 }))
  .sort((a, b) => b.kb - a.kb);

if (entries.length === 0) {
  console.error('[bundle-size] no index-*.js found in out/renderer/assets — run `npm run build` first.');
  process.exit(1);
}

const main = entries[0];
const sizeKb = Math.round(main.kb);
if (main.kb > BUDGET_KB) {
  console.error(
    `[bundle-size] FAIL: ${main.f} is ${sizeKb} kB (budget ${BUDGET_KB} kB).\n` +
      `An eager import probably crept into the boot path — run ANALYZE=1 npm run build ` +
      `and check out/renderer-stats.html, or lazy-load the new surface.`
  );
  process.exit(1);
}
console.log(`[bundle-size] OK: ${main.f} is ${sizeKb} kB (budget ${BUDGET_KB} kB).`);
