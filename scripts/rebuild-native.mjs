// Rebuild native modules (better-sqlite3, node-pty) against Electron's ABI.
//
// On Windows, NoDefaultCurrentDirectoryInExePath=1 (a common security default)
// makes cmd.exe refuse to run a script from its own working directory. winpty's
// build (a node-pty dependency) shells out to `cd shared && GetCommitHash.bat`,
// so with that flag set the .bat resolves to "not recognized" and node-pty fails
// to compile. Clearing the flag for THIS build process only (never system-wide)
// lets the build script find the .bat. It's a build-time need with no runtime or
// security effect; on macOS/Linux the variable doesn't exist and the delete is a
// no-op.
// Best-effort: rebuilding the native modules needs a full node-gyp toolchain
// (Python + a C/C++ compiler). CI runners that only bundle + test the JS don't
// have one for every OS (node-pty fails to compile on the macOS/Windows CI
// images), and the app has a child_process fallback when the PTY binary is
// absent. So a rebuild failure must NOT fail `npm ci` for the whole pipeline —
// the actual release packaging (electron-builder --publish) rebuilds native
// deps itself with the proper toolchain. Log it and move on.
import { execSync } from 'node:child_process';

delete process.env.NoDefaultCurrentDirectoryInExePath;

try {
  execSync('electron-builder install-app-deps', { stdio: 'inherit' });
} catch (err) {
  console.warn(
    '[rebuild-native] native module rebuild failed (non-fatal — packaging ' +
      'rebuilds them, and the terminal falls back to child_process):',
    err instanceof Error ? err.message : err
  );
}
