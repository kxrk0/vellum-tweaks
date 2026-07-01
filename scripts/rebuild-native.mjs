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
import { execSync } from 'node:child_process';

delete process.env.NoDefaultCurrentDirectoryInExePath;

execSync('electron-builder install-app-deps', { stdio: 'inherit' });
