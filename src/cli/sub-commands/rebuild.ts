/**
 * rebuild — `vellum rebuild` recompiles `better-sqlite3` against the
 * host Node ABI so CLI persistence works.
 *
 * Trade-off the user should understand: the desktop Electron app
 * pins its own ABI via `electron-builder install-app-deps`. Running
 * this command swaps the binding to the host Node version, which
 * means the next `npm install` (or relaunching the desktop app)
 * will need to re-run `npx electron-builder install-app-deps` to
 * restore Electron compatibility.
 *
 * Mutual exclusion: the user picks CLI or Desktop persistence per
 * binding state. Phase B will ship two prebuilds so both work.
 */

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function runRebuild(): Promise<void> {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const ROOT = path.resolve(__dirname, '..', '..', '..');

  process.stdout.write('Rebuilding better-sqlite3 for host Node ABI…\n');
  process.stdout.write(`(cwd: ${ROOT})\n`);
  const result = spawnSync(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['rebuild', 'better-sqlite3', '--build-from-source'],
    { cwd: ROOT, stdio: 'inherit', windowsHide: true }
  );
  if (result.status === 0) {
    process.stdout.write(
      '\nDone. `vellum chat` persistence is now active.\n' +
        'Note: the desktop Electron app needs `npx electron-builder install-app-deps`\n' +
        'to restore its own ABI before next launch.\n'
    );
  } else {
    process.stderr.write(
      '\nRebuild failed. If node-gyp complains about Visual Studio, install\n' +
        'the "Desktop development with C++" workload via the VS Installer,\n' +
        'or run inside Developer Command Prompt for VS.\n'
    );
  }
  process.exit(result.status ?? 1);
}
