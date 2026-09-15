import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { parseBrainDoc, type BrainClaim } from './brain-doc';
import { renderMapForPrompt } from './survey';
import { selectDocNotes, selectNotes } from './notes';
import { identifiersIn, selectSymbols } from './symbols';

/**
 * The agent's one read of the brain, per turn.
 *
 * Deliberately a plain function over the filesystem rather than a call into
 * BrainStore: the agent runs headless in the CLI too, where nothing has built
 * the store's dependency graph or git service, and a turn only ever READS
 * what a build already wrote. Five small files, once a turn, next to the
 * `taste.md` read that has always sat here.
 *
 * It returns the two halves separately because they belong in different
 * halves of the prompt, and that split is load-bearing: the map is a property
 * of the repository and must stay byte-identical inside the cacheable prefix,
 * while the notes are chosen from the working set and change every turn.
 */

const BRAIN_DIR = path.join('.vellum', 'brain');
const PROJECT_DOCS = ['CLAUDE.md', 'AGENTS.md'];

export interface BrainForTurn {
  /** Rendered map lines for the cacheable half, or undefined when unbuilt. */
  map: string | undefined;
  /** Claims for the volatile half, or undefined when there are none. */
  notes: { docs: string[]; scoped: string[]; pitfalls: string[] } | undefined;
  /** `symbol (kind) — path:line` for the names this request mentioned. */
  symbols: string[] | undefined;
}

/** How many pitfalls ride a turn. They are the shortest claims and the ones
 *  most likely to save a whole call, but they are also the least specific. */
const MAX_PITFALLS = 4;

async function readClaims(root: string, section: string): Promise<BrainClaim[]> {
  try {
    const raw = await fs.readFile(path.join(root, BRAIN_DIR, `${section}.md`), 'utf-8');
    return parseBrainDoc(raw, 'seams').claims;
  } catch {
    return [];
  }
}

export async function readBrainForTurn(
  root: string,
  workingSet: string[],
  request = ''
): Promise<BrainForTurn> {
  let map: string | undefined;
  try {
    const raw = await fs.readFile(path.join(root, BRAIN_DIR, 'map.md'), 'utf-8');
    map = renderMapForPrompt(parseBrainDoc(raw, 'map')) || undefined;
  } catch {
    // No brain has been built here. Every half stays silent rather than
    // announcing an absence the model can do nothing about.
  }

  // The symbol index is the largest thing the brain holds — 2,308 entries and
  // 162 KB on this repository — and it is read only when the request actually
  // names something. A request that names nothing pays nothing.
  let symbols: string[] | undefined;
  if (identifiersIn(request).length > 0) {
    const found = selectSymbols(await readClaims(root, 'symbols'), request);
    if (found.length > 0) symbols = found;
  }

  const claims = [...(await readClaims(root, 'seams')), ...(await readClaims(root, 'decisions'))];
  // Pitfalls carry no anchor — they are facts about this machine and this
  // checkout, not about a line of code — so they are not selected by the
  // working set. They ride every turn, capped, because a failure this agent
  // has already hit here is the cheapest thing it can be told.
  const pitfalls = (await readClaims(root, 'pitfalls'))
    .filter((c) => !c.stale)
    .slice(0, MAX_PITFALLS)
    .map((c) => c.text);

  if (claims.length === 0 && pitfalls.length === 0) return { map, notes: undefined, symbols };

  const docs = selectDocNotes(claims, PROJECT_DOCS);
  const scoped = selectNotes(claims, workingSet);
  const any = docs.length || scoped.length || pitfalls.length;
  return { map, notes: any ? { docs, scoped, pitfalls } : undefined, symbols };
}
