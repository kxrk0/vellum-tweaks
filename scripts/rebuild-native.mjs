// Rebuild native modules against Electron's ABI.
//
// Only better-sqlite3 needs a real rebuild: node-pty 1.1+ ships Node-API
// prebuilds (ABI-stable, loaded straight from prebuilds/), and forcing it
// through node-gyp fails anyway on Windows (winpty's GetCommitHash.bat) —
// worse, the failed attempt deletes its build/ dir. So the rebuild targets
// better-sqlite3 explicitly via @electron/rebuild.
//
// Best-effort: rebuilding needs a node-gyp toolchain (Python + C/C++
// compiler) which not every CI runner has, and better-sqlite3 usually
// downloads a matching prebuilt anyway. A failure must NOT fail `npm ci` —
// release packaging (electron-builder --publish) rebuilds native deps itself.
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

// NoDefaultCurrentDirectoryInExePath=1 (a common Windows security default)
// breaks .bat resolution in child build scripts; clear it for this process.
delete process.env.NoDefaultCurrentDirectoryInExePath;

const require = createRequire(import.meta.url);

try {
  // Resolve the local CLI so this script also works when run directly
  // (plain `node scripts/rebuild-native.mjs` has no node_modules/.bin in
  // PATH). The package's exports map hides package.json, so resolve the main
  // entry and walk to the CLI from there.
  const cli = path.join(path.dirname(require.resolve('@electron/rebuild')), 'cli.js');
  const electronPkg = path.join(path.dirname(require.resolve('electron')), 'package.json');
  const electronVersion = require(electronPkg).version;
  execSync(
    `node "${cli}" --version ${electronVersion} --only better-sqlite3 --force`,
    { stdio: 'inherit' }
  );
} catch (err) {
  console.warn(
    '[rebuild-native] native module rebuild failed (non-fatal — packaging ' +
      'rebuilds them, and prebuilds cover the rest):',
    err instanceof Error ? err.message : err
  );
}
