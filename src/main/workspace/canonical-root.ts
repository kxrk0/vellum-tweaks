import path from 'node:path';

/**
 * The one spelling of a workspace root that everything downstream keys on.
 *
 * `setRoot` used to store whatever string it was handed, and the identity of a
 * project is that string: `ToolMetricsStore` keys its three maps on
 * `workspace.getRoot()`, and `workspaceIdFromPath` hashes it for the chat
 * list, the memory directory, the vector index and background tasks. On
 * Windows the same folder arrives spelled two ways — a POSIX shell rewrites
 * `--workspace` into `C:/Users/…` on its way to a native binary, while
 * `process.cwd()` and Electron's folder dialog give `C:\Users\…` — so one
 * project accumulated two of everything and each session saw only the half its
 * own shell produced. Measured in this machine's shipped files: both spellings
 * of this repository are in `tool-metrics.json`, hashing to `1b58653342e2` and
 * `ccb2848977c6`.
 *
 * `resolvePath` had already met this and answered it LOCALLY — it does
 * `path.resolve(this.currentRoot)` before comparing and case-folds on Windows,
 * with a comment saying `c:\work` and `C:\Work` are one directory there and
 * two on Linux. This is the same answer, given once, where the identity is
 * decided.
 *
 * `path.resolve` is what settles separators, `..` segments and a trailing
 * slash; the drive letter it leaves alone, so `c:` and `C:` would still be two
 * projects, and that is the third spelling a shell can produce.
 */
export function canonicalRoot(raw: string, isWindows = process.platform === 'win32'): string {
  // The platform is a PARAMETER, not a branch on `process.platform` inside
  // this function. `systemPrefixes()` was written the other way and its four
  // Windows entries never once ran on the Linux boxes CI uses — half a rule,
  // green for a year. Both arms are asked directly in the test beside this.
  if (!isWindows) return path.posix.resolve(raw);

  const resolved = path.win32.resolve(raw);
  // A UNC path has no drive letter and must keep its two leading separators,
  // which is why this matches the start of the string rather than replacing
  // anywhere.
  return resolved.replace(/^([a-z]):/, (_m, drive: string) => `${drive.toUpperCase()}:`);
}
