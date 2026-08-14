import * as fs from 'node:fs/promises';
import * as path from 'node:path';

/**
 * `@docs <package>` — the documentation of a dependency AS INSTALLED.
 *
 * Agents invent library APIs when they are working from training memory that
 * predates the version in the lockfile. The authoritative answer is already on
 * disk: `node_modules/<pkg>/README.md` is the doc for the exact version this
 * project resolved, so the mention reads from there rather than the network —
 * no egress, no version drift, no rate limit.
 */

/** README bytes handed to the model. Enough for an API surface, not a book. */
export const MAX_DOC_CHARS = 24_000;
/** Candidate doc filenames, best first — packages are inconsistent about case. */
const DOC_FILES = ['README.md', 'readme.md', 'Readme.md', 'README.markdown', 'README'];

export interface PackageDoc {
  name: string;
  version?: string;
  homepage?: string;
  /** README text, already clipped. Absent when the package ships no readme. */
  doc?: string;
  truncated: boolean;
}

/** A package name is a path segment we are about to join — reject anything
 *  that could climb out of node_modules. Scoped names (@scope/pkg) are fine. */
export function isSafePackageName(name: string): boolean {
  if (!name || name.length > 214) return false;
  if (name.startsWith('.')) return false;
  return /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(name);
}

/** Parse `@docs <pkg>` tokens out of a message, in order, deduplicated. */
export function parseDocsMentions(text: string): string[] {
  const out: string[] = [];
  const re = /@docs\s+(@?[\w./-]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const name = m[1]!.replace(/[.,;:]+$/, '');
    if (isSafePackageName(name) && !out.includes(name)) out.push(name);
  }
  return out;
}

/** Strip the mention tokens from the text the user sees in their own bubble. */
export function stripDocsMentions(text: string): string {
  return text.replace(/@docs\s+@?[\w./-]+\s?/g, '').trim();
}

async function readFirst(dir: string, names: readonly string[]): Promise<string | null> {
  for (const name of names) {
    try {
      return await fs.readFile(path.join(dir, name), 'utf-8');
    } catch {
      /* try the next candidate */
    }
  }
  return null;
}

export async function loadPackageDoc(root: string, name: string): Promise<PackageDoc | null> {
  if (!isSafePackageName(name)) return null;
  const dir = path.join(root, 'node_modules', ...name.split('/'));
  // Containment check — belt and braces over the name validation above.
  const expectedPrefix = path.join(root, 'node_modules') + path.sep;
  if (!path.resolve(dir).startsWith(expectedPrefix)) return null;

  let version: string | undefined;
  let homepage: string | undefined;
  try {
    const pkgRaw = await fs.readFile(path.join(dir, 'package.json'), 'utf-8');
    const pkg = JSON.parse(pkgRaw) as { version?: unknown; homepage?: unknown };
    if (typeof pkg.version === 'string') version = pkg.version;
    if (typeof pkg.homepage === 'string') homepage = pkg.homepage;
  } catch {
    return null; // not installed — the caller says so rather than guessing
  }

  const raw = await readFirst(dir, DOC_FILES);
  if (raw === null) {
    return { name, ...(version ? { version } : {}), ...(homepage ? { homepage } : {}), truncated: false };
  }
  const truncated = raw.length > MAX_DOC_CHARS;
  return {
    name,
    ...(version ? { version } : {}),
    ...(homepage ? { homepage } : {}),
    doc: truncated ? raw.slice(0, MAX_DOC_CHARS) : raw,
    truncated
  };
}

/** The context block for one package — or an honest note when there is none. */
export function renderPackageDoc(name: string, doc: PackageDoc | null): string {
  if (!doc) {
    return `<!-- @docs ${name} — not installed in node_modules; do not guess its API -->`;
  }
  const label = doc.version ? `${doc.name}@${doc.version}` : doc.name;
  if (!doc.doc) {
    const home = doc.homepage ? ` (homepage: ${doc.homepage})` : '';
    return `<!-- @docs ${label} — installed, but ships no README${home} -->`;
  }
  const note = doc.truncated ? ' — clipped' : '';
  return `<!-- @docs ${label} — README as installed${note} -->\n${doc.doc}`;
}

/** Read the dependency names declared by the workspace's package.json. */
export async function listDependencies(root: string): Promise<string[]> {
  try {
    const raw = await fs.readFile(path.join(root, 'package.json'), 'utf-8');
    const pkg = JSON.parse(raw) as Record<string, unknown>;
    const names = new Set<string>();
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      const block = pkg[field];
      if (block && typeof block === 'object') {
        for (const key of Object.keys(block as Record<string, unknown>)) names.add(key);
      }
    }
    return [...names].sort();
  } catch {
    return [];
  }
}
