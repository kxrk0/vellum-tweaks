import * as path from 'node:path';

/**
 * Where a write is allowed to land.
 *
 * The agent used to be able to write in exactly one place: inside a bound
 * workspace root. With no folder open it could not save anything at all —
 * it would produce a file's contents and then tell the user to paste them
 * into a text editor themselves, which is not what an agent is for.
 *
 * Opening the whole filesystem is not the answer either. Three scopes:
 *
 *   inside    — within the bound root. The normal case, unchanged.
 *   scratch   — no root bound: relative paths land in an app-owned scratch
 *               directory, so "write snake.html" produces a real file.
 *   outside   — an absolute path beyond the root (the user's Desktop, say).
 *               Allowed, but ONLY through an explicit approval that no
 *               permission mode can auto-accept.
 *
 * And one hard refusal: `forbidden`, for locations no coding agent has any
 * business writing to — OS directories and the credential stores that make a
 * stray write catastrophic rather than merely wrong.
 */

export type WriteScope = 'inside' | 'scratch' | 'outside';

/**
 * A Windows path written the way a shell writes it.
 *
 * The agent's shell is Git Bash, so the paths it SEES are `/c/Users/oguz/…`
 * (MSYS) or `/mnt/c/Users/oguz/…` (WSL). Hand one of those to `path.resolve`
 * on Windows and it becomes `C:\\c\\Users\\oguz\\…` — a directory that does not
 * exist, outside every root, which is how a file the agent was writing INTO
 * its own session folder came back as "outside the project folder — this
 * write needs your explicit approval" (user screenshot 2026-09-14).
 *
 * Translated rather than refused: the model is not wrong about where it wants
 * the file, only about which spelling this process uses.
 *
 * `platform` is a parameter so the translation can be TESTED. Every CI job
 * here runs on Linux, and a function that early-returns off win32 cannot be
 * exercised there at all — so the three tests covering this were skipped on
 * every push, and tightening the MSYS pattern (or dropping that branch
 * outright) was green all the way through while a Windows user's write into
 * their own session folder started asking for approval again.
 */
export function fromShellPath(raw: string, platform: string = process.platform): string {
  if (platform !== 'win32') return raw;
  const wsl = /^\/mnt\/([a-zA-Z])(\/.*)?$/.exec(raw);
  if (wsl) return `${wsl[1]!.toUpperCase()}:${(wsl[2] ?? '/').replace(/\//g, '\\')}`;
  const msys = /^\/([a-zA-Z])(\/.*)?$/.exec(raw);
  if (msys) return `${msys[1]!.toUpperCase()}:${(msys[2] ?? '/').replace(/\//g, '\\')}`;
  return raw;
}

export interface WriteTarget {
  abs: string;
  scope: WriteScope;
}

/** Directories under the user's home that hold credentials or keys. */
const HOME_FORBIDDEN = ['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.config/gh'];

/** Absolute prefixes no write may target, per platform. */
function systemPrefixes(): string[] {
  if (process.platform === 'win32') {
    const sysDrive = process.env['SystemDrive'] ?? 'C:';
    return [
      path.join(sysDrive, 'Windows'),
      path.join(sysDrive, 'Program Files'),
      path.join(sysDrive, 'Program Files (x86)'),
      path.join(sysDrive, 'ProgramData'),
    ];
  }
  return ['/etc', '/usr', '/bin', '/sbin', '/boot', '/dev', '/proc', '/sys', '/System', '/Library'];
}

/** Is `child` the same path as `parent`, or inside it? Case-folded on
 *  Windows, where two spellings are one directory, and not on Linux, where
 *  they are two. The workspace guard in service.ts compares through here too,
 *  so read and write cannot disagree about what "inside the root" means. */
export function isUnder(child: string, parent: string, platform: string = process.platform): boolean {
  const c = path.resolve(child);
  const p = path.resolve(parent);
  if (platform === 'win32') {
    const cl = c.toLowerCase();
    const pl = p.toLowerCase();
    return cl === pl || cl.startsWith(pl + path.sep);
  }
  return c === p || c.startsWith(p + path.sep);
}

/**
 * @param home  the user's home directory — passed in so this stays pure and
 *              testable across platforms.
 */
export function isForbiddenWrite(abs: string, home: string): boolean {
  const resolved = path.resolve(abs);
  // The filesystem root itself, and any bare drive root on Windows.
  if (path.dirname(resolved) === resolved) return true;
  for (const prefix of systemPrefixes()) {
    if (isUnder(resolved, prefix)) return true;
  }
  for (const rel of HOME_FORBIDDEN) {
    if (isUnder(resolved, path.join(home, ...rel.split('/')))) return true;
  }
  return false;
}

/**
 * Classify a write target. Throws for forbidden locations — the message is
 * what the model sees, so it names the reason rather than the rule.
 */
export function classifyWriteTarget(
  relOrAbs: string,
  root: string | null,
  scratchRoot: string,
  home: string
): WriteTarget {
  const raw = fromShellPath(relOrAbs.trim());
  if (!raw) throw new Error('Empty path.');

  if (path.isAbsolute(raw)) {
    const abs = path.resolve(raw);
    if (isForbiddenWrite(abs, home)) {
      throw new Error(
        `Refusing to write to "${abs}" — it is a system or credential location. ` +
          'Pick a path inside the project, or a normal user folder.'
      );
    }
    if (root && isUnder(abs, root)) return { abs, scope: 'inside' };
    // The app's own scratch tree is not "outside" just because the model
    // spelled the path in full. It is where a project-less chat works, the
    // session folder the harness itself chose for it, and a write there needs
    // no more ceremony than the relative form of the same path.
    if (isUnder(abs, scratchRoot)) return { abs, scope: 'scratch' };
    return { abs, scope: 'outside' };
  }

  // Relative paths resolve against the bound root, or the scratch directory
  // when there is none. `..` that climbs out of either is treated as an
  // outside write and needs the same approval.
  const base = root ?? scratchRoot;
  const abs = path.resolve(base, raw);
  if (isForbiddenWrite(abs, home)) {
    throw new Error(
      `Refusing to write to "${abs}" — it is a system or credential location.`
    );
  }
  if (isUnder(abs, base)) return { abs, scope: root ? 'inside' : 'scratch' };
  return { abs, scope: 'outside' };
}
