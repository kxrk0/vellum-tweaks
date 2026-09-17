import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { parseBrainDoc, serializeBrainDoc, BRAIN_SECTIONS, type BrainSection } from './brain-doc';
import { refreshClaim } from './anchors';

/**
 * Re-anchor the claims that point at files this turn just wrote.
 *
 * The decay detector existed and nothing drove it. `BrainStore.refresh()` was
 * reachable from exactly one place — the Refresh row in the pill's menu — so
 * Marginalia written on Monday was still quoting Monday's line numbers on
 * Friday, and the only way to find out was to suspect it and click. The whole
 * anchor apparatus is built to notice that a line moved; noticing has to be
 * something that happens, not something a person remembers to ask for.
 *
 * The turn that writes a file is the moment its claims can decay, and the
 * agent already knows which files it wrote (`turnTouchedFiles`). So this is
 * the precise, cheap version of refresh: only the named paths are re-read,
 * only sections holding a claim anchored to one of them are rewritten, and a
 * turn that wrote nothing costs nothing.
 *
 * A plain filesystem function, not a BrainStore method, for the same reason
 * `readBrainForTurn` is: the agent runs headless in the CLI too, where nothing
 * has built the store's graph or git service.
 */

const BRAIN_DIR = path.join('.vellum', 'brain');

export interface RefreshOutcome {
  /** Claims whose line moved and was found again. */
  reanchored: number;
  /** Claims whose quoted line is gone — marked, never deleted. */
  stale: number;
  /** Claims that were stale and whose line came back. */
  cleared: number;
}

const NOTHING: RefreshOutcome = { reanchored: 0, stale: 0, cleared: 0 };

async function readLines(root: string, relPath: string): Promise<string[] | null> {
  try {
    return (await fs.readFile(path.join(root, relPath), 'utf-8')).split(/\r?\n/);
  } catch {
    return null;
  }
}

async function readDoc(root: string, section: BrainSection) {
  try {
    const raw = await fs.readFile(path.join(root, BRAIN_DIR, `${section}.md`), 'utf-8');
    return parseBrainDoc(raw, section);
  } catch {
    return null;
  }
}

export async function refreshTouched(root: string, touched: string[]): Promise<RefreshOutcome> {
  if (touched.length === 0) return NOTHING;
  // Anchors are stored POSIX-relative; a Windows caller hands us backslashes.
  const paths = new Set(touched.map((p) => p.split(path.sep).join('/')));
  const fileCache = new Map<string, string[] | null>();
  const total = { ...NOTHING };

  for (const section of BRAIN_SECTIONS) {
    const doc = await readDoc(root, section);
    if (!doc || doc.claims.length === 0) continue;
    let changed = false;
    const claims = [];
    for (const claim of doc.claims) {
      // A claim anchored somewhere else cannot have decayed from this write,
      // and re-reading its file would be the expensive full sweep again.
      if (!claim.anchor || !paths.has(claim.anchor.path)) {
        claims.push(claim);
        continue;
      }
      let lines = fileCache.get(claim.anchor.path);
      if (lines === undefined) {
        lines = await readLines(root, claim.anchor.path);
        fileCache.set(claim.anchor.path, lines);
      }
      const next = refreshClaim(claim, lines);
      if (next !== claim) {
        changed = true;
        if (next.stale && !claim.stale) total.stale++;
        else if (!next.stale && claim.stale) total.cleared++;
        else total.reanchored++;
      }
      claims.push(next);
    }
    if (changed) {
      await fs.writeFile(
        path.join(root, BRAIN_DIR, `${section}.md`),
        serializeBrainDoc({ ...doc, claims }),
        'utf-8'
      );
    }
  }
  return total;
}
