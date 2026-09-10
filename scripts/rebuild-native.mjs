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
import fs from 'node:fs';

// NoDefaultCurrentDirectoryInExePath=1 (a common Windows security default)
// breaks .bat resolution in child build scripts; clear it for this process.
delete process.env.NoDefaultCurrentDirectoryInExePath;

const require = createRequire(import.meta.url);

// Dual-ABI: before the Electron rebuild claims build/Release, capture a
// HOST-Node-ABI binding as host-better_sqlite3.node in the same dir. The CLI
// loads it via Database's nativeBinding option, so `vellum` gets persistence
// out of the box — no `vellum rebuild` — while the app keeps its Electron
// binding. Best-effort like everything else here.
try {
  const pkgDir = path.dirname(require.resolve('better-sqlite3/package.json'));
  const stock = path.join(pkgDir, 'build', 'Release', 'better_sqlite3.node');
  // OUTSIDE build/ — the @electron/rebuild --force below wipes and recreates
  // that dir, which is exactly how the first version of this lost the copy.
  const hostDir = path.join(pkgDir, 'host-prebuild');
  const hostCopy = path.join(hostDir, 'better_sqlite3.node');
  // npm rebuild runs the package's own install script: it downloads the
  // prebuilt for THIS node's ABI or falls back to a gyp compile.
  execSync('npm rebuild better-sqlite3', { stdio: 'inherit' });
  if (fs.existsSync(stock)) {
    fs.mkdirSync(hostDir, { recursive: true });
    fs.copyFileSync(stock, hostCopy);
    console.log(`[rebuild-native] host-ABI sqlite binding saved: ${hostCopy}`);
  }
} catch (err) {
  console.warn(
    '[rebuild-native] host-ABI sqlite build failed (non-fatal — the CLI ' +
      'degrades to no-persistence):',
    err instanceof Error ? err.message : err
  );
}

try {
  // A `npm i -g vellum-code` install is the CLI, not the app: electron and
  // @electron/rebuild are devDependencies and are simply not there. Skip the
  // Electron half rather than print a failure the user can do nothing about —
  // the host-ABI block above is the half a CLI install actually wants.
  require.resolve('electron');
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
  if (err && err.code === 'MODULE_NOT_FOUND') {
    console.log('[rebuild-native] no Electron here — CLI install, nothing to rebuild.');
  } else {
    console.warn(
      '[rebuild-native] native module rebuild failed (non-fatal — packaging ' +
        'rebuilds them, and prebuilds cover the rest):',
      err instanceof Error ? err.message : err
    );
  }
}
